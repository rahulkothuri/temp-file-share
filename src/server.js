'use strict';

// Express app factory and the `npm start` entry point.
// Requirements: 9.2, 9.6, 11.2, 11.3

const express = require('express');
const { loadConfig } = require('./config');
const { ItemStore } = require('./store');
const { createItemsRouter } = require('./routes/items');
const { createContentRouter } = require('./routes/content');
const { createPagesRouter, notFoundHandler } = require('./routes/pages');

const GENERIC_ERROR = 'Something went wrong. Please try again.';

/**
 * Final error handler. Returns a generic `500 { error }` and never echoes the
 * error or any Item content to the client.
 */
// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  console.error('Unhandled error:', err && err.stack ? err.stack : err);
  if (res.headersSent) {
    // Too late to send a JSON error; let Express close the response.
    next(err);
    return;
  }
  res.status(500).json({ error: GENERIC_ERROR });
}

/**
 * Builds the Express app.
 *
 * The API routers are mounted before the pages router so page and static
 * routes can never shadow an /api path.
 *
 * @param {{ config: ReturnType<import('./config').loadConfig>, store: import('./store').ItemStore }} deps
 * @returns {import('express').Express}
 */
function createApp({ config, store }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(createItemsRouter({ config, store }));
  app.use(createContentRouter({ store }));
  app.use(createPagesRouter({ store }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

/**
 * Starts the service: reads the environment, creates an empty in-memory
 * Item_Store (9.6), starts the expiry sweeper (9.2), and listens on PORT or
 * 3000 on all interfaces (11.2). Needs no external service (11.3).
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {import('http').Server}
 */
function main(env = process.env) {
  const config = loadConfig(env);
  const store = new ItemStore({ perItemLimit: config.perItemLimit, totalLimit: config.totalLimit });
  store.startSweeper();
  const app = createApp({ config, store });
  return app.listen(config.port, () => {
    console.log(
      `Temporary File Share listening on port ${config.port} ` +
        `(per-item limit ${config.maxItemMb} MB, total storage limit ${config.totalMb} MB)`,
    );
  });
}

if (require.main === module) {
  main();
}

module.exports = { createApp, main };
