'use strict';

// Item content routes: GET /api/items/:id/download (Download_Response) and
// GET /api/items/:id/content (Inline_Content_Response, with Range support).
// The inline route hands Download_Only Items to `sendDownload` (10.8).
// Requirements: 6.9, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.1, 9.5, 10.4, 10.5, 10.6, 10.7, 10.8

const express = require('express');
const {
  NOSNIFF,
  CSP_INLINE_DEFAULT,
  CSP_INLINE_PDF,
  CSP_DOWNLOAD,
  contentDisposition,
} = require('../http/headers');
const { MESSAGES, ITEM_ID_PATTERN } = require('./items');

const TEXT_MEDIA_TYPE = 'text/plain; charset=utf-8';
const FALLBACK_MEDIA_TYPE = 'application/octet-stream';

/**
 * Looks up an Active_Item by the `:id` route parameter. Malformed ids skip the
 * store lookup. Unknown ids and expired Items (even before a sweep) give null.
 * (9.1, 9.5)
 *
 * @param {import('../store').ItemStore} store
 * @param {string} id
 */
function findActiveItem(store, id) {
  return ITEM_ID_PATTERN.test(id) ? store.getActive(id) : null;
}

/** 404 for a content or download request that names no Active_Item. (9.5) */
function sendNotFound(res) {
  res.status(404).json({ error: MESSAGES.notFound });
}

/**
 * The file name a Download_Response saves as: the Display_Name for a
 * File_Item (7.3), and `pasted-text-<first 8 chars of id>.txt` for a
 * Text_Item (7.4).
 */
function downloadFilename(item) {
  return item.kind === 'text' ? `pasted-text-${item.id.slice(0, 8)}.txt` : item.displayName;
}

/**
 * Sends `item` as a Download_Response. The caller has already checked that the
 * Item is active. The inline content route calls this for Download_Only Items
 * so they are never rendered inline (10.8).
 *
 * The body is the stored Buffer sent with `res.end`, so no encoding, ETag, or
 * transformation step touches it (7.2, 7.5).
 *
 * @param {import('express').Response} res
 * @param {{ id: string, kind: 'text'|'file', displayName: string, mediaType: string, content: Buffer, size: number }} item
 */
function sendDownload(res, item) {
  const mediaType = item.kind === 'text' ? TEXT_MEDIA_TYPE : item.mediaType || FALLBACK_MEDIA_TYPE;
  res.status(200);
  res.setHeader('Content-Disposition', contentDisposition('attachment', downloadFilename(item))); // 7.3, 7.4
  res.setHeader('Content-Type', mediaType); // 7.5
  res.setHeader('Content-Length', item.size); // 7.6
  res.setHeader(...NOSNIFF); // 10.6
  res.setHeader('Content-Security-Policy', CSP_DOWNLOAD);
  res.end(item.content); // 7.1, 7.2
}

/**
 * Handles GET /api/items/:id/download. (7.1, 9.1, 9.5)
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{ store: import('../store').ItemStore }} deps
 */
function handleDownload(req, res, { store }) {
  const item = findActiveItem(store, req.params.id);
  if (!item) {
    sendNotFound(res);
    return;
  }
  sendDownload(res, item);
}

/**
 * The inline `Content-Type` for an Item: `text/plain; charset=utf-8` for Text
 * (including active-content extensions, so HTML/SVG never render) (10.4), and
 * the standard media type for the extension otherwise (10.5).
 */
function inlineContentType(item) {
  return item.category === 'Text' ? TEXT_MEDIA_TYPE : item.mediaType;
}

/**
 * The inline CSP for an Item. Both policies forbid script execution in the app
 * origin. The PDF policy omits `sandbox` so the browser's built-in PDF viewer
 * renders (6.3); every other category is sandboxed without `allow-scripts`. (10.7)
 */
function inlineCsp(item) {
  return item.category === 'PDF' ? CSP_INLINE_PDF : CSP_INLINE_DEFAULT;
}

/**
 * Handles GET /api/items/:id/content. (6.9, 9.1, 9.5, 10.4-10.8)
 *
 * Range handling uses `req.range(size)`:
 * - `-1` (unsatisfiable) → 416 with `Content-Range: bytes *\/size`;
 * - exactly one `bytes` range → 206 with that slice;
 * - no header, `-2` (malformed), a non-`bytes` unit, or several ranges → 200
 *   with the full content.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {{ store: import('../store').ItemStore }} deps
 */
function handleInlineContent(req, res, { store }) {
  const item = findActiveItem(store, req.params.id);
  if (!item) {
    sendNotFound(res);
    return;
  }
  if (item.category === 'Download_Only') {
    sendDownload(res, item); // 10.8
    return;
  }

  res.setHeader('Content-Type', inlineContentType(item)); // 10.4, 10.5
  res.setHeader(...NOSNIFF); // 10.6
  res.setHeader('Content-Security-Policy', inlineCsp(item)); // 10.7
  res.setHeader('Accept-Ranges', 'bytes'); // 6.9

  const size = item.size;
  const ranges = req.range(size);

  if (ranges === -1) {
    res.status(416);
    res.setHeader('Content-Range', `bytes */${size}`);
    res.setHeader('Content-Length', 0);
    res.end();
    return;
  }

  if (Array.isArray(ranges) && ranges.type === 'bytes' && ranges.length === 1) {
    const { start, end } = ranges[0];
    res.status(206); // 6.9
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', end - start + 1);
    res.end(item.content.subarray(start, end + 1));
    return;
  }

  res.status(200);
  res.setHeader('Content-Length', size);
  res.end(item.content);
}

/**
 * Builds the router for Item content and downloads.
 *
 * @param {{ store: import('../store').ItemStore }} deps
 */
function createContentRouter({ store }) {
  const router = express.Router();
  router.get('/api/items/:id/content', (req, res) => handleInlineContent(req, res, { store }));
  router.get('/api/items/:id/download', (req, res) => handleDownload(req, res, { store }));
  return router;
}

module.exports = {
  createContentRouter,
  handleInlineContent,
  inlineContentType,
  inlineCsp,
  handleDownload,
  sendDownload,
  downloadFilename,
  findActiveItem,
  sendNotFound,
};
