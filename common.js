/* Shared helpers for every page: loads settings, talks to your Google
 * accounts, draws QR codes.
 *
 * Settings come from 3 layers (later ones win):
 *   1. DEFAULTS below  2. config.js  3. what you saved in admin.html
 * The 1st URL in config.js is your MAIN account: admin settings live there. */
(function () {
  const MB = 1024 * 1024;

  const DEFAULTS = {
    eventTitle: 'Our Celebration',
    eventSubtitle: '',
    uploadsOpen: true,
    allowVideos: true,
    nameField: 'optional',      // 'optional' | 'required' | 'hidden'
    captionField: 'optional',   // 'optional' | 'required' | 'hidden'
    textPickTitle: 'Select Photos / Videos',
    textPickHint: 'Choose as many as you like from your camera roll',
    textNameLabel: 'Your Name',
    textNamePlaceholder: 'e.g. Tita Marie',
    textCaptionLabel: 'Message / Caption',
    textCaptionPlaceholder: 'Say something nice!',
    textUploadButton: 'Upload',
    textThankYou: '🎉 Thank you! Your photos are on their way to the live wall.',
    textClosed: 'Uploads are closed for now. Thank you for celebrating with us!',
    textMyUploads: 'Your uploads',
    textMyUploadsHint: 'Only you can see this list, on this phone.',
    wallQrText: 'Scan to share your photos!',
    wallEmptyTitle: 'Waiting for the first photo…',
    wallEmptyText: 'Scan the code with your phone camera to share yours!',
    showQrBadge: true,
    wallPin: '',
    defaultWallMode: 'spotlight',
    pollSeconds: 10,
    spotlightSeconds: 6,
    gridShuffleSeconds: 20,
    gridMaxTiles: 40,
    qrCta: 'Share your photos!',
    qrSteps: 'Open your phone camera and point it at the code\nTap the link that pops up\nPick your photos and press Upload\nWatch them appear on the big screen!',
    extraEndpoints: [],
    maxUploadMB: 30,
    minFreeMB: 500,
    maxImageSide: 2560,
    jpegQuality: 0.85,
    parallelUploads: 2
  };

  const fileCfg = window.EVENT_CONFIG || {};
  const cfg = Object.assign({}, DEFAULTS, fileCfg);
  if (fileCfg.adminPin && !cfg.wallPin) cfg.wallPin = fileCfg.adminPin; // older config.js name

  const isAppsScriptUrl = function (u) {
    return /^https:\/\/script\.google(usercontent)?\.com\//.test(String(u || '').trim());
  };
  const fileEndpoints = (fileCfg.endpoints || []).map(function (u) { return String(u || '').trim(); }).filter(isAppsScriptUrl);
  const mainUrl = fileEndpoints[0] || '';
  const endpoints = [];   // filled by applySettings(); same array object forever

  function applySettings(saved) {
    const CLEARABLE = { eventSubtitle: 1, wallPin: 1 }; // may be saved as empty on purpose
    Object.keys(saved || {}).forEach(function (k) {
      if (!(k in DEFAULTS) || saved[k] == null) return;
      if (saved[k] === '' && !CLEARABLE[k]) return;     // empty text = use the default wording
      cfg[k] = saved[k];
    });
    const all = fileEndpoints.concat(Array.isArray(cfg.extraEndpoints) ? cfg.extraEndpoints : []);
    const unique = all.map(function (u) { return String(u).trim(); })
      .filter(function (u, i, a) { return isAppsScriptUrl(u) && a.indexOf(u) === i; });
    endpoints.length = 0;
    unique.forEach(function (u) { endpoints.push(u); });
  }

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

  // GET request. Simple request => no CORS pre-flight.
  async function getUrl(baseUrl, params, timeoutMs) {
    const url = new URL(baseUrl);
    Object.keys(params || {}).forEach(function (k) { url.searchParams.set(k, params[k]); });
    url.searchParams.set('_', Date.now()); // stop browsers serving an old cached copy
    const t = withTimeout(timeoutMs || 20000);
    try {
      return await readJson(await fetch(url.toString(), { signal: t.signal, redirect: 'follow' }));
    } finally { t.done(); }
  }

  // POST as text/plain on purpose: JSON content-type would trigger a CORS
  // pre-flight (OPTIONS) request, which Apps Script cannot answer.
  async function postUrl(baseUrl, body, timeoutMs) {
    const t = withTimeout(timeoutMs || 5 * 60 * 1000);
    try {
      const res = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body),
        redirect: 'follow',
        signal: t.signal
      });
      return await readJson(res);
    } finally { t.done(); }
  }

  function get(i, params, timeoutMs) { return getUrl(endpoints[i], params, timeoutMs); }
  function post(i, body, timeoutMs) { return postUrl(endpoints[i], body, timeoutMs); }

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

  // The photo list is private: pages call setAuth() first with either
  // { adminPassword } (wall, admin) or { galleryKey } (guest gallery).
  let auth = {};
  function setAuth(a) { auth = a || {}; }
  function listUrl(url, afterSeq, version) {
    const body = Object.assign({ action: 'list' }, auth);
    if (afterSeq) { body.afterSeq = afterSeq; body.version = version || ''; }
    return postUrl(url, body, 30000);
  }
  function list(i, afterSeq, version) { return listUrl(endpoints[i], afterSeq, version); }

  function upload(i, payload) {
    return post(i, Object.assign({ action: 'upload', token: cfg.secretToken }, payload));
  }

  /* ---- settings: cached copy shows instantly, fresh copy from MAIN account ---- */
  const CACHE_KEY = 'eventSettings:' + mainUrl;
  let savedJson = '';
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (cached) { applySettings(JSON.parse(cached)); savedJson = cached; }
    else applySettings({});
  } catch (e) { applySettings({}); }

  async function fetchSettings() {
    if (!mainUrl) return null;
    const res = await getUrl(mainUrl, { action: 'getSettings' }, 8000);
    return res.settings || {};
  }

  // freshReady: waits for the latest settings from Google (used by admin.html).
  // ready: instant when this browser has a saved copy (guests), otherwise waits.
  const hadCache = !!savedJson;
  const freshReady = (async function () {
    try {
      const fresh = await fetchSettings();
      if (fresh) {
        const json = JSON.stringify(fresh);
        try { localStorage.setItem(CACHE_KEY, json); } catch (e) { /* ignore */ }
        if (!hadCache) { savedJson = json; applySettings(fresh); }
        else freshJson = json;
      }
    } catch (e) {
      console.warn('Could not load saved settings, using config.js:', e.message);
    }
  })();
  let freshJson = null;
  const ready = hadCache ? Promise.resolve() : freshReady;
  // admin.html needs the newest values even when an older copy was cached
  const adminReady = freshReady.then(function () {
    if (freshJson) { savedJson = freshJson; applySettings(JSON.parse(freshJson)); }
  });

  // Used by the wall: true when the admin saved different settings since page load
  async function settingsChanged() {
    const fresh = await fetchSettings();
    return fresh != null && JSON.stringify(fresh) !== savedJson;
  }

  // Drive thumbnails load through <img> tags, which are never blocked by CORS.
  function thumbUrl(id, width) {
    return 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w' + width;
  }
  function thumbFallbackUrl(id, width) {
    return 'https://lh3.googleusercontent.com/d/' + encodeURIComponent(id) + '=w' + width;
  }
  function downloadUrl(id) {
    return 'https://drive.google.com/uc?export=download&id=' + encodeURIComponent(id);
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
    cfg: cfg, MB: MB, DEFAULTS: DEFAULTS, endpoints: endpoints, mainUrl: mainUrl,
    fileEndpoints: fileEndpoints, isAppsScriptUrl: isAppsScriptUrl,
    ready: ready, adminReady: adminReady, settingsChanged: settingsChanged,
    getUrl: getUrl, postUrl: postUrl,
    statusAll: statusAll, list: list, listUrl: listUrl, setAuth: setAuth, upload: upload,
    thumbUrl: thumbUrl, thumbFallbackUrl: thumbFallbackUrl, downloadUrl: downloadUrl,
    uploadPageUrl: uploadPageUrl, qrSvg: qrSvg,
    escapeHtml: escapeHtml, formatBytes: formatBytes
  };
})();
