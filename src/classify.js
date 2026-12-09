'use strict';

// Content classification: a pure function of the file name extension only.
// The browser-declared content type is never consulted (Requirement 10.1).

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif']);
const PDF_EXTENSION = 'pdf';
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus']);
const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'ogv', 'mov']);
const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'csv', 'tsv', 'log', 'json', 'yaml', 'yml', 'ini', 'toml',
  'css', 'js', 'ts', 'py', 'java', 'c', 'cpp', 'h', 'cs', 'go', 'rb', 'rs',
  'php', 'sh', 'sql',
]);
// Active content is folded into Text so it is served as text/plain and cannot execute. (10.2)
const ACTIVE_CONTENT_EXTENSIONS = new Set([
  'html', 'htm', 'xhtml', 'shtml', 'svg', 'xml', 'xsl', 'xslt', 'mht', 'mhtml',
]);

// Standard media types for inline Image/PDF/Audio/Video responses. (10.5)
const MEDIA_TYPE = Object.freeze({
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  avif: 'image/avif',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  opus: 'audio/opus',
  mp4: 'video/mp4',
  webm: 'video/webm',
  ogv: 'video/ogg',
  mov: 'video/quicktime',
});

const TEXT_MEDIA_TYPE = 'text/plain; charset=utf-8';
const OCTET_STREAM = 'application/octet-stream';

// Returns the lower-cased extension after the last dot, or '' when there is none.
// A leading dot (".bashrc") or a trailing dot ("name.") does not form an extension.
function extensionOf(name) {
  const s = String(name);
  const dot = s.lastIndexOf('.');
  if (dot <= 0 || dot === s.length - 1) return '';
  return s.slice(dot + 1).toLowerCase();
}

// Maps a Display_Name to its Content_Category. (10.1, 10.2, 10.3)
function classify(displayName) {
  const ext = extensionOf(displayName);
  if (IMAGE_EXTENSIONS.has(ext)) return { category: 'Image', ext };
  if (ext === PDF_EXTENSION) return { category: 'PDF', ext };
  if (AUDIO_EXTENSIONS.has(ext)) return { category: 'Audio', ext };
  if (VIDEO_EXTENSIONS.has(ext)) return { category: 'Video', ext };
  if (TEXT_EXTENSIONS.has(ext) || ACTIVE_CONTENT_EXTENSIONS.has(ext)) return { category: 'Text', ext };
  return { category: 'Download_Only', ext };
}

// Media type used when serving an Item of the given category and extension. (10.4, 10.5)
function mediaTypeFor(category, ext) {
  if (category === 'Text') return TEXT_MEDIA_TYPE;
  if (category === 'Image' || category === 'PDF' || category === 'Audio' || category === 'Video') {
    const key = String(ext).toLowerCase();
    return Object.hasOwn(MEDIA_TYPE, key) ? MEDIA_TYPE[key] : OCTET_STREAM;
  }
  return OCTET_STREAM;
}

module.exports = {
  extensionOf,
  classify,
  mediaTypeFor,
  IMAGE_EXTENSIONS,
  PDF_EXTENSION,
  AUDIO_EXTENSIONS,
  VIDEO_EXTENSIONS,
  TEXT_EXTENSIONS,
  ACTIVE_CONTENT_EXTENSIONS,
  MEDIA_TYPE,
};
