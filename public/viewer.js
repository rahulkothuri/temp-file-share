// Viewer page logic. Loads one Item's metadata from /api/items/:id, renders the
// content according to its Content_Category, and runs the Time_Remaining
// countdown from the server-reported remainingMs.
// Every Display_Name and all Text content are set with textContent, never parsed
// as markup. Requirements: 6.1-6.8, 6.10, 6.11, 10.10
(function () {
  'use strict';

  const Format = window.FileShareFormat;
  const TICK_MS = 1000;

  const MESSAGES = {
    loading: 'Loading…',
    unavailableTitle: 'Item not available',
    notFound: 'This item has expired or does not exist.',
    loadFailed: 'This item could not be loaded. Please try again.',
    textFailed: 'The text could not be loaded. Use Download to save it instead.',
    noPreview: 'Preview is not available for this file type.',
    cannotPreview: 'This browser cannot preview this file.',
    expired: 'This item has expired.',
    deleted: 'This item was deleted.',
    deleteFailed: 'Could not delete the item. Please try again.',
  };

  const els = {
    name: document.getElementById('item-name'),
    meta: document.getElementById('item-meta'),
    size: document.getElementById('item-size'),
    remaining: document.getElementById('item-remaining'),
    body: document.getElementById('viewer-body'),
    actions: document.getElementById('item-actions'),
    download: document.getElementById('download-link'),
    del: document.getElementById('delete-button'),
    content: document.getElementById('item-content'),
  };

  const state = { expired: false, deadline: 0, timer: null };

  // "/item/<id>" → "<id>"; anything else → null.
  function readItemId(pathname) {
    const match = /^\/item\/([^/]+)\/?$/.exec(pathname);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch (err) {
      return null;
    }
  }

  function apiUrl(id, suffix) {
    return '/api/items/' + encodeURIComponent(id) + (suffix || '');
  }

  function statusMessage(text) {
    const p = document.createElement('p');
    p.className = 'status-message';
    p.textContent = text;
    return p;
  }

  function showContent(node) {
    els.content.replaceChildren(node);
  }

  function showMessage(text) {
    showContent(statusMessage(text));
  }

  // Metadata could not be loaded (404, server error, or network failure).
  function showUnavailable(message) {
    els.name.textContent = MESSAGES.unavailableTitle;
    document.title = MESSAGES.unavailableTitle + ' · Temporary File Share';
    els.meta.hidden = true;
    els.actions.hidden = true;
    showMessage(message);
  }

  // 6.11: at displayed zero, one message replaces both the content and the Download action.
  function expire() {
    if (state.expired) return;
    state.expired = true;
    if (state.timer !== null) {
      clearInterval(state.timer);
      state.timer = null;
    }
    els.remaining.textContent = Format.formatTimeRemaining(0);
    els.body.replaceChildren(statusMessage(MESSAGES.expired));
  }

  // Manual delete from the Viewer: confirm, delete, then replace the page body.
  function setupDelete(id) {
    els.del.addEventListener('click', async function () {
      if (!window.confirm('Delete this item for everyone? This cannot be undone.')) return;
      els.del.disabled = true;
      try {
        const res = await fetch(apiUrl(id), { method: 'DELETE' });
        if (!res.ok && res.status !== 404) throw new Error('HTTP ' + res.status);
      } catch (err) {
        els.del.disabled = false;
        window.alert(MESSAGES.deleteFailed);
        return;
      }
      state.expired = true;
      if (state.timer !== null) {
        clearInterval(state.timer);
        state.timer = null;
      }
      els.meta.hidden = true;
      els.body.replaceChildren(statusMessage(MESSAGES.deleted));
    });
  }

  function tick() {
    const left = state.deadline - performance.now();
    if (Format.isDisplayedZero(left)) {
      expire();
      return;
    }
    els.remaining.textContent = Format.formatTimeRemaining(left);
  }

  // 6.10: the deadline comes from the server's remainingMs measured against the
  // monotonic performance.now() clock, so the device clock setting is irrelevant.
  function startCountdown(remainingMs) {
    state.deadline = performance.now() + Math.max(0, Number(remainingMs) || 0);
    tick();
    if (!state.expired) state.timer = setInterval(tick, TICK_MS);
  }

  // 6.8: img/audio/video that the browser cannot load fall back to a message;
  // the Download action above the content stays available.
  function withPreviewFallback(el) {
    el.addEventListener('error', function () {
      if (state.expired || !els.content.contains(el)) return;
      showMessage(MESSAGES.cannotPreview);
    });
    return el;
  }

  // 6.4, 10.10: Text content is fetched and inserted as textContent of a <pre>.
  async function renderText(src) {
    showMessage(MESSAGES.loading);
    let text;
    try {
      const res = await fetch(src, { cache: 'no-store' });
      if (res.status === 404) {
        // The metadata request just succeeded, so a 404 here means the Item expired.
        expire();
        return;
      }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      text = await res.text();
    } catch (err) {
      if (!state.expired) showMessage(MESSAGES.textFailed);
      return;
    }
    if (state.expired) return;
    const pre = document.createElement('pre');
    pre.className = 'text-block';
    pre.textContent = text;
    showContent(pre);
  }

  function renderContent(item, id) {
    const src = apiUrl(id, '/content');
    switch (item.category) {
      case 'Image': { // 6.2: scaled to the window width by .preview-image (max-width: 100%)
        const img = withPreviewFallback(document.createElement('img'));
        img.className = 'preview-image';
        img.alt = item.displayName;
        img.src = src;
        showContent(img);
        return;
      }
      case 'PDF': { // 6.3: the browser's built-in PDF viewer renders the inline response
        const frame = document.createElement('iframe');
        frame.className = 'preview-frame';
        frame.title = 'PDF preview of ' + item.displayName;
        frame.src = src;
        showContent(frame);
        return;
      }
      case 'Text':
        renderText(src);
        return;
      case 'Audio': // 6.5
      case 'Video': { // 6.6: native video controls include full-screen
        const media = withPreviewFallback(
          document.createElement(item.category === 'Audio' ? 'audio' : 'video'),
        );
        media.className = 'preview-media';
        media.controls = true;
        media.preload = 'metadata';
        media.src = src;
        showContent(media);
        return;
      }
      default: // 6.7: Download_Only (and any unknown category)
        showMessage(MESSAGES.noPreview);
    }
  }

  function renderItem(item, id) {
    const name = String(item.displayName);
    els.name.textContent = name;
    document.title = name + ' · Temporary File Share';
    els.size.textContent = item.sizeHuman || Format.formatSize(item.size);
    els.download.href = apiUrl(id, '/download');
    setupDelete(id);
    els.meta.hidden = false;
    els.actions.hidden = false;
    startCountdown(item.remainingMs);
    if (!state.expired) renderContent(item, id);
  }

  async function start() {
    const id = readItemId(location.pathname);
    if (!id) {
      showUnavailable(MESSAGES.notFound);
      return;
    }

    let res;
    try {
      res = await fetch(apiUrl(id), { cache: 'no-store' });
    } catch (err) {
      showUnavailable(MESSAGES.loadFailed);
      return;
    }
    if (res.status === 404) {
      showUnavailable(MESSAGES.notFound);
      return;
    }

    let body = null;
    try {
      body = await res.json();
    } catch (err) {
      body = null;
    }
    if (!res.ok || !body || typeof body !== 'object') {
      showUnavailable(body && typeof body.error === 'string' ? body.error : MESSAGES.loadFailed);
      return;
    }
    renderItem(body, id);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
