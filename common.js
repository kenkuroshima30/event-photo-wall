/* Shared helpers for the upload page, the wall and the QR page.
 * Talks to your 5 Apps Script Web Apps and draws QR codes. */
(function () {
  const cfg = window.EVENT_CONFIG || {};
  const MB = 1024 * 1024;

  // Only keep real Apps Script URLs (ignores the "PASTE_..." placeholders)
  const endpoints = (cfg.endpoints || [])
    .map(function (u) { return String(u || '').trim(); })
    .filter(function (u) { return /^https:\/\/script\.google(usercontent)?\.com\//.test(u); });

  function withTimeout(ms) {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, ms);
    return { signal: ctrl.signal, done: function () { clearTimeout(timer); } };
  }

  async function readJson(res) {
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); }
    catch (e) {
      // Google sends an HTML page when access isn't "Anyone" or the URL is wrong
      throw new Error('Not a valid Web App reply (check deployment access is "Anyone")');
    }
    if (!data.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  // GET request (status / list). Simple request => no CORS pre-flight.
  async function get(i, params, timeoutMs) {
    const url = new URL(endpoints[i]);
    Object.keys(params || {}).forEach(function (k) { url.searchParams.set(k, params[k]); });
    url.searchParams.set('_', Date.now()); // stop browsers serving an old cached copy
    const t = withTimeout(timeoutMs || 20000);
    try {
      return await readJson(await fetch(url.toString(), { signal: t.signal, redirect: 'follow' }));
    } finally { t.done(); }
  }

  // POST as text/plain on purpose: JSON content-type would trigger a CORS
  // pre-flight (OPTIONS) request, which Apps Script cannot answer.
  async function post(i, body, timeoutMs) {
    const t = withTimeout(timeoutMs || 5 * 60 * 1000);
    try {
      const res = await fetch(endpoints[i], {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
        signal: t.signal
      });
      return await readJson(res);
    } finally { t.done(); }
  }

  async function statusAll() {
    const results = await Promise.allSettled(endpoints.map(function (_, i) {
      return get(i, { action: 'status' }, 15000);
    }));
    return results.map(function (r, i) {
      return r.status === 'fulfilled'
        ? Object.assign({ index: i, ok: true }, r.value)
        : { index: i, ok: false, error: String(r.reason && r.reason.message || r.reason) };
    });
  }

  function list(i, afterSeq, version) {
    const params = { action: 'list' };
    if (afterSeq) { params.afterSeq = afterSeq; params.version = version || ''; }
    return get(i, params, 20000);
  }

  function upload(i, payload) {
    return post(i, Object.assign({ action: 'upload', token: cfg.secretToken }, payload));
  }

  // Drive thumbnails load through <img> tags, which are never blocked by CORS.
  function thumbUrl(id, width) {
    return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w' + width;
  }
  function thumbFallbackUrl(id, width) {
    return 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(id) + '=w' + width;
  }

  function uploadPageUrl() {
    if (cfg.uploadPageUrl) return cfg.uploadPageUrl;
    return new URL('./', window.location.href).href; // the folder that holds index.html
  }

  // Builds a crisp SVG QR code (uses qrcode.js, included in this project)
  function qrSvg(text, opts) {
    opts = opts || {};
    const qr = window.qrcode(0, opts.level || 'M');
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    const m = opts.margin == null ? 4 : opts.margin;
    const size = n + m * 2;
    let d = '';
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (qr.isDark(r, c)) d += 'M' + (c + m) + ' ' + (r + m) + 'h1v1h-1z';
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + size + ' ' + size +
      '" shape-rendering="crispEdges">' +
      '<rect width="100%" height="100%" fill="' + (opts.light || '#fff') + '"/>' +
      '<path d="' + d + '" fill="' + (opts.dark || '#000') + '"/></svg>';
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function formatBytes(b) {
    if (b >= 1024 * MB) return (b / 1024 / MB).toFixed(1) + ' GB';
    if (b >= MB) return (b / MB).toFixed(1) + ' MB';
    return Math.max(1, Math.round(b / 1024)) + ' KB';
  }

  window.PhotoAPI = {
    cfg: cfg, MB: MB, endpoints: endpoints,
    statusAll: statusAll, list: list, upload: upload,
    thumbUrl: thumbUrl, thumbFallbackUrl: thumbFallbackUrl,
    uploadPageUrl: uploadPageUrl, qrSvg: qrSvg,
    escapeHtml: escapeHtml, formatBytes: formatBytes
  };
})();
