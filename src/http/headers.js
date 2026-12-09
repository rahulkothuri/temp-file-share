'use strict';

// Shared HTTP header values and helpers for content, download, and page responses.
// Requirements 7.3 (download file name encoding), 10.6 (nosniff), 10.7 (CSP).

// Header name/value pair, usable as `res.setHeader(...NOSNIFF)`. (10.6)
const NOSNIFF = ['X-Content-Type-Options', 'nosniff'];

// Inline CSP for Text/Image/Audio/Video: `sandbox` without `allow-scripts`
// prevents the delivered content from running scripts in the app origin. (10.7)
const CSP_INLINE_DEFAULT = "default-src 'none'; sandbox";

// Inline CSP for PDF: no `sandbox`, because a sandboxed document stops Chrome's
// built-in PDF viewer from rendering (6.3), but `script-src 'none'` still
// forbids script execution. (10.7)
const CSP_INLINE_PDF =
  "default-src 'none'; img-src 'self'; object-src 'self'; " +
  "style-src 'unsafe-inline'; script-src 'none'";

// Downloads are attachments and never rendered; lock them down anyway.
const CSP_DOWNLOAD = "default-src 'none'; sandbox";

// Homepage and Viewer shells: only same-origin scripts, styles, frames, and fetches.
const CSP_PAGE = "default-src 'self'";

// Percent-encodes one character as %XX (upper-case hex). Used for the
// characters encodeURIComponent leaves alone but RFC 5987 attr-char forbids.
function percentEncodeChar(c) {
  return '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0');
}

/**
 * Builds a Content-Disposition header value with an ASCII fallback
 * `filename="…"` and an RFC 5987 `filename*=UTF-8''…` value that preserves
 * non-ASCII characters. (7.3)
 *
 * The fallback replaces every character outside printable ASCII (0x20-0x7E),
 * plus `"` and `\`, with `_` so the quoted string is always well-formed.
 *
 * @param {'attachment'|'inline'} type  disposition type
 * @param {string} filename             the name the browser should save as
 * @returns {string} header value
 */
function contentDisposition(type, filename) {
  const name = String(filename);
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const enc = encodeURIComponent(name)
    .replace(/['()]/g, percentEncodeChar)
    .replace(/\*/g, '%2A');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${enc}`;
}

module.exports = {
  NOSNIFF,
  CSP_INLINE_DEFAULT,
  CSP_INLINE_PDF,
  CSP_DOWNLOAD,
  CSP_PAGE,
  contentDisposition,
};
