'use strict';

// Reads the service configuration from the environment once at startup.
// Requirements 8.6, 8.7, 8.8 (limits) and 11.2 (port).

const DEFAULT_MAX_ITEM_MB = 25; // Per_Item_Limit default (26,214,400 bytes)
const DEFAULT_TOTAL_MB = 200; // Total_Memory_Limit default (209,715,200 bytes)
const DEFAULT_PORT = 3000;
const MB = 1024 * 1024;

/**
 * Parses one megabyte-valued environment variable.
 *
 * - Unset (`undefined`): returns the default without a warning.
 * - A finite number greater than 0: returns that number.
 * - Anything else ('', '0', negatives, non-numeric text, Infinity): logs a
 *   warning naming the variable and returns the default.
 *
 * @param {string} name        environment variable name, used in the warning
 * @param {string|undefined} raw  raw environment value
 * @param {number} defaultMb   fallback value in megabytes
 * @returns {number} limit in megabytes
 */
function parseMbLimit(name, raw, defaultMb) {
  if (raw === undefined) return defaultMb;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  console.warn(`Invalid ${name}=${JSON.stringify(raw)}; using default ${defaultMb} MB`);
  return defaultMb;
}

/**
 * Builds the runtime configuration from an environment object.
 *
 * @param {Record<string, string|undefined>} [env=process.env]
 * @returns {{ perItemLimit: number, totalLimit: number, maxItemMb: number, totalMb: number, port: number }}
 */
function loadConfig(env = process.env) {
  const maxItemMb = parseMbLimit('MAX_ITEM_MB', env.MAX_ITEM_MB, DEFAULT_MAX_ITEM_MB);
  const totalMb = parseMbLimit('TOTAL_STORAGE_MB', env.TOTAL_STORAGE_MB, DEFAULT_TOTAL_MB);
  const port = Number(env.PORT) > 0 ? Number(env.PORT) : DEFAULT_PORT;
  return {
    perItemLimit: Math.round(maxItemMb * MB),
    totalLimit: Math.round(totalMb * MB),
    maxItemMb,
    totalMb,
    port,
  };
}

module.exports = {
  parseMbLimit,
  loadConfig,
  DEFAULT_MAX_ITEM_MB,
  DEFAULT_TOTAL_MB,
  DEFAULT_PORT,
  MB,
};
