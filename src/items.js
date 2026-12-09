'use strict';

// Item construction: identifiers, expiry durations, Display_Names, and the
// public metadata shape returned by the API.
// Requirements: 1.1, 1.2, 1.4, 1.5, 2.3, 2.6, 3.3, 3.4, 5.4, 5.5, 5.6, 10.11

const crypto = require('node:crypto');
const { classify, extensionOf, mediaTypeFor } = require('./classify');
const { sanitizeFilename, cutCodeUnits } = require('./sanitize');
const { formatSize } = require('./format');

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

// Allowed Expiry_Duration labels mapped to milliseconds, in UI order. (3.1)
const DURATIONS = Object.freeze({
  '10 minutes': 10 * MINUTE_MS,
  '1 hour': HOUR_MS,
  '6 hours': 6 * HOUR_MS,
  '24 hours': 24 * HOUR_MS,
});
const EXPIRY_LABELS = Object.freeze(Object.keys(DURATIONS));
const DEFAULT_DURATION_LABEL = '1 hour'; // 3.2, 3.4

const TEXT_DISPLAY_NAME_MAX = 60;
const TEXT_MEDIA_TYPE = 'text/plain; charset=utf-8';

// Returns the duration in ms for an allowed label, the 1-hour duration when no
// expiry was submitted (undefined or ''), and null for any other value. (3.4, 3.5)
function resolveExpiry(value) {
  if (value === undefined || value === '') return DURATIONS[DEFAULT_DURATION_LABEL];
  if (typeof value === 'string' && Object.hasOwn(DURATIONS, value)) return DURATIONS[value];
  return null;
}

// 128 bits from a CSPRNG, hex-encoded (32 characters). (10.11)
function newItemId() {
  return crypto.randomBytes(16).toString('hex');
}

// 1.2: the first line containing a non-whitespace character, cut to 60
// characters with a trailing "…" when the line is longer than 60. The cut
// never splits a surrogate pair, so an emoji at the boundary is dropped whole
// instead of leaving half of it as a broken character.
function textDisplayName(text) {
  const firstNonBlank = String(text).split(/\r\n|\r|\n/).find((line) => /\S/.test(line)) ?? '';
  return firstNonBlank.length > TEXT_DISPLAY_NAME_MAX
    ? cutCodeUnits(firstNonBlank, TEXT_DISPLAY_NAME_MAX) + '…'
    : firstNonBlank;
}

// Builds a Text_Item. The content is the UTF-8 encoding of the text, so every
// character, whitespace character, and line break is kept. (1.1, 1.2, 1.5, 3.3)
function buildTextItem({ text, durationMs, now }) {
  const content = Buffer.from(text, 'utf8');
  return {
    id: newItemId(),
    kind: 'text',
    displayName: textDisplayName(text),
    ext: '',
    category: 'Text',
    mediaType: TEXT_MEDIA_TYPE,
    content,
    size: content.length,
    createdAt: now,
    expiresAt: now + durationMs,
  };
}

// Builds a File_Item. The Display_Name is the sanitized file name, and the
// Content_Category and media type come from its extension only. (2.1, 2.3, 3.3, 10.1)
function buildFileItem({ filename, content, durationMs, now }) {
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
  const displayName = sanitizeFilename(filename);
  const { category, ext } = classify(displayName);
  return {
    id: newItemId(),
    kind: 'file',
    displayName,
    ext,
    category,
    mediaType: mediaTypeFor(category, ext),
    content: buffer,
    size: buffer.length,
    createdAt: now,
    expiresAt: now + durationMs,
  };
}

// 5.4: "Text" for a Text_Item, the upper-case extension for a File_Item, or
// "File" when the File_Item has no extension.
function typeLabel(item) {
  if (item.kind === 'text') return 'Text';
  const ext = item.ext ?? extensionOf(item.displayName);
  return ext ? ext.toUpperCase() : 'File';
}

// The JSON shape returned by POST /api/items, GET /api/items, and
// GET /api/items/:id. Time is reported as server-relative remainingMs so the
// browser never depends on its own clock. (1.4, 2.6, 5.4, 5.5, 5.6, 5.11)
function toPublicMetadata(item, now = Date.now()) {
  return {
    id: item.id,
    displayName: item.displayName,
    kind: item.kind,
    typeLabel: typeLabel(item),
    size: item.size,
    sizeHuman: formatSize(item.size),
    category: item.category,
    canView: item.category !== 'Download_Only',
    expiresAt: new Date(item.expiresAt).toISOString(),
    remainingMs: Math.max(0, item.expiresAt - now),
  };
}

module.exports = {
  DURATIONS,
  EXPIRY_LABELS,
  DEFAULT_DURATION_LABEL,
  resolveExpiry,
  newItemId,
  textDisplayName,
  buildTextItem,
  buildFileItem,
  typeLabel,
  toPublicMetadata,
};
