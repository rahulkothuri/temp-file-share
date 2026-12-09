// Size and Time_Remaining formatting shared by the server and the browser.
// Under Node this file is a CommonJS module; in the browser it is loaded as a
// plain script (served at /js/format.js) and exposes window.FileShareFormat.
// Requirements: 5.4, 5.9, 5.12, 6.11
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module && module.exports) {
    module.exports = api;
  } else {
    root.FileShareFormat = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const KIB = 1024;
  const MIB = 1024 * 1024;
  const ONE_SECOND_MS = 1000;
  const ONE_MINUTE_MS = 60 * ONE_SECOND_MS;
  const ONE_HOUR_MS = 60 * ONE_MINUTE_MS;

  // 5.4: whole bytes below 1 KB, otherwise KB or MB with one decimal place.
  function formatSize(bytes) {
    const n = Math.max(0, Number(bytes) || 0);
    if (n < KIB) return Math.floor(n) + ' B';
    if (n < MIB) return (n / KIB).toFixed(1) + ' KB';
    return (n / MIB).toFixed(1) + ' MB';
  }

  // 5.9: "Hh Mm" when 1 minute or more remains, "Ns" below 1 minute.
  // Negative or non-numeric input is shown as "0s".
  function formatTimeRemaining(ms) {
    const n = Math.max(0, Number(ms) || 0);
    if (n >= ONE_MINUTE_MS) {
      const hours = Math.floor(n / ONE_HOUR_MS);
      const minutes = Math.floor((n % ONE_HOUR_MS) / ONE_MINUTE_MS);
      return hours + 'h ' + minutes + 'm';
    }
    return Math.floor(n / ONE_SECOND_MS) + 's';
  }

  // 5.12, 6.11: the displayed value is zero ("0s") once less than 1 second
  // remains. Used by the Homepage and the Viewer as the shared expiry trigger.
  // A non-numeric value also counts as zero so a bad deadline never lingers.
  function isDisplayedZero(ms) {
    return !(Number(ms) >= ONE_SECOND_MS);
  }

  return { formatSize, formatTimeRemaining, isDisplayedZero };
});
