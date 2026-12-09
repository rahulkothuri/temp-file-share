'use strict';

// Filename sanitization for File_Item Display_Names. (Requirements 2.3, 2.4, 2.5)

const MAX_NAME_LENGTH = 255;
const FALLBACK_NAME = 'unnamed-file';

// Control characters: C0 (U+0000–U+001F), DEL (U+007F), and C1 (U+0080–U+009F).
const CONTROL_CHARS = /[\x00-\x1f\x7f-\x9f]/g;

// Cuts `s` to at most `n` UTF-16 code units without leaving a lone high
// surrogate at the end, so a non-BMP character is never split in half.
function cutCodeUnits(s, n) {
  if (s.length <= n) return s;
  let end = n;
  if (end > 0) {
    const last = s.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  }
  return s.slice(0, end);
}

// Shortens `name` to at most `max` characters, keeping the final ".ext".
// The extension follows the same rule as classify.extensionOf: the text after
// the last dot, where the dot is neither the first nor the last character.
// The extension is kept whenever at least one base-name character still fits
// in front of it. Otherwise the extension is too long to keep and is cut along
// with the rest of the name, so the result never exceeds `max`. (2.4)
function truncateKeepingExtension(name, max) {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const hasExt = dot > 0 && dot < name.length - 1;
  if (hasExt) {
    const ext = name.slice(dot); // includes the dot
    if (ext.length < max) {
      return cutCodeUnits(name.slice(0, dot), max - ext.length) + ext;
    }
  }
  return cutCodeUnits(name, max);
}

// 2.3: strip directory components and control characters.
// 2.4: truncate to 255 chars keeping the extension.
// 2.5: empty (or dots-only) result → "unnamed-file".
function sanitizeFilename(raw) {
  let name = raw == null ? '' : String(raw);
  name = name.split(/[\\/]/).pop(); // drop path components
  name = name.replace(CONTROL_CHARS, ''); // drop control chars
  name = name.trim();
  if (name === '' || /^\.+$/.test(name)) return FALLBACK_NAME;
  if (name.length > MAX_NAME_LENGTH) name = truncateKeepingExtension(name, MAX_NAME_LENGTH);
  return name;
}

module.exports = {
  sanitizeFilename,
  truncateKeepingExtension,
  cutCodeUnits,
  MAX_NAME_LENGTH,
  FALLBACK_NAME,
};
