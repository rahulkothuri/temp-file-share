'use strict';

// Item API routes: POST /api/items (the streaming upload pipeline from the
// design), GET /api/items (the Item_List), and GET /api/items/:id (metadata
// for one Item).
// Requirements: 1.1, 1.3, 1.4, 1.5, 2.1, 2.2, 2.6, 2.7, 2.8, 3.3, 3.4, 3.5,
// 4.2, 4.5, 5.1-5.6, 5.11, 8.1, 8.2, 8.3, 8.4, 8.5, 9.1

const express = require('express');
const busboy = require('busboy');
const { EXPIRY_LABELS, resolveExpiry, buildTextItem, buildFileItem, toPublicMetadata } = require('../items');

// Fixed allowance for multipart framing (boundaries, part headers, the expiry
// field) on top of the Per_Item_Limit. A request whose Content-Length exceeds
// perItemLimit + MULTIPART_OVERHEAD is rejected before any byte is read, which
// bounds what one request can buffer while parsing. (8.1, 8.4)
const MULTIPART_OVERHEAD = 64 * 1024;

const MESSAGES = Object.freeze({
  notMultipart: 'The upload must be sent as multipart/form-data.',
  malformed: 'The upload could not be read.',
  oneItem: 'Only one item can be shared per submission.', // 2.7
  oneFile: 'Only one file can be shared per submission.', // 2.8
  nothing: 'There is nothing to share.', // 1.3
  invalidExpiry: `Invalid expiry. Allowed values: ${EXPIRY_LABELS.join(', ')}.`, // 3.5
  storageFull: 'Storage is full; space frees up as items expire.', // 8.3
  internal: 'Something went wrong while saving the item.',
  notFound: 'This item has expired or does not exist.', // 9.1, 9.5
});

// An Item_Identifier is 16 random bytes in lower-case hex (10.11). Anything
// else cannot name an Item and is answered with 404 without a store lookup.
const ITEM_ID_PATTERN = /^[0-9a-f]{32}$/;

// 8.1, 8.2: the 413 message states the Per_Item_Limit in megabytes.
function tooLargeMessage(maxItemMb) {
  return `The item exceeds the ${maxItemMb} MB size limit.`;
}

/**
 * Undoes the escaping that the WHATWG HTML multipart/form-data encoding applies
 * to a `filename` parameter: browsers (and the `form-data` client) replace `"`,
 * CR, and LF with `%22`, `%0D`, and `%0A` and escape nothing else. busboy does
 * not reverse this, so without it a file named `a"b.txt` would be stored as
 * `a%22b.txt`. Only these three sequences are decoded, case-insensitively,
 * which matches Node's built-in `Request.formData()` parser. Decoded CR and LF
 * are then removed by `sanitizeFilename` as control characters. (2.3)
 *
 * Because browsers do not escape `%` itself, a file whose real name contains
 * the literal text `%22` is indistinguishable and is decoded too.
 *
 * @param {string} name  file name as reported by busboy
 * @returns {string}
 */
function decodeFilenameEscapes(name) {
  return name.replace(/%(22|0d|0a)/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

/**
 * Stops parsing a rejected upload and discards the rest of its body, so the
 * client can finish sending and then read the JSON error instead of seeing a
 * connection reset (4.5). Nothing read here is kept in memory.
 *
 * Draining is capped: once more than `cap` bytes have been discarded after the
 * rejection point, the request is destroyed rather than read forever.
 *
 * @param {import('http').IncomingMessage} req
 * @param {import('stream').Writable|null} parser  busboy instance, if created
 * @param {number} cap  maximum bytes to discard before destroying the request
 */
function drainRequest(req, parser, cap, onDrained) {
  if (parser) req.unpipe(parser);
  if (req.readableEnded || req.destroyed) {
    onDrained();
    return;
  }
  let discarded = 0;
  req.on('data', (chunk) => {
    discarded += chunk.length;
    if (discarded > cap) req.destroy();
  });
  // Reply only after the whole body has been read. A reverse proxy such as
  // Render's drops a response that arrives while the client is still sending,
  // and the browser then reports a network error instead of our message. (4.5)
  req.on('end', onDrained);
  req.resume();
}

function sendError(res, status, message) {
  if (res.headersSent || res.writableEnded) return;
  res.status(status).json({ error: message });
}

/**
 * Handles one POST /api/items request. One request yields at most one Item.
 *
 * Memory accounting: a reservation is taken before any body bytes are
 * buffered and is either committed (success) or released (every rejection),
 * exactly once, so the Item_Store never changes for a rejected submission
 * (8.4, 8.5).
 */
function handleUpload(req, res, { config, store }) {
  const { perItemLimit, maxItemMb } = config;
  const drainCap = perItemLimit + MULTIPART_OVERHEAD;

  const state = {
    done: false, // set once the request is answered or abandoned
    token: null, // reservation token, while one is held
    parser: null,
    text: undefined,
    textTruncated: false,
    expiry: undefined,
    file: null, // { filename, chunks, size }
  };

  // Drops every retained field value and file chunk.
  function dropBuffers() {
    if (state.file) state.file.chunks = [];
    state.file = null;
    state.text = undefined;
    state.expiry = undefined;
  }

  function releaseToken() {
    if (state.token) {
      store.release(state.token);
      state.token = null;
    }
  }

  // Single exit for every rejection: release the reservation once, stop
  // buffering, drain the body, and send `{ error }`. The map is never touched.
  // `cap` is how many bytes may be discarded before the request is destroyed.
  function reject(status, message, cap = drainCap) {
    if (state.done) return;
    state.done = true;
    releaseToken();
    dropBuffers();
    drainRequest(req, state.parser, cap, () => sendError(res, status, message));
  }

  // The client went away before an answer was sent: give the reservation back.
  function abandon() {
    if (state.done) return;
    state.done = true;
    releaseToken();
    dropBuffers();
    if (state.parser) req.unpipe(state.parser);
  }

  res.on('close', abandon);
  req.on('error', abandon);

  // Step 0: only multipart bodies are accepted.
  if (!req.is('multipart/form-data')) {
    reject(400, MESSAGES.notMultipart);
    return;
  }

  // Step 1: reject an oversize declared body before reserving or reading. (8.1, 8.4)
  const rawLength = req.headers['content-length'];
  const declaredLength = rawLength === undefined ? undefined : Number(rawLength);
  if (declaredLength !== undefined && declaredLength > perItemLimit + MULTIPART_OVERHEAD) {
    // The rejection point of this early 413 is the limit boundary
    // (perItemLimit + MULTIPART_OVERHEAD), not byte 0, so the drain may discard
    // the bytes up to that boundary plus the usual cap past it. A body of up to
    // 2 × (perItemLimit + MULTIPART_OVERHEAD) is drained in full and its sender
    // reads the JSON error; a larger one is destroyed. This matches the total
    // the streaming 413 path drains. (4.5)
    reject(413, tooLargeMessage(maxItemMb), 2 * drainCap);
    return;
  }

  let parser;
  try {
    parser = busboy({
      headers: req.headers,
      // fileSize is one byte above the limit because busboy emits 'limit' when
      // a file reaches fileSize exactly; this way a file of exactly
      // perItemLimit bytes is accepted and only a larger one is rejected. The
      // same applies to fieldSize, so long pasted text is detected rather than
      // silently truncated at busboy's 1 MB default. (8.1, 8.2)
      limits: { files: 1, fileSize: perItemLimit + 1, fieldSize: perItemLimit + 1, fields: 2 },
      defParamCharset: 'utf8', // decode non-ASCII file names (2.3, 7.3)
    });
  } catch {
    reject(400, MESSAGES.malformed); // e.g. missing boundary
    return;
  }
  state.parser = parser;

  // Step 2: reserve an upper bound before buffering any bytes. (8.3, 8.4)
  const token = store.reserve(declaredLength === undefined ? perItemLimit : declaredLength);
  if (token === null) {
    reject(507, MESSAGES.storageFull);
    return;
  }
  state.token = token;

  // Step 3: parse.
  parser.on('field', (name, value, info) => {
    if (state.done) return;
    if (name === 'text') {
      state.text = value;
      state.textTruncated = info.valueTruncated;
    } else if (name === 'expiry') {
      state.expiry = value;
    }
  });

  parser.on('file', (name, stream, info) => {
    const file = { filename: decodeFilenameEscapes(info.filename ?? ''), chunks: [], size: 0 };
    if (!state.done) state.file = file;
    // Always consume the stream so busboy can finish; drop data after rejection.
    stream.on('data', (chunk) => {
      if (state.done) return;
      file.chunks.push(chunk);
      file.size += chunk.length;
    });
    stream.on('limit', () => {
      file.chunks = [];
      reject(413, tooLargeMessage(maxItemMb)); // 8.1
    });
    stream.on('error', () => reject(400, MESSAGES.malformed));
  });

  parser.on('filesLimit', () => reject(400, MESSAGES.oneFile)); // 2.8
  parser.on('error', () => reject(400, MESSAGES.malformed));

  parser.on('finish', () => {
    if (state.done) return;
    try {
      finishUpload();
    } catch {
      reject(500, MESSAGES.internal);
    }
  });

  // Steps 4-8: validate, build, commit, respond.
  function finishUpload() {
    const file = state.file;
    // A file part with an empty name and no bytes is what a browser sends when
    // no file was chosen.
    const hasFile = file !== null && !(file.filename === '' && file.size === 0);
    const text = state.text;
    const hasText = typeof text === 'string' && /\S/.test(text);

    if (hasFile && hasText) return reject(400, MESSAGES.oneItem); // 2.7
    if (!hasFile && !hasText) return reject(400, MESSAGES.nothing); // 1.3

    const durationMs = resolveExpiry(state.expiry); // 3.4: missing → 1 hour
    if (durationMs === null) return reject(400, MESSAGES.invalidExpiry); // 3.5

    if (!hasFile && (state.textTruncated || Buffer.byteLength(text, 'utf8') > perItemLimit)) {
      return reject(413, tooLargeMessage(maxItemMb)); // 8.2
    }

    const now = store.now();
    const item = hasFile
      ? buildFileItem({ filename: file.filename, content: Buffer.concat(file.chunks, file.size), durationMs, now })
      : buildTextItem({ text, durationMs, now });

    // Only possible when a field declares a non-UTF-8 charset that grows when
    // re-encoded as UTF-8. Swap the reservation in one synchronous step. (8.4)
    if (item.size > state.token.amount) {
      store.release(state.token);
      state.token = store.reserve(item.size);
      if (state.token === null) return reject(507, MESSAGES.storageFull);
    }

    store.commit(state.token, item); // 1.1, 2.1
    state.token = null;
    state.done = true;
    dropBuffers();
    res.status(201).json(toPublicMetadata(item, store.now())); // 1.4, 2.6
    return undefined;
  }

  req.pipe(parser);
}

/**
 * Builds the router for the item API.
 *
 * @param {{ config: { perItemLimit: number, maxItemMb: number }, store: import('../store').ItemStore }} deps
 */
function createItemsRouter({ config, store }) {
  const router = express.Router();
  router.post('/api/items', (req, res) => handleUpload(req, res, { config, store }));

  // Item_List: every Active_Item, newest first, with server-relative
  // remainingMs so countdowns never depend on the browser clock. Expired Items
  // that the sweeper has not removed yet are already filtered out by
  // listActive. `limits` lets the Homepage show the Per_Item_Limit and check a
  // file's size before sending it. (4.2, 5.1-5.6, 5.11)
  router.get('/api/items', (req, res) => {
    const now = store.now();
    res.status(200).json({
      items: store.listActive().map((item) => toPublicMetadata(item, now)),
      limits: { perItemLimit: config.perItemLimit, maxItemMb: config.maxItemMb },
    });
  });

  // Metadata for one Active_Item, used by the Viewer. Unknown, expired (even
  // before a sweep), and malformed ids all give the same 404. (9.1, 9.5)
  router.get('/api/items/:id', (req, res) => {
    const { id } = req.params;
    const item = ITEM_ID_PATTERN.test(id) ? store.getActive(id) : null;
    if (!item) {
      sendError(res, 404, MESSAGES.notFound);
      return;
    }
    res.status(200).json(toPublicMetadata(item, store.now()));
  });

  // Manual delete: removes the Item now and frees its bytes. There is no access
  // protection in this app, so anyone who can see an Item can delete it.
  // Unknown, expired, and malformed ids give the same 404 as the reads.
  router.delete('/api/items/:id', (req, res) => {
    const { id } = req.params;
    const item = ITEM_ID_PATTERN.test(id) ? store.getActive(id) : null;
    if (!item) {
      sendError(res, 404, MESSAGES.notFound);
      return;
    }
    store.remove(id);
    res.status(204).end();
  });

  return router;
}

module.exports = {
  createItemsRouter,
  MULTIPART_OVERHEAD,
  MESSAGES,
  ITEM_ID_PATTERN,
  tooLargeMessage,
  decodeFilenameEscapes,
};
