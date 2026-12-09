# Design Document

## Overview

Temporary File Share is a single Node.js/Express web service that stores pasted text and uploaded files in process memory (RAM) and serves a plain HTML/CSS/JavaScript frontend. There is no database, object store, or other external dependency. The service runs as one Render web service, started with `npm start`, on Node.js 20+.

The server owns all state: an in-memory `ItemStore` holds every `Item` (content bytes plus metadata), tracks the running `Stored_Total`, reserves memory for in-flight uploads so concurrent requests cannot overshoot the total limit, and sweeps expired Items on a timer. The frontend is "dumb": the Homepage and Viewer are static HTML shells whose JavaScript fetches JSON from the server and renders it with `textContent`, so no Item metadata or Text content is ever interpreted as markup.

Three design problems from the requirements phase drive specific choices below and are called out where they occur:

1. **PDF vs. CSP (6.3 and 10.7).** A strict `Content-Security-Policy: ...; sandbox` (or a sandboxed iframe) stops Chrome's built-in PDF viewer from rendering. The server therefore sends two different inline CSP strings: a `sandbox`-based policy for Text/Image/Audio/Video, and a `sandbox`-free policy for PDF that still sets `script-src 'none'`. Both forbid script execution in the app origin, so 10.7 holds for every inline type while 6.3 still renders.
2. **Concurrent uploads vs. the total limit (8.4).** Byte counting alone is not enough: two uploads that each fit when they start can together exceed `Total_Memory_Limit`. The store uses a reservation mechanism: an upload atomically reserves an upper bound of memory before any bytes are buffered, streams and counts actual bytes, then commits the actual size (or releases the reservation on failure). The invariant `Stored_Total + reserved ≤ Total_Memory_Limit` is maintained at every synchronous step.
3. **Parse-time memory vs. the per-item limit (8.1 and 8.4).** A multipart body can momentarily hold more than the file it carries: a pasted-text field, busboy's retained copy of that field, and the file part can coexist while parsing, so a naive handler could buffer several times the Per_Item_Limit even though the reservation only covers one item's worth. The handler bounds this in two ways. It rejects any request whose `Content-Length` exceeds `Per_Item_Limit + MULTIPART_OVERHEAD` (a fixed 64 KB framing allowance) before reading the body, and it limits busboy to one file and two fields. Requests sent without a `Content-Length` (chunked) cannot be checked up front and fall back to the streaming per-part byte limits.

### Technology choices

| Concern | Choice | Reason |
| --- | --- | --- |
| Runtime | Node.js 20+ | Required by 11.4; stable `crypto`, `fetch`, streams. |
| HTTP framework | Express 4 | Minimal routing/middleware; no heavy dependencies. |
| Multipart parsing | `busboy` | Streaming parser gives byte-level control to enforce the per-item limit mid-stream and abort (8.1), and to drive reservation before buffering (8.4). |
| Storage | In-process `Map` | Requirement 11.3 forbids external storage; RAM-only is accepted (Introduction). |
| Identifiers | `crypto.randomBytes(16)` (hex) | 128 bits from a CSPRNG (10.11), URL-safe. |
| Frontend | Static HTML + vanilla JS | No build step; `script-src 'self'` only; rendering via `textContent` for XSS safety (10.9, 10.10). |

## Architecture

```
                         Render web service (single process)
 ┌──────────────────────────────────────────────────────────────────────┐
 │  Express app                                                           │
 │                                                                        │
 │  GET  /                      → static Homepage shell (index.html)      │
 │  GET  /item/:id              → Viewer shell or 404 page (9.4)           │
 │  GET  /api/items             → list Active_Items (JSON)                 │
 │  POST /api/items             → create Text_Item / File_Item            │
 │  GET  /api/items/:id         → Item metadata (JSON)                    │
 │  GET  /api/items/:id/content → Inline_Content_Response (Range, CSP)    │
 │  GET  /api/items/:id/download→ Download_Response                       │
 │                                                                        │
 │   ┌───────────────┐   ┌──────────────┐   ┌───────────────────────┐    │
 │   │ upload handler│──▶│  ItemStore   │◀──│ expiry sweeper (timer)│    │
 │   │ (busboy +     │   │  Map<id,Item>│   │  every 30s            │    │
 │   │  reservation) │   │  storedTotal │   └───────────────────────┘    │
 │   └───────────────┘   │  reserved    │                                │
 │   ┌───────────────┐   └──────────────┘                                │
 │   │ classifier    │   ┌──────────────┐                                │
 │   │ ext→category  │   │ config (env) │  PORT / MAX_ITEM_MB /          │
 │   └───────────────┘   └──────────────┘  TOTAL_STORAGE_MB              │
 └──────────────────────────────────────────────────────────────────────┘
          ▲                                   ▲
          │ fetch JSON / content              │ fetch JSON / content
   ┌──────┴───────┐                    ┌──────┴───────┐
   │ Homepage JS  │                    │  Viewer JS   │
   │ (list, form, │                    │ (render by   │
   │  countdowns) │                    │  category,   │
   │              │                    │  countdown)  │
   └──────────────┘                    └──────────────┘
```

### Module layout

```
package.json          # "start": "node src/server.js", engines.node >= 20
src/
  server.js           # builds the Express app, starts the sweeper, listens on PORT
  config.js           # parses MAX_ITEM_MB / TOTAL_STORAGE_MB / PORT with defaults (8.6-8.8, 11.2)
  store.js            # ItemStore: add/get/list/remove, reservation, storedTotal, sweep (8, 9)
  items.js            # Item construction: text-item / file-item, display-name, size (1, 2)
  classify.js         # extension → Content_Category and media type (10.1-10.3, 10.5)
  sanitize.js         # filename sanitization + truncation (2.3-2.5)
  format.js           # size + time-remaining formatting (5.4, 5.9); UMD, also served to the browser at /js/format.js
  routes/
    items.js          # POST /api/items, GET /api/items, GET /api/items/:id
    content.js        # GET content (inline, Range, CSP) + GET download (7, 10, 6.9)
    pages.js          # GET /, GET /item/:id (9.4)
  http/
    headers.js        # CSP strings, nosniff, Content-Disposition encoding (7.3, 10.4-10.7)
public/
  index.html          # Homepage shell: Storage_Notice, Upload_Form, Item_List container (5, 11.1)
  item.html           # Viewer shell
  app.js              # Homepage JS (fetch list, submit form, countdowns) (4, 5)
  viewer.js           # Viewer JS (render by category, countdown) (6)
  styles.css
test/                 # unit + property tests
```

## Components and Interfaces

### Configuration (`config.js`)

Reads environment at startup once.

```js
const DEFAULT_MAX_ITEM_MB = 25;      // Per_Item_Limit default (26,214,400 bytes)
const DEFAULT_TOTAL_MB = 200;        // Total_Memory_Limit default (209,715,200 bytes)
const MB = 1024 * 1024;

// Parses one "MB" env var. Positive finite number → that value; otherwise warn + default. (8.6-8.8)
function parseMbLimit(name, raw, defaultMb) {
  if (raw === undefined) return defaultMb;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n;
  console.warn(`Invalid ${name}=${JSON.stringify(raw)}; using default ${defaultMb} MB`);
  return defaultMb;
}

function loadConfig(env = process.env) {
  const maxItemMb = parseMbLimit('MAX_ITEM_MB', env.MAX_ITEM_MB, DEFAULT_MAX_ITEM_MB);
  const totalMb = parseMbLimit('TOTAL_STORAGE_MB', env.TOTAL_STORAGE_MB, DEFAULT_TOTAL_MB);
  const port = Number(env.PORT) > 0 ? Number(env.PORT) : 3000; // 11.2
  return {
    perItemLimit: Math.round(maxItemMb * MB),
    totalLimit: Math.round(totalMb * MB),
    maxItemMb, totalMb, port,
  };
}
```

"Positive number" is interpreted as a finite number strictly greater than zero. A set value of `0`, a negative number, `NaN`, the empty string, or non-numeric text falls back to the default with a warning (8.8). An unset variable uses the default without a warning.

### Content classification (`classify.js`)

Classification is a pure function of the file name extension only; the browser-declared content type is ignored (10.1). Matching is case-insensitive.

```js
const IMAGE = new Set(['png','jpg','jpeg','gif','webp','bmp','avif']);
const AUDIO = new Set(['mp3','wav','ogg','oga','m4a','aac','flac','opus']);
const VIDEO = new Set(['mp4','webm','ogv','mov']);
const TEXT  = new Set(['txt','md','csv','tsv','log','json','yaml','yml','ini','toml',
                       'css','js','ts','py','java','c','cpp','h','cs','go','rb','rs',
                       'php','sh','sql']);
// Active content is deliberately folded into Text so it is served as text/plain and cannot execute. (10.2)
const ACTIVE = new Set(['html','htm','xhtml','shtml','svg','xml','xsl','xslt','mht','mhtml']);

const MEDIA_TYPE = {               // standard media types for inline Image/PDF/Audio/Video (10.5)
  png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp',
  bmp:'image/bmp', avif:'image/avif', pdf:'application/pdf',
  mp3:'audio/mpeg', wav:'audio/wav', ogg:'audio/ogg', oga:'audio/ogg', m4a:'audio/mp4',
  aac:'audio/aac', flac:'audio/flac', opus:'audio/opus',
  mp4:'video/mp4', webm:'video/webm', ogv:'video/ogg', mov:'video/quicktime',
};

function extensionOf(name) {
  const dot = name.lastIndexOf('.');
  if (dot <= 0 || dot === name.length - 1) return ''; // no leading-dot or trailing-dot extension
  return name.slice(dot + 1).toLowerCase();
}

function classify(displayName) {
  const ext = extensionOf(displayName);
  if (IMAGE.has(ext)) return { category: 'Image', ext };
  if (ext === 'pdf') return { category: 'PDF', ext };
  if (AUDIO.has(ext)) return { category: 'Audio', ext };
  if (VIDEO.has(ext)) return { category: 'Video', ext };
  if (TEXT.has(ext) || ACTIVE.has(ext)) return { category: 'Text', ext };
  return { category: 'Download_Only', ext };        // no/unknown extension (10.3)
}
```

### Filename handling (`sanitize.js`)

```js
// 2.3: strip directory components and control characters.
// 2.4: truncate to 255 chars keeping the extension.
// 2.5: empty result → "unnamed-file".
function sanitizeFilename(raw) {
  let name = String(raw).split(/[\\/]/).pop();        // drop path components
  name = name.replace(/[\x00-\x1f\x7f]/g, '');        // drop control chars
  name = name.trim();
  if (name === '' || /^\.+$/.test(name)) return 'unnamed-file';
  if (name.length > 255) name = truncateKeepingExtension(name, 255);
  return name;
}
```

`truncateKeepingExtension` keeps the final `.ext` (if any) and trims the base so the total is ≤ 255; a pathological extension longer than 255 is itself truncated so the result never exceeds 255.

### Item construction (`items.js`)

```js
// 1.2: Display_Name of a Text_Item.
function textDisplayName(text) {
  const firstNonBlank = text.split(/\r\n|\r|\n/).find(line => /\S/.test(line)) ?? '';
  return firstNonBlank.length > 60 ? firstNonBlank.slice(0, 60) + '…' : firstNonBlank;
}
```

### ItemStore (`store.js`) — reservation, accounting, expiry

The store is the single authority for memory accounting. Because Node runs JavaScript on one thread, any method that does not `await` in the middle executes atomically with respect to other requests. The reservation step and the commit/release step are each fully synchronous, so the invariant below never observes a torn state.

**Invariant (maintained at every synchronous checkpoint):**
`storedTotal + reserved ≤ totalLimit`, and `storedTotal === sum(item.size for active items in map)`.

```js
class ItemStore {
  constructor({ perItemLimit, totalLimit, now = Date.now }) {
    this.items = new Map();
    this.storedTotal = 0;
    this.reserved = 0;
    this.perItemLimit = perItemLimit;
    this.totalLimit = totalLimit;
    this.now = now;                 // injectable clock for tests (3.3, 9.1)
  }

  // Step 1 (synchronous): reserve an upper bound before buffering any bytes. (8.4)
  // upperBound = min(declaredUpperBound, perItemLimit). Returns a token or null (507).
  reserve(upperBound) {
    const amount = Math.min(upperBound, this.perItemLimit);
    if (this.storedTotal + this.reserved + amount > this.totalLimit) return null; // 8.3
    this.reserved += amount;
    return { amount, released: false };
  }

  // Step 2 (synchronous): commit actual bytes, converting reservation → stored. (8.4)
  commit(token, item) {
    this.reserved -= token.amount;
    token.released = true;
    this.items.set(item.id, item);
    this.storedTotal += item.size;  // size ≤ token.amount, so invariant holds
  }

  // Step 2 alt (synchronous): release reservation on any failure (413/400/stream error). (8.1, 8.5)
  release(token) {
    if (!token.released) { this.reserved -= token.amount; token.released = true; }
  }

  // Active lookup: treats expired-but-not-swept items as absent. (9.1)
  getActive(id) {
    const item = this.items.get(id);
    if (!item) return null;
    if (item.expiresAt <= this.now()) return null;
    return item;
  }

  listActive() {                    // 5.1-5.3
    const t = this.now();
    return [...this.items.values()]
      .filter(i => i.expiresAt > t)
      .sort((a, b) => b.createdAt - a.createdAt); // newest first
  }

  // Sweep removes expired items and reduces storedTotal by their size. (9.2, 9.3)
  sweep() {
    const t = this.now();
    for (const [id, item] of this.items) {
      if (item.expiresAt <= t) { this.items.delete(id); this.storedTotal -= item.size; }
    }
  }
}
```

**Reservation rationale (8.4).** `reserve` uses `min(declaredUpperBound, perItemLimit)` as the amount. The declared upper bound is the request `Content-Length` (the whole multipart body, which is always ≥ the bytes of the file or text it carries); when it is absent (chunked), the bound is `perItemLimit`. A `Content-Length` larger than `perItemLimit + MULTIPART_OVERHEAD` is rejected with 413 before any reservation is made, so a reservation is only ever requested for a body that can plausibly fit within one Per_Item_Limit. Pasted text arrives in the same multipart body, so it is covered by the same reservation, made before parsing; `commit` then records the exact UTF-8 size. Because the committed size is ≤ the reserved amount (step 7 of the upload handler re-checks this), converting reservation to stored bytes in `commit` can never push `storedTotal` above `totalLimit`. Reserving a possibly-larger upper bound is conservative: it may reject with 507 an upload that would have fit, but it can never let the committed total exceed the limit, which is what 8.4 demands.

### Upload handler (`routes/items.js` → `POST /api/items`)

Streaming pipeline using busboy. One request yields at most one Item.

```
MULTIPART_OVERHEAD = 64 * 1024   // fixed framing allowance over the per-item limit

0. Reject a non-multipart request with 400.
1. Read the Content-Length header.
   - If present and Content-Length > perItemLimit + MULTIPART_OVERHEAD → 413 with the
     limit in MB, BEFORE reading the body, then drain it (see "Draining" below). This
     bounds the bytes one request can buffer while parsing to about one Per_Item_Limit
     plus framing, instead of the ~3× (text field + retained copy + file) a naive
     handler could reach. (8.1, 8.4)
   - declaredUpperBound = Content-Length when present, else perItemLimit (chunked).
2. token = store.reserve(declaredUpperBound).
     token === null → 507, then drain the body. (8.3)
3. Parse multipart with busboy:
     limits: { files: 1, fileSize: perItemLimit, fieldSize: perItemLimit + 1, fields: 2 },
     defParamCharset: 'utf8'
   - files: 1 and fields: 2 cap the body to one file plus the two expected fields
     ("text" and "expiry"); any further fields are dropped by busboy. Together with the
     Content-Length check in step 1 this keeps parse-time memory near 1× the limit. (8.4)
   - fieldSize is raised from busboy's 1 MB default so long pasted text is not
     silently truncated; a field that is still truncated is treated as 413. (8.2)
   - defParamCharset 'utf8' decodes non-ASCII file names correctly. (2.3, 7.3)
   - Collect field "text" and "expiry".
   - On "file": stream chunks into an array, summing bytes.
       * A file part with an empty file name and zero bytes (what a browser sends
         when no file is chosen) counts as "no file".
       * busboy 'limit' (fileSize exceeded) → release(token), 413, drain. (8.1)
   - 'filesLimit' (second file) → release(token), 400 "only one file", drain. (2.8)
4. On parse finish, validate the combination:
   - file present AND text has non-whitespace → release, 400 "only one item". (2.7)
   - no file AND (no text or whitespace-only text) → release, 400 "nothing to share". (1.3)
   - expiry: absent or empty → "1 hour" (3.4); any other value that is not one of the
     four labels → release, 400 list. (3.5)
5. Determine size:
   - file: actual streamed byte count (already ≤ perItemLimit).
   - text: Buffer.byteLength(text,'utf8'); if > perItemLimit → release, 413. (8.2)
6. Build the Item (id, displayName, category, mediaType, content Buffer, createdAt, expiresAt).
7. If size > token.amount (possible only when a field declares a non-UTF-8 charset
   that expands on re-encoding), release(token) and reserve(size) in the same
   synchronous step; null → 507. (8.4)
8. store.commit(token, item). Respond 201 with the metadata. (1.4, 2.6)
```

Every rejection path calls `store.release(token)` when a token exists, drains the request body (see below), and sets nothing in the map, so the Items set and `Stored_Total` are byte-for-byte unchanged (8.5). The 413 and 507 paths stop buffering and discard any buffered chunks before draining (8.1).

**Draining a rejected upload (4.5).** When the server rejects an upload while the browser may still be sending the body, abruptly closing the socket makes the browser surface a generic network error instead of the JSON error message (4.5). Every rejection therefore runs through one helper that, in order:

1. detaches the parser and stops buffering — `req.unpipe()` and drop the retained field and file chunks, so no request memory is kept;
2. drains the remaining body with `req.resume()`, discarding the bytes, so the client can finish sending and then read the response;
3. sends the JSON error (`{ error }`) with the chosen status.

Draining is capped: the helper counts discarded bytes and, once they exceed `perItemLimit + MULTIPART_OVERHEAD` past the rejection point, calls `req.destroy()` to abandon a pathologically large body rather than read it forever. For the early Content-Length rejection, the rejection point is the limit boundary (`perItemLimit + MULTIPART_OVERHEAD` bytes into the body), not byte 0, so a body of up to `2 × (perItemLimit + MULTIPART_OVERHEAD)` (about 50 MB at the defaults) is drained in full and its sender reads the JSON error, while a larger body has its socket closed. This gives both 413 paths the same total-size rule; counting from byte 0 would reset every early-413 body that the client sends in full, because such a body is always larger than the cap. This replaces the earlier `Connection: close`-then-stop-reading approach, which is what produced the network error.

### List / metadata routes

`GET /api/items` → `200` JSON. Each entry carries exactly what the frontend renders, with time expressed as server-relative `remainingMs` so the client never depends on its own clock (5.11):

```json
{
  "items": [
    {
      "id": "…32 hex…",
      "displayName": "notes.txt",
      "kind": "file",
      "typeLabel": "TXT",
      "size": 1234,
      "sizeHuman": "1.2 KB",
      "category": "Text",
      "canView": true,
      "expiresAt": "2025-01-01T13:00:00.000Z",
      "remainingMs": 3540000
    }
  ],
  "limits": { "perItemLimit": 26214400, "maxItemMb": 25 }
}
```

`typeLabel` is `"Text"` for a Text_Item, the upper-case extension for a File_Item with an extension, else `"File"` (5.4). `canView` is `category !== 'Download_Only'` (5.5, 5.6). `expiresAt` is the server Expiry_Time as an ISO string (1.4, 2.6); the frontend never uses it for countdowns. `remainingMs = expiresAt - now` at response time. `limits` echoes the Per_Item_Limit so the Homepage can show it next to the file selector (4.2) and check file sizes before upload (4.6).

`POST /api/items` responds `201` with one entry of the same shape. `GET /api/items/:id` → `200` with one entry of the same shape for the Viewer, or `404` when the id is not an Active_Item or does not match `/^[0-9a-f]{32}$/` (9.1). The Viewer JS uses `category` to decide how to render.

### Content & download routes (`routes/content.js`)

Shared header helpers (`http/headers.js`):

```js
const NOSNIFF = ['X-Content-Type-Options', 'nosniff'];               // 10.6

// Default inline CSP for Text/Image/Audio/Video: sandbox with no allow-scripts blocks scripts. (10.7)
const CSP_INLINE_DEFAULT = "default-src 'none'; sandbox";
// PDF inline CSP: NO sandbox (so Chrome's PDF viewer renders — 6.3) but still no scripts. (10.7)
const CSP_INLINE_PDF = "default-src 'none'; img-src 'self'; object-src 'self'; " +
                       "style-src 'unsafe-inline'; script-src 'none'";
// Downloads are attachments, never rendered; lock them down too.
const CSP_DOWNLOAD = "default-src 'none'; sandbox";
// Homepage and Viewer shells: only same-origin scripts, styles, frames, and fetches.
const CSP_PAGE = "default-src 'self'";

// 7.3: RFC 5987 Content-Disposition with an ASCII fallback plus UTF-8 filename*.
function contentDisposition(type, filename) {
  const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const enc = encodeURIComponent(filename).replace(/['()]/g, escape).replace(/\*/g, '%2A');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${enc}`;
}
```

`GET /api/items/:id/content` — Inline_Content_Response:

```
item = store.getActive(id);  if (!item) → 404 error "expired or does not exist". (9.1, 9.5)
if (item.category === 'Download_Only') → delegate to the download handler. (10.8)
Set headers:
  Content-Type:
      Text                      → "text/plain; charset=utf-8"           (10.4)
      Image/PDF/Audio/Video     → item.mediaType                        (10.5)
  X-Content-Type-Options: nosniff                                       (10.6)
  Content-Security-Policy: item.category === 'PDF' ? CSP_INLINE_PDF
                                                    : CSP_INLINE_DEFAULT (10.7)
  Accept-Ranges: bytes
If a valid Range header is present:                                     (6.9)
  → 206, Content-Range: bytes start-end/size, Content-Length: end-start+1,
     body = content.slice(start, end+1)
  (unsatisfiable range → 416 with Content-Range: bytes */size)
Else:
  → 200, Content-Length: size, body = content
```

`GET /api/items/:id/download` — Download_Response:

```
item = store.getActive(id);  if (!item) → 404 error. (9.5)
Content-Disposition:
   File_Item → attachment; filename*=…Display_Name…                     (7.3)
   Text_Item → attachment; filename="pasted-text-<first8(id)>.txt"      (7.4)
Content-Type:
   Text_Item → "text/plain; charset=utf-8"                              (7.5)
   File_Item → item.mediaType or "application/octet-stream"
Content-Length: size                                                     (7.6)
X-Content-Type-Options: nosniff                                          (10.6)
Content-Security-Policy: CSP_DOWNLOAD
body = content (byte-for-byte as uploaded)                               (7.2)
```

### Page routes (`routes/pages.js`)

- `GET /` → static `public/index.html` (Homepage shell). The HTML contains the Storage_Notice above the Upload_Form (11.1), the Upload_Form controls (4.1), the Per_Item_Limit label (4.2, filled from the `limits` field of `GET /api/items`), and an empty `#item-list` container.
- `GET /item/:id` → if `store.getActive(id)` exists, serve `public/item.html` (Viewer shell) with `200`; otherwise serve the 404 page "This item has expired or does not exist." with a link to `/` and status `404` (9.4). Serving the shell only for active items keeps the "viewer request for a non-active id → 404" contract on the server, independent of what the client later fetches.

### Frontend

**Homepage (`public/index.html` + `public/app.js`).** The page is a static shell; `app.js`:
- Renders the Item_List from `GET /api/items`, building each row with `document.createElement` and `textContent` so a Display_Name containing HTML shows as characters (10.9). Each row shows Display_Name, type, `sizeHuman`, Time_Remaining, a View link to `/item/:id` (or "Preview not available" for Download_Only — 5.5, 5.6), and a Download link (5.7). Empty list → "No items shared yet." (5.8).
- Drives the Upload_Form (4.1): a textarea, a single-file input with the Per_Item_Limit shown in MB (4.2), an expiry `<select>` with the four options in order and "1 hour" preselected (3.1, 3.2), and a submit button.
- Before sending, if the chosen file's `.size` exceeds the Per_Item_Limit, shows an error with the limit in MB and cancels without sending bytes (4.6).
- During submit, disables the button and shows an in-progress indicator (4.3). On success, clears the textarea and file input, shows a confirmation naming the new Display_Name, and reloads the list (4.4). On error, shows the server's error message and keeps the entered text and selected expiry (4.5).
- Countdowns: each row stores `expiresAtClient = performance.now()-based deadline` derived from the server's `remainingMs`, updates once per second (5.10), formats as `Hh Mm` when ≥ 1 minute remains and as `Ns` under a minute (5.9), removes the row when the displayed value reaches zero, which is when less than 1 second remains (5.12), and reloads the whole list every 30 seconds so Items from other devices appear (5.13).

**Viewer (`public/item.html` + `public/viewer.js`).** Fetches `GET /api/items/:id` for metadata, then renders by `category` (6.1): `<img>` scaled to window width (6.2); PDF via `<iframe src="…/content">` using the browser viewer (6.3); Text fetched and inserted with `textContent` into a `<pre>` monospace block (6.4, 10.10); `<audio controls>` (6.5); `<video controls>` with fullscreen (6.6); Download_Only → "Preview is not available for this file type." plus Download (6.7). `onerror` on img/audio/video shows "This browser cannot preview this file." plus Download (6.8). A Download action is always present (6.1). The countdown uses the server `remainingMs` (6.10); at displayed zero (less than 1 second left) it replaces content and the Download action with "This item has expired." (6.11). Media elements request `…/content`, which supports Range for seeking (6.9).

The Homepage and Viewer shells are served with `Content-Security-Policy: default-src 'self'` so only same-origin `app.js`/`viewer.js`/`styles.css` load and no inline or third-party scripts run.

## Data Models

The single stored entity is the `Item`. The store also holds two integer counters, `storedTotal` and `reserved`, plus the `Map<string, Item>` of Items keyed by Item_Identifier.

```js
/**
 * @typedef {Object} Item
 * @property {string}  id            128-bit hex identifier (10.11)
 * @property {'text'|'file'} kind
 * @property {string}  displayName   sanitized file name (2.3-2.5) or text-derived name (1.2)
 * @property {string}  ext           lower-case extension ('' if none)
 * @property {'Image'|'PDF'|'Text'|'Audio'|'Video'|'Download_Only'} category
 * @property {string}  mediaType     media type for inline serving (text/plain for Text)
 * @property {Buffer}  content       exact bytes (file) or UTF-8 of text (1.1, 2.1)
 * @property {number}  size          content.length === Item_Size
 * @property {number}  createdAt     Date.now() at creation
 * @property {number}  expiresAt     createdAt + durationMs (3.3)
 */
```

| Counter | Meaning | Maintained by |
| --- | --- | --- |
| `storedTotal` | Sum of `size` over all Items currently in the map = Stored_Total | `commit` adds `size`; `sweep`/`remove` subtract `size` |
| `reserved` | Bytes reserved by in-flight uploads not yet committed | `reserve` adds; `commit`/`release` subtract |

Expiry durations (3.1): the allowed labels map to milliseconds, and the UI preselects "1 hour" (3.2, 3.4).

```js
const DURATIONS = {                 // label → milliseconds, order preserved for the UI
  '10 minutes': 10 * 60_000,
  '1 hour':     60 * 60_000,
  '6 hours':    6 * 60 * 60_000,
  '24 hours':   24 * 60 * 60_000,
};
const DEFAULT_DURATION_LABEL = '1 hour'; // 3.2, 3.4
```

## Error Handling

| Condition | Status | Body / behavior | Requirement |
| --- | --- | --- | --- |
| Empty/whitespace text, no file | 400 | "There is nothing to share." | 1.3 |
| Non-whitespace text **and** a file | 400 | "Only one item can be shared per submission." | 2.7 |
| More than one file | 400 | "Only one file can be shared per submission." | 2.8 |
| Expiry not one of the four labels | 400 | message listing the allowed values | 3.5 |
| Request `Content-Length` exceeds Per_Item_Limit + 64 KB | 413 | message with limit in MB; rejected before buffering, body drained | 8.1, 8.4 |
| File content exceeds Per_Item_Limit | 413 | message with limit in MB; buffering stopped, chunks discarded, body drained | 8.1 |
| Text UTF-8 length exceeds Per_Item_Limit | 413 | message with limit in MB; body drained | 8.2 |
| Would exceed Total_Memory_Limit | 507 | "Storage is full; space frees up as items expire."; body drained | 8.3 |
| Content/download for non-active id | 404 | "This item has expired or does not exist." | 9.1, 9.5 |
| Viewer page for non-active id | 404 | HTML page + link to Homepage | 9.4 |
| Inline request for Download_Only | — | served as Download_Response instead | 10.8 |
| `POST /api/items` body is not multipart | 400 | error message | robustness |
| Unsatisfiable Range | 416 | `Content-Range: bytes */size` | 6.9 (robustness) |
| Invalid `MAX_ITEM_MB`/`TOTAL_STORAGE_MB` | — | `console.warn` naming the var; use default | 8.8 |

On any rejection the store state is left unchanged and the reservation (if any) released (8.5); the request body is then drained (with the cap described in the upload pipeline) before the error is sent, so the browser receives the JSON message instead of a connection reset (4.5). Unexpected errors return `500` with a generic message and never leak Item content.

**Rejection atomicity.** Because `reserve` and `commit`/`release` are synchronous and the Item is added to the map only in `commit` (reached only after all validation passes), any error between reserve and commit releases the reservation and leaves `items` and `storedTotal` exactly as before the request (8.5). Draining the body runs after this synchronous release, so the accounting is already settled and the discarded bytes never touch the store.

## Testing Strategy

Two complementary layers:

- **Unit / example tests** for specific branches and UI rendering: response shapes (1.4, 2.6), defaults (3.2, 3.4), empty-name → "unnamed-file" (2.5), two-file rejection (2.8), 404 viewer page (9.4), initial empty store (9.6), per-category Viewer rendering and fallback messages (6.2–6.8), XSS escaping on Homepage and Viewer (10.9, 10.10), the Storage_Notice placement (11.1), and the PORT binding (11.2).
- **Property tests** (≥ 100 iterations each, using `fast-check`) for the universal properties below. Each test is tagged `Feature: temporary-file-share, Property {n}: {text}`. Tests inject a controllable clock into `ItemStore` so expiry (3.3, 9.1) and sweeping (9.2) are deterministic, and exercise the store/reservation logic in-process (no network) for the concurrency property (8.4).

Parsers/serializers get round-trip coverage: the upload→download byte round trip (Property 4) and the filename `Content-Disposition` encode→decode round trip (Property 16).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Text content is preserved exactly

*For any* string `t` that contains at least one non-whitespace character and whose UTF-8 length is within the Per_Item_Limit, creating a Text_Item from `t` yields stored content equal to `Buffer.from(t, 'utf8')`, preserving every character, whitespace character, and line break.

**Validates: Requirements 1.1**

### Property 2: Text Display_Name derivation

*For any* string `t`, the Text_Item Display_Name equals the first line of `t` that contains a non-whitespace character, truncated to 60 characters with a trailing "…" exactly when that line is longer than 60 characters.

**Validates: Requirements 1.2**

### Property 3: Filename sanitization and truncation

*For any* uploaded file name, the resulting Display_Name contains no directory-separator or control characters, is at most 255 characters long with the original extension preserved when the name is truncated, and equals "unnamed-file" whenever sanitization would otherwise yield an empty name.

**Validates: Requirements 2.3, 2.4, 2.5**

### Property 4: File upload/download round trip

*For any* byte sequence within the Per_Item_Limit uploaded as a File_Item, the Download_Response body is byte-for-byte identical to the uploaded content and its `Content-Length` header equals the Item_Size.

**Validates: Requirements 2.1, 7.1, 7.2, 7.6**

### Property 5: Single-item submissions are enforced

*For any* submission that contains both non-whitespace text and a file, or that contains more than one file, or that contains neither a file nor any non-whitespace text, the File_Share_App responds with HTTP 400 and adds no Item.

**Validates: Requirements 1.3, 2.7, 2.8**

### Property 6: Expiry_Time equals creation time plus duration

*For any* allowed Expiry_Duration, an Item created at server time `c` has `Expiry_Time == c + duration`, and a submission with no Expiry_Duration uses 1 hour.

**Validates: Requirements 3.3, 3.4**

### Property 7: Invalid expiry is rejected

*For any* Expiry_Duration value that is not one of the four allowed labels, the File_Share_App responds with HTTP 400 and adds no Item.

**Validates: Requirements 3.5**

### Property 8: Per-item limit rejection (413)

*For any* file whose content exceeds the Per_Item_Limit, and *for any* pasted text whose UTF-8 length exceeds the Per_Item_Limit, the File_Share_App responds with HTTP 413 and the Item_Store is unchanged.

**Validates: Requirements 8.1, 8.2**

### Property 9: Total-limit rejection (507)

*For any* Item_Store state and new Item whose size would make the Stored_Total exceed the Total_Memory_Limit, the File_Share_App responds with HTTP 507 and the Item_Store is unchanged.

**Validates: Requirements 8.3**

### Property 10: Total memory invariant under concurrency

*For any* interleaving of concurrent reserve/commit/release operations with arbitrary declared and actual sizes, the committed Stored_Total never exceeds the Total_Memory_Limit at any observation point, and always equals the sum of the sizes of the Items currently held.

**Validates: Requirements 8.4**

### Property 11: Rejections leave the store unchanged

*For any* submission the File_Share_App rejects (status 400, 413, or 507), the set of Items and the Stored_Total are identical to their values immediately before the submission.

**Validates: Requirements 8.5**

### Property 12: Removal reduces Stored_Total exactly

*For any* set of stored Items, removing any subset of them reduces the Stored_Total by exactly the sum of the removed Items' sizes, leaving the Stored_Total equal to the sum of the remaining Items' sizes.

**Validates: Requirements 9.3**

### Property 13: Expired Items are unavailable

*For any* Item whose Expiry_Time has passed, requests to view, fetch inline content, or download that Item respond with HTTP 404, including before the sweeper has removed it, and the Item does not appear in the Item_List.

**Validates: Requirements 9.1, 9.5, 5.2**

### Property 14: Item_List contains exactly the active Items, newest first

*For any* set of Items with mixed Expiry_Times, the Item_List contains exactly the Active_Items and orders them by creation time, newest first.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 15: Human-readable size formatting

*For any* non-negative byte count, the formatted size uses whole bytes (B) below 1 KB and KB or MB with one decimal place above that, according to the magnitude, and parsing it back yields a value within one rounding unit of the input.

**Validates: Requirements 5.4**

### Property 16: Download filename encoding round trip

*For any* File_Item Display_Name, the `Content-Disposition` header's `filename*` value decodes (RFC 5987) to exactly the Display_Name, including non-ASCII characters.

**Validates: Requirements 7.3**

### Property 17: Content_Category is derived from the extension only

*For any* file name and *for any* browser-declared content type, the assigned Content_Category depends only on the lower-cased file name extension — Image/PDF/Audio/Video/Text for extensions in their respective lists (active-content extensions mapped to Text), Download_Only for no or unknown extension — and is independent of the declared content type.

**Validates: Requirements 10.1, 10.2, 10.3**

### Property 18: Inline Content-Type matches the category

*For any* Item served inline, the `Content-Type` is `text/plain; charset=utf-8` when the category is Text (including active-content extensions), and the standard media type for the extension when the category is Image, PDF, Audio, or Video.

**Validates: Requirements 10.4, 10.5**

### Property 19: Security headers on every content response

*For any* Item, both its Inline_Content_Response and its Download_Response carry `X-Content-Type-Options: nosniff`, and every Inline_Content_Response carries a `Content-Security-Policy` that forbids script execution in the app origin — the PDF policy omits `sandbox` so the built-in viewer renders but still sets `script-src 'none'`, and all other inline policies use `sandbox` without `allow-scripts`.

**Validates: Requirements 10.6, 10.7**

### Property 20: Download_Only is never served inline

*For any* Item whose Content_Category is Download_Only, a request for its inline content returns a Download_Response (carrying `Content-Disposition: attachment`) rather than inline-rendered content.

**Validates: Requirements 10.8**

### Property 21: Range requests return the requested bytes

*For any* inline Item and *for any* valid byte range within its content, the File_Share_App responds with HTTP 206, a `Content-Range` describing that range, and a body equal to the corresponding slice of the content.

**Validates: Requirements 6.9**

### Property 22: Identifiers are high-entropy and unique

*For any* number of Items created, each Item_Identifier encodes at least 128 bits of cryptographically secure randomness and all generated identifiers are distinct.

**Validates: Requirements 10.11**

### Property 23: Limit configuration parsing

*For any* value of `MAX_ITEM_MB` or `TOTAL_STORAGE_MB`, the corresponding limit equals that value in megabytes when the value is a positive finite number. When the variable is unset, the limit equals the default and no warning is logged. When the variable is set to any other value, including the empty string, zero, negative, and non-numeric values, the limit equals the default and a warning naming the variable is logged.

**Validates: Requirements 8.6, 8.7, 8.8**

### Property 24: Oversize request bodies are rejected before buffering

*For any* `POST /api/items` whose `Content-Length` header exceeds `Per_Item_Limit + MULTIPART_OVERHEAD` (64 KB), the File_Share_App responds with HTTP 413 without reserving memory, and the Item_Store is unchanged — the set of Items, the Stored_Total, and the reserved byte count are identical to their values before the request.

**Validates: Requirements 8.1, 8.4**
