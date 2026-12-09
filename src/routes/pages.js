'use strict';

// Page routes: the Homepage shell (GET /), the Viewer shell (GET /item/:id),
// the shared formatting script (GET /js/format.js), and the static frontend
// assets in public/. Also exports the fallback 404 handler for unknown paths.
// Requirements: 9.4, 10.10, 11.1

const path = require('path');
const express = require('express');
const { CSP_PAGE, NOSNIFF } = require('../http/headers');
const { ITEM_ID_PATTERN, MESSAGES } = require('./items');

// Resolved from this file, not the working directory, so `npm start` works
// wherever the process is launched from.
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const HOMEPAGE_FILE = path.join(PUBLIC_DIR, 'index.html');
const VIEWER_FILE = path.join(PUBLIC_DIR, 'item.html');
const FORMAT_SCRIPT_FILE = path.join(__dirname, '..', 'format.js');

const PAGE_NOT_FOUND = 'Page not found.';
const API_NOT_FOUND = 'Not found.';

/**
 * Builds a minimal HTML page with one heading and a link to the Homepage.
 * Only called with the fixed strings below, never with request data, and it
 * uses the shared stylesheet with no inline styles or scripts so it renders
 * under CSP_PAGE.
 *
 * @param {string} title    document title
 * @param {string} heading  the message shown on the page
 * @returns {string}
 */
function messagePage(title, heading) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Temporary File Share</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <main class="page">
    <header class="page-header">
      <h1 class="page-title">${heading}</h1>
    </header>
    <p><a class="action-link action-link--primary" href="/">Go to the homepage</a></p>
  </main>
</body>
</html>
`;
}

// 9.4: Viewer request for an id that is not an Active_Item.
const ITEM_NOT_FOUND_HTML = messagePage('Item not available', MESSAGES.notFound);
const PAGE_NOT_FOUND_HTML = messagePage('Page not found', PAGE_NOT_FOUND);

/** Sets the headers every page and static asset response carries. */
function setPageHeaders(res) {
  res.setHeader('Content-Security-Policy', CSP_PAGE);
  res.setHeader(...NOSNIFF);
}

// The same headers for res.sendFile. Content-Type comes from the file
// extension (text/html, application/javascript).
const SEND_FILE_OPTIONS = { headers: { 'Content-Security-Policy': CSP_PAGE, [NOSNIFF[0]]: NOSNIFF[1] } };

/** Sends a fixed HTML page with the given status and the page headers. */
function sendHtml(res, status, html) {
  setPageHeaders(res);
  res.status(status).type('html').send(html);
}

/**
 * Builds the router for the HTML pages and the static frontend assets.
 *
 * @param {{ store: import('../store').ItemStore }} deps
 */
function createPagesRouter({ store }) {
  const router = express.Router();

  // Without a callback, res.sendFile passes read errors to the error handler
  // and ignores aborted connections.

  // Homepage shell: Storage_Notice, Upload_Form, and Item_List container. (11.1)
  router.get('/', (req, res) => {
    res.sendFile(HOMEPAGE_FILE, SEND_FILE_OPTIONS);
  });

  // Viewer shell only for an Active_Item, so a non-active id gets a 404 from
  // the server whatever the client does next. Expired Items count as absent
  // before the sweeper removes them. The id is never echoed into the page. (9.4)
  router.get('/item/:id', (req, res) => {
    const { id } = req.params;
    const item = ITEM_ID_PATTERN.test(id) ? store.getActive(id) : null;
    if (!item) {
      sendHtml(res, 404, ITEM_NOT_FOUND_HTML);
      return;
    }
    res.status(200).sendFile(VIEWER_FILE, SEND_FILE_OPTIONS);
  });

  // Shared size/time formatting, the same module the server uses. (5.4, 5.9)
  router.get('/js/format.js', (req, res) => {
    res.sendFile(FORMAT_SCRIPT_FILE, SEND_FILE_OPTIONS);
  });

  // app.js, viewer.js, styles.css. `index: false` keeps GET / on the route above.
  router.use(express.static(PUBLIC_DIR, { index: false, setHeaders: setPageHeaders }));

  return router;
}

/**
 * Fallback for paths no route handled: a JSON error under /api, otherwise a
 * small HTML page linking to the Homepage.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 */
function notFoundHandler(req, res) {
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    res.setHeader(...NOSNIFF);
    res.status(404).json({ error: API_NOT_FOUND });
    return;
  }
  sendHtml(res, 404, PAGE_NOT_FOUND_HTML);
}

module.exports = {
  createPagesRouter,
  notFoundHandler,
  PUBLIC_DIR,
  ITEM_NOT_FOUND_HTML,
  PAGE_NOT_FOUND_HTML,
};
