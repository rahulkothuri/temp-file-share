# Implementation Plan: Temporary File Share

## Overview

Build the app bottom-up in JavaScript (Node.js 20+, CommonJS, Express 4, `busboy`). The pure modules come first (config, classification, filename sanitization, formatting, HTTP header helpers, Item construction, ItemStore) so their property tests run without a server. Then the Express app factory and API routes are added, followed by the content and download routes, the static HTML/vanilla JS frontend, and finally the page routes and the `npm start` entry point that connect everything.

Tests use Node's built-in test runner (`node --test`), `fast-check` for property tests (at least 100 runs each, tagged `Feature: temporary-file-share, Property N: ...`), `supertest` for in-process HTTP tests, and `jsdom` for frontend tests. Every HTTP test builds its own app through a test helper with an injected clock and small limits, so no network port or real waiting is needed.

## Tasks

- [x] 1. Set up the project structure and tooling
  - Create `package.json` with `"start": "node src/server.js"`, `"test": "node --test"`, `"engines": { "node": ">=20" }`, dependencies `express@^4` and `busboy`, and devDependencies `fast-check`, `supertest`, `jsdom`
  - Create the directories `src/`, `src/routes/`, `src/http/`, `public/`, `test/`, `test/helpers/` and a `.gitignore` that ignores `node_modules/`
  - Use CommonJS modules throughout (`require` / `module.exports`)
  - _Requirements: 11.3, 11.4_

- [x] 2. Implement configuration loading
  - [x] 2.1 Implement `src/config.js`
    - Export `parseMbLimit(name, raw, defaultMb)` and `loadConfig(env = process.env)` as specified in the design
    - Defaults: `MAX_ITEM_MB` 25, `TOTAL_STORAGE_MB` 200, `PORT` 3000; return `{ perItemLimit, totalLimit, maxItemMb, totalMb, port }` with byte limits computed as `Math.round(mb * 1024 * 1024)`
    - An unset variable falls back to the default without a warning. A set value that is not a finite number greater than 0 (including `''`, `0`, negative numbers, and non-numeric text) logs a `console.warn` naming the variable and falls back to the default
    - _Requirements: 8.6, 8.7, 8.8, 11.2_

  - [ ]* 2.2 Write property test for limit configuration parsing
    - **Property 23: Limit configuration parsing**
    - Generate an unset variable (`undefined`), positive finite numbers, zero, negatives, `NaN`-producing strings, and empty strings for each variable; stub `console.warn` and assert the resulting limit and whether a warning naming the variable was logged
    - Assert that an unset variable gives the default with no warning, and that every set but invalid value gives the default with a warning
    - File: `test/config.property.test.js`
    - **Validates: Requirements 8.6, 8.7, 8.8**

  - [ ]* 2.3 Write unit tests for port selection
    - `PORT` unset gives 3000; `PORT=8080` gives 8080
    - File: `test/config.test.js`
    - _Requirements: 11.2_

- [x] 3. Implement content classification and filename sanitization
  - [x] 3.1 Implement `src/classify.js`
    - Export `extensionOf(name)`, `classify(displayName)` returning `{ category, ext }`, and `mediaTypeFor(category, ext)`
    - Use the extension sets and `MEDIA_TYPE` table from the design; match case-insensitively and never read the browser-declared content type
    - Fold Active_Content_Extensions into the Text category
    - `mediaTypeFor` returns `text/plain; charset=utf-8` for Text, the `MEDIA_TYPE` entry for Image/PDF/Audio/Video, and `application/octet-stream` for Download_Only
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5_

  - [ ]* 3.2 Write property test for extension-only classification
    - **Property 17: Content_Category is derived from the extension only**
    - Generate base names, extensions drawn from every list plus random and missing extensions with random letter casing, and random declared content types; assert the category depends only on the lower-cased extension
    - File: `test/classify.property.test.js`
    - **Validates: Requirements 10.1, 10.2, 10.3**

  - [x] 3.3 Implement `src/sanitize.js`
    - Export `sanitizeFilename(raw)` and `truncateKeepingExtension(name, max)` as specified in the design
    - Drop path components split on `/` and `\`, remove control characters (`\x00-\x1f`, `\x7f`), and trim the result
    - Return `unnamed-file` for an empty or dots-only result
    - Shorten names longer than 255 characters while keeping the final `.ext`. If the extension itself is longer than 255 characters, cut it so the result never exceeds 255 characters
    - _Requirements: 2.3, 2.4, 2.5_

  - [ ]* 3.4 Write property test for filename sanitization
    - **Property 3: Filename sanitization and truncation**
    - Generate names that mix path separators, control characters, Unicode, and lengths up to 600 characters; assert no separators or control characters remain, length ≤ 255, the extension is kept when the name is truncated, and empty results become `unnamed-file`
    - File: `test/sanitize.property.test.js`
    - **Validates: Requirements 2.3, 2.4, 2.5**

- [x] 4. Implement formatting and HTTP header helpers
  - [x] 4.1 Implement `src/format.js` as a module that works on both server and browser
    - Wrap it as a UMD-style script: export with `module.exports` under Node and set `window.FileShareFormat` in the browser, so the Homepage and Viewer reuse the same code
    - `formatSize(bytes)`: under 1024 gives `"N B"`; under 1 MiB gives `(bytes/1024).toFixed(1) + " KB"`; otherwise `(bytes/1048576).toFixed(1) + " MB"`
    - `formatTimeRemaining(ms)`: when `ms >= 60000`, return `"Hh Mm"` with floored hours and minutes; otherwise return `"Ns"` with floored seconds. The value counts as displayed zero when `ms < 1000`
    - Export `isDisplayedZero(ms)` so the Homepage and Viewer share the same expiry trigger
    - _Requirements: 5.4, 5.9, 5.12, 6.11_

  - [ ]* 4.2 Write property test for human-readable size formatting
    - **Property 15: Human-readable size formatting**
    - Generate byte counts from 0 to several GB; assert the unit matches the magnitude, KB/MB values have one decimal place, and parsing the number back is within one rounding unit of the input
    - File: `test/format.property.test.js`
    - **Validates: Requirements 5.4**

  - [ ]* 4.3 Write unit tests for Time_Remaining formatting
    - Examples: `86400000` gives `24h 0m`, `3600000` gives `1h 0m`, `60000` gives `0h 1m`, `59999` gives `59s`, and `999` is displayed zero
    - File: `test/format.test.js`
    - _Requirements: 5.9_

  - [x] 4.4 Implement `src/http/headers.js`
    - Export `NOSNIFF`, `CSP_INLINE_DEFAULT` (`default-src 'none'; sandbox`), `CSP_INLINE_PDF` (no `sandbox`, includes `script-src 'none'`), `CSP_DOWNLOAD`, `CSP_PAGE` (`default-src 'self'`), and `contentDisposition(type, filename)` exactly as in the design
    - `contentDisposition` emits an ASCII fallback `filename="…"` with non-printable characters, `"`, and `\` replaced, plus an RFC 5987 `filename*=UTF-8''…` value
    - _Requirements: 7.3, 10.6, 10.7_

  - [ ]* 4.5 Write property test for the download filename encoding round trip
    - **Property 16: Download filename encoding round trip**
    - Generate Unicode Display_Names (including emoji, quotes, `*`, `'`, `(`, `)`); extract `filename*`, strip `UTF-8''`, apply `decodeURIComponent`, and assert it equals the input exactly
    - File: `test/headers.property.test.js`
    - **Validates: Requirements 7.3**

- [x] 5. Implement Item construction
  - [x] 5.1 Implement `src/items.js`
    - Export `DURATIONS` (label to ms, in UI order), `DEFAULT_DURATION_LABEL = '1 hour'`, and `resolveExpiry(value)`. `resolveExpiry` returns the duration for an allowed label, the 1-hour duration for `undefined` or `''`, and `null` for any other value
    - Export `newItemId()` using `crypto.randomBytes(16).toString('hex')`
    - Export `textDisplayName(text)` as specified in the design (first non-blank line, 60 characters, then `…`)
    - Export `buildTextItem({ text, durationMs, now })`: content `Buffer.from(text, 'utf8')`, `kind: 'text'`, category `Text`, mediaType `text/plain; charset=utf-8`, `createdAt = now`, `expiresAt = now + durationMs`
    - Export `buildFileItem({ filename, content, durationMs, now })`: sanitized Display_Name, then `classify` and `mediaTypeFor`
    - Export `typeLabel(item)` (`Text`, upper-case extension, or `File`) and `toPublicMetadata(item, now)` returning `{ id, displayName, kind, typeLabel, size, sizeHuman, category, canView, expiresAt (ISO string), remainingMs }`
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 2.3, 2.6, 3.3, 3.4, 5.4, 5.5, 5.6, 10.11_

  - [ ]* 5.2 Write property test for text content preservation
    - **Property 1: Text content is preserved exactly**
    - Generate Unicode strings with mixed `\n`, `\r\n`, `\r`, tabs, and spaces that contain at least one non-whitespace character; assert `item.content.equals(Buffer.from(t, 'utf8'))` and `item.size === Buffer.byteLength(t, 'utf8')`
    - File: `test/items.text-content.property.test.js`
    - **Validates: Requirements 1.1**

  - [ ]* 5.3 Write property test for text Display_Name derivation
    - **Property 2: Text Display_Name derivation**
    - Generate texts with leading blank lines and first lines shorter than, equal to, and longer than 60 characters; assert the name and the `…` suffix rule
    - File: `test/items.display-name.property.test.js`
    - **Validates: Requirements 1.2**

  - [ ]* 5.4 Write property test for Expiry_Time computation
    - **Property 6: Expiry_Time equals creation time plus duration**
    - For any allowed label and creation time `c`, assert `expiresAt === c + DURATIONS[label]`; also assert that a missing expiry resolves to 1 hour
    - File: `test/items.expiry.property.test.js`
    - **Validates: Requirements 3.3, 3.4**

  - [ ]* 5.5 Write property test for identifier entropy and uniqueness
    - **Property 22: Identifiers are high-entropy and unique**
    - Generate batches of up to 1,000 ids; assert each matches `/^[0-9a-f]{32}$/` (128 bits) and that all are distinct
    - File: `test/items.id.property.test.js`
    - **Validates: Requirements 10.11**

- [x] 6. Implement the ItemStore
  - [x] 6.1 Implement `src/store.js`
    - Implement the `ItemStore` class from the design: constructor `{ perItemLimit, totalLimit, now = Date.now }`, plus `reserve`, `commit`, `release`, `getActive`, `listActive`, `sweep`, and `remove(id)`, which subtracts the removed Item's size
    - Keep every method synchronous so `storedTotal + reserved ≤ totalLimit` holds at every point; make `release` idempotent through `token.released`
    - Add `startSweeper(intervalMs = 30000)`, which runs `sweep()` on a `setInterval` that calls `.unref()` and returns the handle, so expired Items are removed within 60 seconds
    - A new store starts with an empty map, `storedTotal = 0`, and `reserved = 0`
    - _Requirements: 5.1, 5.2, 5.3, 8.3, 8.4, 8.5, 9.1, 9.2, 9.3, 9.6_

  - [ ]* 6.2 Write property test for the total memory invariant under concurrency
    - **Property 10: Total memory invariant under concurrency**
    - Generate random sequences that interleave `reserve(declared)`, `commit(token, item of actual size ≤ token.amount)`, `release(token)`, and `sweep()` with a moving clock; after every step assert `storedTotal ≤ totalLimit`, `storedTotal + reserved ≤ totalLimit`, and `storedTotal === sum of sizes in the map`
    - File: `test/store.concurrency.property.test.js`
    - **Validates: Requirements 8.4**

  - [ ]* 6.3 Write property test for removal accounting
    - **Property 12: Removal reduces Stored_Total exactly**
    - Commit a random set of Items, then remove a random subset through `remove` and through `sweep` after expiry; assert that `storedTotal` drops by exactly the removed sizes
    - File: `test/store.removal.property.test.js`
    - **Validates: Requirements 9.3**

  - [ ]* 6.4 Write property test for Active_Item listing
    - **Property 14: Item_List contains exactly the active Items, newest first**
    - Generate Items with random `createdAt` and `expiresAt` around an injected `now`; assert `listActive()` returns exactly those with `expiresAt > now`, sorted by `createdAt` descending
    - File: `test/store.list.property.test.js`
    - **Validates: Requirements 5.1, 5.2, 5.3**

  - [ ]* 6.5 Write unit tests for ItemStore edge cases
    - A new store is empty with `storedTotal` 0
    - `getActive` returns `null` for an Item at or past `expiresAt` before any sweep
    - `reserve` returns `null` when the limit would be exceeded
    - `startSweeper` removes an expired Item when timers are mocked with `node:test` `mock.timers`
    - File: `test/store.test.js`
    - _Requirements: 8.3, 9.1, 9.2, 9.6_

- [x] 7. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 8. Implement the Express app factory and item API routes
  - [x] 8.1 Create the app factory and the upload route
    - In `src/server.js`, export `createApp({ config, store })`. It builds an Express app with `x-powered-by` disabled, mounts the items router, and adds a final error handler that returns a generic `500 { error }` without Item content. Do not call `listen` yet
    - In `src/routes/items.js`, implement `POST /api/items` following the design's upload pipeline:
      - Define `MULTIPART_OVERHEAD = 64 * 1024`. Before reserving or reading the body, if `Content-Length` is present and exceeds `perItemLimit + MULTIPART_OVERHEAD`, reject with `413` stating the limit in MB (do not reserve). This bounds the bytes one request can buffer while parsing to about one Per_Item_Limit plus framing
      - Reserve `min(Content-Length or perItemLimit, perItemLimit)` before parsing. On `null`, respond `507` with the storage-full message (do not read the body further)
      - Configure busboy with `limits: { files: 1, fileSize: perItemLimit, fieldSize: perItemLimit + 1, fields: 2 }` and `defParamCharset: 'utf8'`, so one file plus the two expected fields are parsed and non-ASCII file names decode correctly
      - Collect the `text` and `expiry` fields and buffer the single `file` part as chunks
      - Treat a file part with an empty file name and zero bytes as "no file"
      - When the file stream emits `limit`, drop the buffered chunks and respond `413`. When `filesLimit` fires, respond `400` "Only one file can be shared per submission."
      - After parsing, validate in this order: text and file together give `400` "Only one item can be shared per submission."; nothing to share gives `400` "There is nothing to share."; an invalid expiry gives `400` listing the allowed values; text over the limit (or a truncated `text` field) gives `413`
      - Build the Item with `buildTextItem` or `buildFileItem` using `store.now()`
      - If `item.size > token.amount` (only possible when a field declares a non-UTF-8 charset), call `store.release(token)` and `store.reserve(item.size)` in the same synchronous step, and respond `507` if that returns `null`
      - Call `store.commit` and respond `201` with `toPublicMetadata`
    - Implement one drain helper used by every rejection path: `req.unpipe()` busboy, drop the retained field and file chunks, then `req.resume()` to discard the rest of the body so the browser can read the JSON error instead of seeing a connection reset (Requirement 4.5). Cap the drain — once discarded bytes exceed `perItemLimit + MULTIPART_OVERHEAD` past the rejection point, call `req.destroy()`. Do not set `Connection: close` and stop reading, which is what caused the browser network error
      - Every rejection path calls `store.release(token)` exactly once (when a token exists), drains the body through this helper, responds with `{ error: message }`, and leaves the map untouched. 413 messages state the limit in MB using `config.maxItemMb`
    - Reject non-multipart requests with `400`
    - Create `test/helpers/testApp.js` exporting `makeTestApp({ perItemLimitBytes, totalLimitBytes, startTime })`. It returns `{ app, store, clock }`, where `clock.advance(ms)` moves the store's injected `now`
    - _Requirements: 1.1, 1.3, 1.4, 1.5, 2.1, 2.2, 2.6, 2.7, 2.8, 3.3, 3.4, 3.5, 4.5, 8.1, 8.2, 8.3, 8.4, 8.5_

  - [x] 8.2 Implement the list and metadata routes in `src/routes/items.js`
    - `GET /api/items` returns `200 { items: listActive().map(toPublicMetadata), limits: { perItemLimit, maxItemMb } }`. The `limits` field lets the Homepage show the Per_Item_Limit and check file sizes before upload
    - `GET /api/items/:id` returns `200` metadata for an Active_Item. It returns `404 { error: "This item has expired or does not exist." }` for unknown, expired, or malformed ids (anything not matching `/^[0-9a-f]{32}$/`)
    - _Requirements: 4.2, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.11, 9.1_

  - [ ]* 8.3 Write property test for single-item enforcement
    - **Property 5: Single-item submissions are enforced**
    - Generate three kinds of submission: non-whitespace text plus a file, two or more files, and whitespace-only or empty text with no file. Assert `400` and that the store size and `storedTotal` are unchanged
    - File: `test/api.single-item.property.test.js`
    - **Validates: Requirements 1.3, 2.7, 2.8**

  - [ ]* 8.4 Write property test for invalid expiry rejection
    - **Property 7: Invalid expiry is rejected**
    - Generate expiry strings that are not one of the four labels and are non-empty; assert `400`, that the message lists the allowed values, and that no Item was added
    - File: `test/api.invalid-expiry.property.test.js`
    - **Validates: Requirements 3.5**

  - [ ]* 8.5 Write property test for per-item limit rejection
    - **Property 8: Per-item limit rejection (413)**
    - Use a small Per_Item_Limit (for example 1 KB). Generate file buffers and multi-byte UTF-8 texts that exceed it; assert `413`, that the message states the limit in MB, and that the store is unchanged with `reserved` back at 0
    - File: `test/api.per-item-limit.property.test.js`
    - **Validates: Requirements 8.1, 8.2**

  - [ ]* 8.6 Write property test for total-limit rejection
    - **Property 9: Total-limit rejection (507)**
    - Pre-fill the store to random levels, then submit Items within the Per_Item_Limit whose size would exceed the Total_Memory_Limit; assert `507` with the storage-full message and an unchanged store
    - File: `test/api.total-limit.property.test.js`
    - **Validates: Requirements 8.3**

  - [ ]* 8.7 Write property test for rejection atomicity
    - **Property 11: Rejections leave the store unchanged**
    - Generate a mix of invalid submissions (400, 413, and 507 cases) against a pre-populated store; snapshot the ids, sizes, `storedTotal`, and `reserved` before each request and assert they are identical afterwards
    - File: `test/api.rejection-atomicity.property.test.js`
    - **Validates: Requirements 8.5**

  - [ ]* 8.8 Write unit tests for the item API
    - The text response shape contains id, displayName, size, and expiresAt (1.4)
    - The file response shape also contains category (2.6)
    - A missing expiry gives 1 hour (3.4)
    - Files with an unusual extension and declared type are accepted (2.2)
    - The list JSON fields and the `limits` echo are correct, a Download_Only Item has `canView: false`, and a malformed id gives `404`
    - A `POST /api/items` whose `Content-Length` exceeds `perItemLimit + 64 KB` receives the `413` JSON error body (the error message, not a reset connection) and leaves the store unchanged (4.5, 8.1)
    - File: `test/api.items.test.js`
    - _Requirements: 1.4, 1.5, 2.2, 2.6, 3.4, 4.5, 5.4, 5.5, 5.6, 8.1_

  - [ ]* 8.9 Write property test for oversize Content-Length rejection
    - **Property 24: Oversize request bodies are rejected before buffering**
    - Use a small Per_Item_Limit (for example 1 KB). Generate multipart bodies whose total size, and therefore `Content-Length`, exceeds `perItemLimit + 64 KB`; assert `413`, that the message states the limit in MB, that the store's Items and `storedTotal` are unchanged, and that `reserved` is back at 0 (the body is rejected before any reservation)
    - File: `test/api.content-length.property.test.js`
    - **Validates: Requirements 8.1, 8.4**

- [x] 9. Implement the content and download routes
  - [x] 9.1 Implement the download handler in `src/routes/content.js` and mount the router in `createApp`
    - `GET /api/items/:id/download`: look up the Item with `store.getActive`. If it is missing, respond `404 { error: "This item has expired or does not exist." }`
    - Set `Content-Disposition` with `contentDisposition('attachment', name)`. The name is the Display_Name for a File_Item and `pasted-text-<first 8 chars of id>.txt` for a Text_Item
    - Set `Content-Type` to `item.mediaType` (`text/plain; charset=utf-8` for a Text_Item), `Content-Length` to `item.size`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: CSP_DOWNLOAD`
    - Send `item.content` unchanged with `res.end(buffer)`
    - Export the handler so the inline route can delegate to it
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 9.1, 9.5, 10.6_

  - [x] 9.2 Implement the inline content handler in `src/routes/content.js`
    - `GET /api/items/:id/content`: respond `404` for a non-active id. Delegate to the download handler when the category is Download_Only
    - Set `Content-Type` (`text/plain; charset=utf-8` for Text, `item.mediaType` otherwise), `X-Content-Type-Options: nosniff`, `Accept-Ranges: bytes`, and `Content-Security-Policy` (`CSP_INLINE_PDF` for PDF, `CSP_INLINE_DEFAULT` for every other category)
    - Handle ranges with `req.range(item.size)`:
      - `-1` gives `416` with `Content-Range: bytes */size`
      - A single valid range gives `206` with `Content-Range: bytes start-end/size`, a matching `Content-Length`, and `content.subarray(start, end + 1)`
      - No range, a malformed range (`-2`), or multiple ranges give `200` with the full content
    - _Requirements: 6.9, 9.1, 9.5, 10.4, 10.5, 10.6, 10.7, 10.8_

  - [ ]* 9.3 Write property test for the upload/download round trip
    - **Property 4: File upload/download round trip**
    - Generate random byte arrays (including empty and binary data with every byte value) within a small Per_Item_Limit and random file names; upload through `POST /api/items`, download, and assert the body is byte-identical and `Content-Length` equals the size
    - File: `test/content.roundtrip.property.test.js`
    - **Validates: Requirements 2.1, 7.1, 7.2, 7.6**

  - [ ]* 9.4 Write property test for inline Content-Type
    - **Property 18: Inline Content-Type matches the category**
    - Generate file names across the Image, PDF, Audio, Video, Text, and Active_Content extension lists; assert the inline `Content-Type` is `text/plain; charset=utf-8` for Text and active-content files, and the standard media type otherwise
    - File: `test/content.content-type.property.test.js`
    - **Validates: Requirements 10.4, 10.5**

  - [ ]* 9.5 Write property test for security headers
    - **Property 19: Security headers on every content response**
    - For random Items of every category, assert both inline and download responses carry `nosniff`. Assert inline CSP for PDF has no `sandbox` and contains `script-src 'none'`, and that every other inline CSP contains `sandbox` without `allow-scripts`
    - File: `test/content.security-headers.property.test.js`
    - **Validates: Requirements 10.6, 10.7**

  - [ ]* 9.6 Write property test for Download_Only handling
    - **Property 20: Download_Only is never served inline**
    - Generate file names with no extension or with an unknown extension; assert the inline route returns `Content-Disposition: attachment...`
    - File: `test/content.download-only.property.test.js`
    - **Validates: Requirements 10.8**

  - [ ]* 9.7 Write property test for Range requests
    - **Property 21: Range requests return the requested bytes**
    - Generate content and valid `start <= end < size` ranges (including `bytes=start-` and suffix `bytes=-n` forms); assert `206`, the exact `Content-Range`, and a body equal to the expected slice
    - File: `test/content.range.property.test.js`
    - **Validates: Requirements 6.9**

  - [ ]* 9.8 Write unit tests for content and download edge cases
    - A Text_Item download has file name `pasted-text-xxxxxxxx.txt`, `text/plain; charset=utf-8`, and a UTF-8 body
    - A non-ASCII file name survives in `filename*`
    - An unsatisfiable range gives `416`, and an unknown id gives `404` with the error message
    - File: `test/content.test.js`
    - _Requirements: 7.3, 7.4, 7.5, 9.5_

- [x] 10. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Build the Homepage frontend
  - [x] 11.1 Create `public/index.html` and `public/styles.css`
    - Place the Storage_Notice above the Upload_Form. It must state that Items are kept in server memory and can be deleted before they expire when the server restarts, redeploys, or sleeps after a period without traffic
    - The Upload_Form contains a `<textarea>`, a single `<input type="file">` (no `multiple`), a `#limit-label` element next to it, an expiry `<select>` with options `10 minutes`, `1 hour`, `6 hours`, `24 hours` in that order and `1 hour` `selected`, a submit button, an in-progress indicator, and a message area
    - Add an empty `#item-list` container
    - Load only same-origin scripts, `/js/format.js` then `/app.js`, with no inline scripts or styles, so the page works under `default-src 'self'`
    - Use monospace and `pre-wrap` styles that the Viewer reuses, and images scaled with `max-width: 100%`
    - _Requirements: 3.1, 3.2, 4.1, 4.2, 11.1_

  - [x] 11.2 Implement Item_List rendering and countdowns in `public/app.js`
    - `loadItems()` fetches `/api/items`, stores `limits`, fills `#limit-label` with the Per_Item_Limit in MB, and renders rows
    - Build every row with `document.createElement` and `textContent` only. Never use `innerHTML` with Item data
    - Each row shows Display_Name, `typeLabel`, `sizeHuman`, and Time_Remaining. It has a View link to `/item/:id` when `canView` is true, otherwise the label "Preview not available", and always a Download link to `/api/items/:id/download`
    - Show "No items shared yet." when the list is empty
    - For each row, store a deadline of `performance.now() + remainingMs`. A 1-second interval re-renders Time_Remaining with `FileShareFormat.formatTimeRemaining`, removes a row when `isDisplayedZero`, and shows the empty message when the last row is removed
    - Reload the list every 30 seconds
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 10.9_

  - [x] 11.3 Implement Upload_Form behavior in `public/app.js`
    - On submit, if a file is selected and `file.size > limits.perItemLimit`, show an error with the limit in MB and return before sending
    - Otherwise build a `FormData` with `text`, `expiry`, and the optional `file`, disable the submit button, and show the in-progress indicator while the `fetch` to `POST /api/items` runs
    - On success, clear the textarea and file input, show a confirmation containing the new Display_Name (set with `textContent`), and call `loadItems()`
    - On error, show the server's `error` message, or a generic message on network failure, and keep the text and the selected expiry
    - Re-enable the button in every case
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 10.9_

  - [ ]* 11.4 Write jsdom unit tests for the Homepage
    - Load `public/index.html` into JSDOM with `runScripts: 'dangerously'`, inject `src/format.js` and `public/app.js`, and stub `fetch`
    - Assert the Storage_Notice comes before the form, the expiry option order and the `1 hour` default, and that a Display_Name like `<img src=x onerror=alert(1)>` renders as literal text
    - Assert the "Preview not available" label for Download_Only Items, the "No items shared yet." message, the oversize file check that sends no request, and the error path that keeps the text and expiry
    - File: `test/frontend.homepage.test.js`
    - _Requirements: 3.1, 3.2, 4.5, 4.6, 5.6, 5.8, 10.9, 11.1_

- [x] 12. Build the Viewer frontend
  - [x] 12.1 Create `public/item.html` and `public/viewer.js`, and add Viewer styles to `public/styles.css`
    - The shell loads `/js/format.js` and `/viewer.js` and contains elements for name, size, Time_Remaining, content, and the Download action
    - `viewer.js` reads the id from `location.pathname`, fetches `/api/items/:id`, and renders the name and size with `textContent`, plus the Download link
    - Render content by category:
      - Image: `<img>` with `max-width: 100%`
      - PDF: `<iframe src="/api/items/:id/content">`
      - Text: fetch the content and set it as `textContent` of a `<pre>`
      - Audio: `<audio controls>`
      - Video: `<video controls>`, which includes full-screen controls
      - Download_Only: "Preview is not available for this file type."
    - Add `error` handlers on img, audio, and video that show "This browser cannot preview this file." with the Download action
    - Run the countdown from the server's `remainingMs` against a `performance.now()` deadline, updating once per second. At displayed zero, replace the content and the Download action with "This item has expired."
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8, 6.10, 6.11, 10.10_

  - [ ]* 12.2 Write jsdom unit tests for the Viewer
    - With a stubbed `fetch` and `location`, assert the element rendered for each category, the Download_Only message, and the fallback message after the media `error` event fires
    - Assert that Text content and a Display_Name containing HTML markup render as literal text, and that "This item has expired." replaces the content and the Download action when the countdown reaches zero (use mocked timers)
    - File: `test/frontend.viewer.test.js`
    - _Requirements: 6.1, 6.2, 6.4, 6.5, 6.6, 6.7, 6.8, 6.11, 10.10_

- [x] 13. Add the page routes and the server entry point
  - [x] 13.1 Implement `src/routes/pages.js` and finish `src/server.js`
    - `GET /` sends `public/index.html` with `Content-Security-Policy: CSP_PAGE`
    - `GET /item/:id` sends `public/item.html` with status `200` and `CSP_PAGE` when `store.getActive(id)` returns an Item. Otherwise it responds `404` with a static HTML page that says "This item has expired or does not exist." and links to `/`
    - `GET /js/format.js` serves `src/format.js`. `express.static('public', { index: false })` serves `app.js`, `viewer.js`, and `styles.css`
    - Mount the pages router in `createApp`
    - In `src/server.js`, under `require.main === module`, call `loadConfig()`, create the `ItemStore`, call `store.startSweeper()`, call `createApp(...).listen(config.port)`, and log the port and limits
    - _Requirements: 9.2, 9.4, 9.6, 10.10, 11.1, 11.2, 11.3_

  - [ ]* 13.2 Write property test for expired Item unavailability
    - **Property 13: Expired Items are unavailable**
    - Create Items with random durations through the API, advance the injected clock to or past `expiresAt` without sweeping, and assert `404` from `/item/:id`, `/api/items/:id/content`, and `/api/items/:id/download`, and that the Item is absent from `GET /api/items`
    - File: `test/pages.expired.property.test.js`
    - **Validates: Requirements 9.1, 9.5, 5.2**

  - [ ]* 13.3 Write unit tests for page routes
    - `GET /` returns `200` with `Content-Security-Policy: default-src 'self'`
    - `GET /item/:id` returns `200` for an Active_Item and `404` with the expired message and a link to `/` otherwise
    - `/js/format.js`, `/app.js`, and `/viewer.js` are served
    - File: `test/pages.test.js`
    - _Requirements: 9.4, 11.1_

  - [ ]* 13.4 Write integration tests for end-to-end flows
    - Using `makeTestApp`, create a text Item and a file Item, list them newest first, open both Viewer URLs, fetch inline content and downloads, then advance the clock and run `store.sweep()`
    - Assert the Items are gone and `storedTotal` returns to 0
    - Fire several concurrent uploads near the Total_Memory_Limit and assert `storedTotal` never exceeds it
    - File: `test/integration.test.js`
    - _Requirements: 1.1, 2.1, 5.3, 7.1, 8.4, 9.2, 9.3_

- [x] 14. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. Each task references specific requirements for traceability.
- Each property test lives in its own file, so parallel tasks never write to the same file. Run all tests with `npm test` (`node --test`). Start the app with `npm start`. `MAX_ITEM_MB`, `TOTAL_STORAGE_MB`, and `PORT` override the defaults.
- Config warnings: an unset `MAX_ITEM_MB` or `TOTAL_STORAGE_MB` uses the default silently, and a set but invalid value logs a warning. Requirement 8.8, the design's `parseMbLimit`, and Property 23 all agree on this.
- busboy's default `fieldSize` is 1 MB, which would silently truncate long pasted text. Task 8.1 raises it to `perItemLimit + 1` and treats a truncated field as `413`. The design's upload pipeline records the same setting.
- Reserving `min(Content-Length, perItemLimit)` is deliberately conservative. Near the limit, an upload that would fit by its actual size can still get `507`. This matches the design.
- Task 8.1 rejects any request whose `Content-Length` exceeds `perItemLimit + 64 KB` before reading the body, and lowers busboy's `fields` limit to 2 (and `files` to 1). Together these bound parse-time memory to about one Per_Item_Limit plus multipart framing instead of the ~3× a text field, its retained copy, and the file could reach. Chunked requests without a `Content-Length` cannot be checked up front and still rely on the streaming per-part byte limits. Property 24 (task 8.9) covers the early rejection; the design's upload pipeline records the same settings.
- Every rejection path drains the request body (`req.unpipe()`, drop buffered chunks, `req.resume()`, capped by `req.destroy()`) before sending the JSON error, instead of closing the connection. This keeps the browser from reporting a generic network error on an early `413`/`507` (Requirement 4.5) and matches the design's error-handling section.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "3.1", "3.3", "4.1", "4.4", "6.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.2", "3.4", "4.2", "4.3", "4.5", "5.1", "6.2", "6.3", "6.4", "6.5"] },
    { "id": 3, "tasks": ["5.2", "5.3", "5.4", "5.5"] },
    { "id": 4, "tasks": ["7"] },
    { "id": 5, "tasks": ["8.1"] },
    { "id": 6, "tasks": ["8.2"] },
    { "id": 7, "tasks": ["8.3", "8.4", "8.5", "8.6", "8.7", "8.8", "8.9"] },
    { "id": 8, "tasks": ["9.1"] },
    { "id": 9, "tasks": ["9.2"] },
    { "id": 10, "tasks": ["9.3", "9.4", "9.5", "9.6", "9.7", "9.8"] },
    { "id": 11, "tasks": ["10"] },
    { "id": 12, "tasks": ["11.1"] },
    { "id": 13, "tasks": ["11.2", "12.1"] },
    { "id": 14, "tasks": ["11.3", "12.2"] },
    { "id": 15, "tasks": ["11.4"] },
    { "id": 16, "tasks": ["13.1"] },
    { "id": 17, "tasks": ["13.2", "13.3", "13.4"] },
    { "id": 18, "tasks": ["14"] }
  ]
}
```
