// Homepage logic: Item_List rendering and countdowns, and the Upload_Form.
// Plain script, no modules, loaded after /js/format.js so it runs under
// CSP default-src 'self'. Item data is only ever written with textContent or
// as attribute values, never parsed as HTML. (10.9)
(function () {
  'use strict';

  const Format = window.FileShareFormat;

  const MB = 1024 * 1024;
  const TICK_MS = 1000; // 5.10: update Time_Remaining once per second
  const RELOAD_MS = 30 * 1000; // 5.13: reload the Item_List every 30 seconds
  const EMPTY_MESSAGE = 'No items shared yet.'; // 5.8
  const PREVIEW_UNAVAILABLE = 'Preview not available'; // 5.6

  // Looked up in start(), once the document has been parsed.
  let listEl = null;
  let limitLabelEl = null;

  // Shared state. The Upload_Form code in this file reads `state.limits`
  // (Per_Item_Limit from the server) and calls loadItems() after a success.
  const state = {
    limits: null, // { perItemLimit, maxItemMb } from GET /api/items
    rows: [], // [{ id, li, remainingEl, deadline }] in display order
    loadSeq: 0, // guards against an older response overwriting a newer one
  };

  // ---------- Per_Item_Limit ----------

  // The Per_Item_Limit in MB as shown to the Visitor, e.g. "25 MB". (4.2, 4.6)
  function limitMbText() {
    const limits = state.limits;
    if (!limits) return '';
    const mb = Number(limits.maxItemMb) > 0 ? Number(limits.maxItemMb) : limits.perItemLimit / MB;
    return String(Number(mb.toFixed(2))) + ' MB';
  }

  function renderLimitLabel() {
    if (!limitLabelEl || !state.limits) return;
    limitLabelEl.textContent = 'Maximum file size: ' + limitMbText();
  }

  // ---------- Item_List ----------

  function remainingText(ms) {
    return 'Expires in ' + Format.formatTimeRemaining(ms);
  }

  function makeEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = String(text);
    return el;
  }

  function makeLink(href, text) {
    const a = makeEl('a', 'action-link', text);
    a.href = href;
    return a;
  }

  // Asks for confirmation, deletes the Item on the server, then reloads the list
  // so the freed storage is reflected right away.
  function makeDeleteButton(item) {
    const button = makeEl('button', 'action-link action-link--danger', 'Delete');
    button.type = 'button';
    button.addEventListener('click', async function () {
      if (!window.confirm('Delete "' + item.displayName + '" for everyone? This cannot be undone.')) return;
      button.disabled = true;
      try {
        const res = await fetch('/api/items/' + encodeURIComponent(String(item.id)), { method: 'DELETE' });
        // 404 means it is already gone (expired or deleted elsewhere); refresh either way.
        if (!res.ok && res.status !== 404) throw new Error('HTTP ' + res.status);
      } catch (err) {
        button.disabled = false;
        window.alert('Could not delete the item. Please try again.');
        return;
      }
      loadItems();
    });
    return button;
  }

  function emptyMessageEl() {
    return makeEl('li', 'item-list__empty', EMPTY_MESSAGE);
  }

  // Builds one row and its countdown record. The deadline is measured on the
  // monotonic performance.now() clock from the server's remainingMs, so the
  // Visitor's wall-clock setting never affects the countdown. (5.11)
  function buildRow(item, now) {
    const id = encodeURIComponent(String(item.id));
    const deadline = now + Number(item.remainingMs);

    const li = makeEl('li', 'item-row');

    const main = makeEl('div', 'item-main');
    main.appendChild(makeEl('p', 'item-name', item.displayName));
    const meta = makeEl('div', 'item-meta');
    meta.appendChild(makeEl('span', 'item-type', item.typeLabel));
    meta.appendChild(makeEl('span', 'item-size', item.sizeHuman));
    const remainingEl = makeEl('span', 'item-remaining', remainingText(deadline - now));
    meta.appendChild(remainingEl);
    main.appendChild(meta);

    const actions = makeEl('div', 'item-actions');
    if (item.canView) {
      actions.appendChild(makeLink('/item/' + id, 'View')); // 5.5
    } else {
      actions.appendChild(makeEl('span', 'preview-unavailable', PREVIEW_UNAVAILABLE)); // 5.6
    }
    actions.appendChild(makeLink('/api/items/' + id + '/download', 'Download')); // 5.7
    actions.appendChild(makeDeleteButton(item));

    li.appendChild(main);
    li.appendChild(actions);
    return { id: item.id, li, remainingEl, deadline };
  }

  // Replaces the list with the given Items, already filtered and ordered
  // newest first by the server. (5.1, 5.2, 5.3)
  function renderItems(items) {
    const now = performance.now();
    const rows = [];
    for (const item of items) {
      const row = buildRow(item, now);
      // An Item already at displayed zero would only flash "0s"; skip it. (5.12)
      if (!Format.isDisplayedZero(row.deadline - now)) rows.push(row);
    }
    state.rows = rows;
    if (rows.length === 0) {
      listEl.replaceChildren(emptyMessageEl());
    } else {
      listEl.replaceChildren(...rows.map((row) => row.li));
    }
  }

  // Fetches the Item_List and the Per_Item_Limit and renders both. Resolves
  // once rendering is done. On failure the current rows stay in place and
  // keep counting down; the next periodic reload tries again.
  async function loadItems() {
    const seq = ++state.loadSeq;
    let data;
    try {
      const res = await fetch('/api/items', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      });
      if (!res.ok) return;
      data = await res.json();
    } catch (err) {
      return;
    }
    if (seq !== state.loadSeq) return; // a newer load has started
    if (!data || !Array.isArray(data.items)) return;
    if (data.limits) {
      state.limits = data.limits;
      renderLimitLabel();
    }
    renderItems(data.items);
  }

  // 5.10, 5.12: re-render every Time_Remaining and drop rows at displayed zero.
  function tick() {
    if (state.rows.length === 0) return;
    const now = performance.now();
    const kept = [];
    for (const row of state.rows) {
      const remaining = row.deadline - now;
      if (Format.isDisplayedZero(remaining)) {
        row.li.remove();
      } else {
        row.remainingEl.textContent = remainingText(remaining);
        kept.push(row);
      }
    }
    state.rows = kept;
    if (kept.length === 0) listEl.replaceChildren(emptyMessageEl()); // 5.8
  }

  // ---------- Upload_Form ----------

  const NETWORK_ERROR_MESSAGE = 'Could not reach the server. Check your connection and try again.';

  // Looked up in start(), once the document has been parsed.
  let formEl = null;
  let textInputEl = null;
  let fileInputEl = null;
  let expirySelectEl = null;
  let submitButtonEl = null;
  let progressEl = null;
  let formMessageEl = null;
  let submitting = false;

  // Writes one message into #form-message with textContent, so a Display_Name
  // or server message containing markup is shown as characters. (10.9)
  // The element is hidden by CSS while empty.
  function showFormMessage(text, tone) {
    formMessageEl.classList.remove('message--success', 'message--error');
    if (tone) formMessageEl.classList.add('message--' + tone);
    formMessageEl.textContent = text;
  }

  // 4.3: in-progress indicator and disabled submit control while sending.
  function setSubmitting(on) {
    submitting = on;
    submitButtonEl.disabled = on;
    progressEl.hidden = !on;
  }

  function selectedFile() {
    const files = fileInputEl.files;
    return files && files.length > 0 ? files[0] : null;
  }

  // The parsed JSON body, or null when the body is empty or not JSON
  // (for example an HTML error page from a proxy).
  async function readJsonBody(res) {
    try {
      return await res.json();
    } catch (err) {
      return null;
    }
  }

  function serverErrorMessage(res, data) {
    if (data && typeof data.error === 'string' && data.error.trim() !== '') return data.error;
    return 'The server could not accept this submission (HTTP ' + res.status + '). Please try again.';
  }

  // 4.4: clear the text area and file selector. The selected Expiry_Duration
  // is kept so the next submission uses the same choice.
  function resetInputs() {
    textInputEl.value = '';
    fileInputEl.value = '';
  }

  async function onSubmit(event) {
    event.preventDefault(); // the form's action/method are only a no-JS fallback
    if (submitting) return;
    showFormMessage('', null);

    const file = selectedFile();
    // 4.6: reject an oversize file before any bytes are sent. If the limits
    // have not loaded yet, skip this check and let the server answer 413.
    if (file && state.limits && file.size > Number(state.limits.perItemLimit)) {
      showFormMessage(
        'This file is larger than the ' + limitMbText() + ' limit. Choose a smaller file.',
        'error'
      );
      return;
    }

    const body = new FormData();
    body.append('text', textInputEl.value);
    body.append('expiry', expirySelectEl.value);
    if (file) body.append('file', file, file.name);

    setSubmitting(true);
    try {
      let res;
      try {
        res = await fetch('/api/items', {
          method: 'POST',
          body,
          headers: { Accept: 'application/json' },
        });
      } catch (err) {
        showFormMessage(NETWORK_ERROR_MESSAGE, 'error');
        return;
      }
      const data = await readJsonBody(res);

      if (!res.ok) {
        // 4.5: show the server's message; the text and expiry stay as entered.
        showFormMessage(serverErrorMessage(res, data), 'error');
        return;
      }

      // 4.4: success.
      resetInputs();
      const name = data && typeof data.displayName === 'string' ? data.displayName : '';
      showFormMessage(name ? 'Shared "' + name + '".' : 'Shared.', 'success');
      loadItems();
    } finally {
      setSubmitting(false); // re-enable the submit control in every case
    }
  }

  function initUploadForm() {
    formEl = document.getElementById('upload-form');
    textInputEl = document.getElementById('text-input');
    fileInputEl = document.getElementById('file-input');
    expirySelectEl = document.getElementById('expiry-select');
    submitButtonEl = document.getElementById('submit-button');
    progressEl = document.getElementById('upload-progress');
    formMessageEl = document.getElementById('form-message');
    if (!formEl) return;
    formEl.addEventListener('submit', onSubmit);
  }

  // ---------- Start ----------

  function start() {
    listEl = document.getElementById('item-list');
    limitLabelEl = document.getElementById('limit-label');
    initUploadForm();
    loadItems();
    setInterval(tick, TICK_MS);
    setInterval(loadItems, RELOAD_MS);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
