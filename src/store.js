'use strict';

// In-memory Item_Store: holds Item content and metadata, accounts for memory,
// reserves space for in-flight uploads, and removes expired Items.
// Requirements 5.1-5.3 (listing), 8.3-8.5 (limits), 9.1-9.3 and 9.6 (expiry).
//
// Node runs JavaScript on one thread, so a method that never awaits runs
// atomically with respect to other requests. Every method here is synchronous,
// which keeps this invariant true at every observable point:
//
//   storedTotal + reserved <= totalLimit
//   storedTotal === sum of item.size over the Items in the map

const DEFAULT_SWEEP_INTERVAL_MS = 30_000;

/**
 * @typedef {Object} StoredItem
 * @property {string} id         Item_Identifier
 * @property {number} size       Item_Size in bytes
 * @property {number} createdAt  server time of creation (ms)
 * @property {number} expiresAt  Expiry_Time (ms)
 */

/**
 * @typedef {Object} ReservationToken
 * @property {number}  amount    bytes reserved for this upload
 * @property {boolean} released  true once committed or released
 */

class ItemStore {
  /**
   * @param {{ perItemLimit: number, totalLimit: number, now?: () => number }} options
   *   `now` is an injectable clock for tests; it defaults to `Date.now`.
   */
  constructor({ perItemLimit, totalLimit, now = Date.now }) {
    /** @type {Map<string, StoredItem>} */
    this.items = new Map(); // 9.6: a new store holds zero Items
    this.storedTotal = 0; // 9.6: Stored_Total starts at zero
    this.reserved = 0;
    this.perItemLimit = perItemLimit;
    this.totalLimit = totalLimit;
    this.now = now;
  }

  /**
   * Reserves memory for an upload before any of its bytes are buffered (8.4).
   * The reserved amount is `min(upperBound, perItemLimit)`. A missing or
   * invalid upper bound is treated as `perItemLimit`.
   *
   * @param {number} upperBound  declared upper bound in bytes (e.g. Content-Length)
   * @returns {ReservationToken|null} a token, or null when the Total_Memory_Limit
   *   would be exceeded (the caller responds 507, 8.3)
   */
  reserve(upperBound) {
    const bound = Number.isFinite(upperBound) && upperBound >= 0 ? upperBound : this.perItemLimit;
    const amount = Math.min(bound, this.perItemLimit);
    if (this.storedTotal + this.reserved + amount > this.totalLimit) return null; // 8.3
    this.reserved += amount;
    return { amount, released: false };
  }

  /**
   * Converts a reservation into a stored Item (8.4). The Item enters the map
   * only here, after all validation has passed, so rejected submissions never
   * change the store (8.5).
   *
   * Throws, without changing any state, when the token is already used, when
   * the Item is larger than the reservation, or when the id is already stored,
   * because each of these would break the accounting invariant.
   *
   * @param {ReservationToken} token
   * @param {StoredItem} item
   */
  commit(token, item) {
    if (token.released) throw new Error('Reservation token has already been committed or released');
    if (item.size > token.amount) throw new Error('Item size exceeds its reservation');
    if (this.items.has(item.id)) throw new Error('Item identifier is already stored');
    this.reserved -= token.amount;
    token.released = true;
    this.items.set(item.id, item);
    this.storedTotal += item.size;
  }

  /**
   * Returns a reservation after a failed upload (8.1, 8.5). Calling it more
   * than once, or after `commit`, has no effect.
   *
   * @param {ReservationToken} token
   */
  release(token) {
    if (!token.released) {
      this.reserved -= token.amount;
      token.released = true;
    }
  }

  /**
   * Looks up an Active_Item. An Item at or past its Expiry_Time counts as
   * absent even if the sweeper has not removed it yet (9.1).
   *
   * @param {string} id
   * @returns {StoredItem|null}
   */
  getActive(id) {
    const item = this.items.get(id);
    if (!item) return null;
    if (item.expiresAt <= this.now()) return null;
    return item;
  }

  /**
   * Lists every Active_Item, newest first (5.1, 5.2, 5.3).
   *
   * @returns {StoredItem[]}
   */
  listActive() {
    const t = this.now();
    return [...this.items.values()]
      .filter((item) => item.expiresAt > t)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  /**
   * Removes one Item and subtracts its size from the Stored_Total (9.3).
   *
   * @param {string} id
   * @returns {boolean} true when an Item was removed
   */
  remove(id) {
    const item = this.items.get(id);
    if (!item) return false;
    this.items.delete(id);
    this.storedTotal -= item.size;
    return true;
  }

  /**
   * Removes every Item whose Expiry_Time has passed and subtracts each
   * removed Item's size from the Stored_Total (9.2, 9.3).
   *
   * @returns {number} the number of Items removed
   */
  sweep() {
    const t = this.now();
    let removed = 0;
    for (const [id, item] of this.items) {
      if (item.expiresAt <= t) {
        this.items.delete(id);
        this.storedTotal -= item.size;
        removed += 1;
      }
    }
    return removed;
  }

  /**
   * Runs `sweep()` on a timer. With the default 30-second interval, an expired
   * Item is removed within 60 seconds after its Expiry_Time (9.2). The timer
   * is unref'd so it never keeps the process alive on its own.
   *
   * @param {number} [intervalMs=30000]
   * @returns {NodeJS.Timeout} the interval handle, for `clearInterval`
   */
  startSweeper(intervalMs = DEFAULT_SWEEP_INTERVAL_MS) {
    const handle = setInterval(() => this.sweep(), intervalMs);
    handle.unref();
    return handle;
  }
}

module.exports = { ItemStore, DEFAULT_SWEEP_INTERVAL_MS };
