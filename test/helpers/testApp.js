'use strict';

// Builds an in-process app with small limits and an injected clock, so HTTP
// tests need no network port and no real waiting.

const { createApp } = require('../../src/server');
const { ItemStore } = require('../../src/store');
const { MB } = require('../../src/config');

const DEFAULT_START_TIME = Date.UTC(2025, 0, 1, 12, 0, 0);

/**
 * @param {{ perItemLimitBytes?: number, totalLimitBytes?: number, startTime?: number }} [options]
 * @returns {{
 *   app: import('express').Express,
 *   store: ItemStore,
 *   clock: { now: () => number, advance: (ms: number) => number },
 *   config: { perItemLimit: number, totalLimit: number, maxItemMb: number, totalMb: number, port: number },
 * }}
 */
function makeTestApp({
  perItemLimitBytes = 10 * 1024,
  totalLimitBytes = 100 * 1024,
  startTime = DEFAULT_START_TIME,
} = {}) {
  let current = startTime;
  const clock = {
    now: () => current,
    advance(ms) {
      current += ms;
      return current;
    },
  };

  const config = {
    perItemLimit: perItemLimitBytes,
    totalLimit: totalLimitBytes,
    maxItemMb: perItemLimitBytes / MB,
    totalMb: totalLimitBytes / MB,
    port: 0,
  };
  const store = new ItemStore({ perItemLimit: perItemLimitBytes, totalLimit: totalLimitBytes, now: clock.now });
  const app = createApp({ config, store });
  return { app, store, clock, config };
}

module.exports = { makeTestApp, DEFAULT_START_TIME };
