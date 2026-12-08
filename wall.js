/* Live photo wall: polls all accounts, merges photos into one pool,
 * shows them as a random grid, a no-repeat random spotlight, or newest first. */
window.PhotoAPI.ready.then(function () {
  const api = window.PhotoAPI;
  const cfg = api.cfg;
  const $ = function (id) { return document.getElementById(id); };
  const POLL_MS = (cfg.pollSeconds || 10) * 1000;
  const SPOT_MS = (cfg.spotlightSeconds || 6) * 1000;
  const GRID_MS = (cfg.gridShuffleSeconds || 20) * 1000;
  const MAX_TILES = cfg.gridMaxTiles || 40;
  const FULL_REFRESH_EVERY = 30; // every 30 polls (~5 min) re-read everything, so deleted photos drop off

  /* ------------------------------- state -------------------------------- */
  const pool = new Map();           // id -> { id, guest, caption, timestamp, type, src }
  const bad = new Set();            // ids whose thumbnail would not load
  const eps = api.endpoints.map(function () { return { loaded: false, version: '', maxSeq: 0, ok: false }; });
  let priority = [];                // brand-new uploads, shown before anything else
  let deck = [];                    // shuffled "no-repeat" deck for spotlight
  let seenRound = new Set();
  let lastShown = null;
  let mode = localStorage.getItem('wallMode') || cfg.defaultWallMode || 'spotlight';
  let pollCount = 0;
  let qrHidden = !cfg.showQrBadge;

  $('title').textContent = cfg.eventTitle || 'Live Photo Wall';
  $('subtitle').textContent = cfg.eventSubtitle || '';
  document.title = (cfg.eventTitle || 'Live') + ' · Photo Wall';
  const qr = api.qrSvg(api.uploadPageUrl(), { margin: 2 });
  $('badgeQr').innerHTML = qr;
  $('emptyQr').innerHTML = qr;
  $('badgeText').textContent = cfg.wallQrText;
  $('emptyTitle').textContent = cfg.wallEmptyTitle;
  $('emptyText').textContent = cfg.wallEmptyText;
  $('qrBadge').classList.toggle('hidden', qrHidden);

  /* ------------------------------ helpers ------------------------------- */
  function shuffle(arr) { // Fisher–Yates
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }
  function goodIds() { return Array.from(pool.keys()).filter(function (id) { return !bad.has(id); }); }
  function newestIds() {
    return goodIds().sort(function (a, b) {
      return pool.get(a).timestamp < pool.get(b).timestamp ? 1 : -1;
    });
  }
  function timeAgo(iso) {
    const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    return Math.floor(s / 3600) + ' h ago';
  }
  // Load a Drive thumbnail with an <img>; try a second Google address if the first fails.
  function loadImg(id, w) {
    return new Promise(function (resolve, reject) {
      const urls = [api.thumbUrl(id, w), api.thumbFallbackUrl(id, w)];
      (function attempt(k) {
        if (k >= urls.length) return reject(new Error('no image'));
        const img = new Image();
        img.onload = function () { resolve(urls[k]); };
        img.onerror = function () { attempt(k + 1); };
        img.src = urls[k];
      })(0);
    });
  }
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(toast.timer);
    toast.timer = setTimeout(function () { t.classList.remove('show'); }, 4000);
  }

  /* ------------------------------- polling ------------------------------ */
  async function poll() {
    pollCount++;
    const full = pollCount % FULL_REFRESH_EVERY === 0;
    if (full) bad.clear(); // give slow video thumbnails another chance
    const fresh = [];

    await Promise.all(api.endpoints.map(async function (_, i) {
      const ep = eps[i];
      try {
        const incremental = ep.loaded && !full;
        const res = await api.list(i, incremental ? ep.maxSeq : 0, ep.version);
        const replaced = !incremental || res.version !== ep.version;
        if (replaced) { // drop this account's photos that are no longer listed
          const keep = new Set(res.items.map(function (it) { return it.id; }));
          pool.forEach(function (v, id) { if (v.src === i && !keep.has(id)) pool.delete(id); });
        }
        res.items.forEach(function (it) {
          if (!pool.has(it.id)) {
            pool.set(it.id, Object.assign({ src: i }, it));
            if (ep.loaded) fresh.push(it.id); // not "new" on the very first load
          }
        });
        ep.version = res.version;
        ep.maxSeq = Math.max(replaced ? 0 : ep.maxSeq, res.maxSeq || 0);
        ep.loaded = true;
        ep.ok = true;
      } catch (err) {
        if (/wrong admin password/i.test(err.message)) { forgetPw(); showGate('The admin password changed. Please sign in again.'); }
        ep.ok = false;
        console.warn('Account ' + (i + 1) + ' did not answer:', err.message);
      }
    }));

    updateStatus();
    if (fresh.length) onNewPhotos(fresh);
    else if (!renderedOnce && pool.size) { renderedOnce = true; startMode(); }
    else if (!pool.size) showEmpty(true);
  }
  let renderedOnce = false;

  function schedulePoll() {
    poll().finally(function () { setTimeout(schedulePoll, POLL_MS); });
  }

  function updateStatus() {
    const online = eps.filter(function (e) { return e.ok; }).length;
    const live = $('live');
    if (!api.endpoints.length) { live.textContent = 'Setup needed: add Web App URLs to config.js'; live.classList.add('warn'); return; }
    live.textContent = online + '/' + api.endpoints.length + ' accounts online · ' + pool.size +
      (pool.size === 1 ? ' photo' : ' photos');
    live.classList.toggle('warn', online < api.endpoints.length);
  }

  function onNewPhotos(ids) {
    // oldest of the new batch first, so photos appear in the order guests sent them
    ids.sort(function (a, b) { return pool.get(a).timestamp < pool.get(b).timestamp ? -1 : 1; });
    priority = priority.concat(ids);
    const first = pool.get(ids[0]);
    toast('📸 ' + (ids.length === 1 ? 'New photo from ' + first.guest + '!' : ids.length + ' new photos!'));
    if (!renderedOnce) { renderedOnce = true; startMode(); return; }
    showEmpty(false);
    if (mode === 'newest') renderGrid(newestIds().slice(0, MAX_TILES), ids);
    if (mode === 'grid') addTilesToFront(ids);
    showNextSpot(); // spotlight pops up right away (also over the grid modes)
  }

  /* ------------------------ no-repeat random deck ----------------------- */
  function nextPick() {
    while (priority.length) {
      const id = priority.shift();
      if (pool.has(id) && !bad.has(id)) { seenRound.add(id); lastShown = id; return { id: id, fresh: true }; }
    }
    for (let guard = 0; guard < 2; guard++) {
      while (deck.length) {
        const id = deck.pop();
        if (pool.has(id) && !bad.has(id) && !seenRound.has(id)) {
          seenRound.add(id); lastShown = id; return { id: id, fresh: false };
        }
      }
      const all = goodIds();
      if (!all.length) return null;
      seenRound.clear();          // every photo has had its turn — reshuffle
      deck = shuffle(all);
      const n = deck.length;      // deck.pop() takes from the end: avoid repeating the last photo
      if (n > 1 && deck[n - 1] === lastShown) { const t = deck[0]; deck[0] = deck[n - 1]; deck[n - 1] = t; }
    }
    return null;
  }

  /* ------------------------------ spotlight ----------------------------- */
  let spotTimer = null, spotRun = 0, activeLayer = 'layerA';

  async function showNextSpot() {
    clearTimeout(spotTimer);
    const run = ++spotRun;
    const inGrid = mode !== 'spotlight';
    if (inGrid && !priority.length) { $('spot').classList.remove('on'); return; } // pop-ups finished

    let pick = null, url = null;
    for (let tries = 0; tries < 6; tries++) {
      pick = nextPick();
      if (!pick || (inGrid && !pick.fresh)) { pick = null; break; } // grid pop-ups show only new photos
      try { url = await loadImg(pick.id, 1600); break; }
      catch (e) { bad.add(pick.id); pick = null; }
    }
    if (run !== spotRun) return; // a newer call took over while we were loading
    if (pick && url) {
      $('spot').classList.add('on');
      paintLayer(pick.id, url, pick.fresh);
    } else if (inGrid) {
      $('spot').classList.remove('on');
      return;
    }
    spotTimer = setTimeout(showNextSpot, SPOT_MS);
  }

  function paintLayer(id, url, fresh) {
    const it = pool.get(id);
    const nextLayer = activeLayer === 'layerA' ? 'layerB' : 'layerA';
    const el = $(nextLayer);
    el.innerHTML =
      '<div class="blur" style="background-image:url(\'' + url + '\')"></div>' +
      '<img class="main" alt="" src="' + url + '">' +
      '<div class="cap">' +
        (fresh ? '<div class="tag">✨ JUST IN</div>' : '') +
        (it.type === 'video' ? '<div class="tag">▶ video — see it on Drive later</div>' : '') +
        '<div class="name">' + api.escapeHtml(it.guest || 'Guest') +
        ' <span style="font-size:.5em;color:#bbb;font-family:Inter">· ' + timeAgo(it.timestamp) + '</span></div>' +
        (it.caption ? '<div class="text">“' + api.escapeHtml(it.caption) + '”</div>' : '') +
      '</div>';
    el.classList.remove('kb'); void el.offsetWidth; el.classList.add('kb');
    el.classList.add('show');
    $(activeLayer).classList.remove('show');
    activeLayer = nextLayer;
  }

  /* -------------------------------- grid -------------------------------- */
  let gridTimer = null;

  function tile(id, isNew) {
    const it = pool.get(id);
    const div = document.createElement('div');
    div.className = 'tile' + (isNew ? ' new' : '');
    div.dataset.id = id;
    const img = document.createElement('img');
    img.alt = '';
    img.loading = 'lazy';
    img.src = api.thumbUrl(id, 600);
    img.onerror = function () {
      if (!img.dataset.retried) { img.dataset.retried = '1'; img.src = api.thumbFallbackUrl(id, 600); }
      else { bad.add(id); div.remove(); }
    };
    div.appendChild(img);
    if (it.type === 'video') div.insertAdjacentHTML('beforeend', '<span class="play">▶ video</span>');
    div.insertAdjacentHTML('beforeend', '<div class="who">' + api.escapeHtml(it.guest || 'Guest') +
      (it.caption ? '<small>' + api.escapeHtml(it.caption) + '</small>' : '') + '</div>');
    if (isNew) setTimeout(function () { div.classList.remove('new'); }, 15000);
    return div;
  }

  function renderGrid(ids, highlight) {
    const hl = new Set(highlight || []);
    const grid = $('grid');
    grid.classList.add('fading');
    setTimeout(function () {
      grid.innerHTML = '';
      ids.forEach(function (id) { grid.appendChild(tile(id, hl.has(id))); });
      grid.classList.remove('fading');
    }, 700);
  }

  function addTilesToFront(ids) {
    const grid = $('grid');
    ids.slice().reverse().forEach(function (id) { grid.insertBefore(tile(id, true), grid.firstChild); });
    while (grid.children.length > MAX_TILES) grid.lastChild.remove();
  }

  function shuffleGrid() {
    renderGrid(shuffle(goodIds()).slice(0, MAX_TILES));
  }

  /* -------------------------------- modes ------------------------------- */
  function showEmpty(on) {
    $('empty').classList.toggle('hidden', !on);
    $('qrBadge').classList.toggle('hidden', on || qrHidden);
  }

  function startMode() {
    clearInterval(gridTimer);
    clearTimeout(spotTimer);
    spotRun++;
    document.querySelectorAll('#controls [data-mode]').forEach(function (b) {
      b.classList.toggle('active', b.dataset.mode === mode);
    });
    if (!pool.size) { showEmpty(true); return; }
    showEmpty(false);

    if (mode === 'spotlight') {
      $('grid').innerHTML = '';
      showNextSpot();
    } else {
      $('spot').classList.remove('on');
      if (mode === 'grid') {
        shuffleGrid();
        gridTimer = setInterval(shuffleGrid, GRID_MS);
      } else {
        renderGrid(newestIds().slice(0, MAX_TILES));
      }
    }
  }

  function setMode(m) {
    mode = m;
    try { localStorage.setItem('wallMode', m); } catch (e) { /* ignore */ }
    startMode();
  }

  function shuffleNow() {
    if (mode === 'spotlight') { deck = []; seenRound.clear(); showNextSpot(); }
    else if (mode === 'grid') { clearInterval(gridTimer); shuffleGrid(); gridTimer = setInterval(shuffleGrid, GRID_MS); }
    else setMode('grid');
  }

  /* ----------------------- controls, PIN, extras ------------------------ */
  const actions = {
    grid: function () { setMode('grid'); },
    spotlight: function () { setMode('spotlight'); },
    newest: function () { setMode('newest'); },
    shuffle: shuffleNow,
    qr: function () { qrHidden = !qrHidden; $('qrBadge').classList.toggle('hidden', qrHidden); },
    fullscreen: function () {
      if (document.fullscreenElement) document.exitFullscreen();
      else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
    }
  };

  let pendingAction = null;
  function guarded(name) {
    const unlocked = !cfg.wallPin || sessionStorage.getItem('wallUnlocked') === '1';
    if (unlocked) return actions[name]();
    pendingAction = name;
    $('pin').classList.add('show');
    $('pin').querySelector('input').value = '';
    $('pin').querySelector('input').focus();
  }
  $('pin').querySelector('form').addEventListener('submit', function (e) {
    e.preventDefault();
    if ($('pin').querySelector('input').value === String(cfg.wallPin)) {
      sessionStorage.setItem('wallUnlocked', '1');
      $('pin').classList.remove('show');
      if (pendingAction) actions[pendingAction]();
    } else {
      $('pin').querySelector('input').value = '';
    }
  });
  $('pin').addEventListener('click', function (e) { if (e.target.id === 'pin') $('pin').classList.remove('show'); });

  $('controls').addEventListener('click', function (e) {
    const b = e.target.closest('button');
    if (b) guarded(b.dataset.mode || b.dataset.act);
  });

  // Keyboard shortcuts for a laptop plugged into the projector
  document.addEventListener('keydown', function (e) {
    if ($('pin').classList.contains('show')) return;
    const map = { g: 'grid', s: 'spotlight', n: 'newest', ' ': 'shuffle', f: 'fullscreen', q: 'qr' };
    const name = map[e.key.toLowerCase()];
    if (name) { e.preventDefault(); guarded(name); }
  });

  // Control bar and mouse pointer hide after 3 seconds of no movement
  let hideTimer = null;
  function wake() {
    $('controls').classList.remove('hide');
    document.body.classList.remove('cursor-hidden');
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () {
      $('controls').classList.add('hide');
      document.body.classList.add('cursor-hidden');
    }, 3000);
  }
  ['mousemove', 'touchstart', 'keydown'].forEach(function (ev) { document.addEventListener(ev, wake, { passive: true }); });

  // Keep the screen awake (supported browsers only)
  async function keepAwake() {
    try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) { /* not allowed yet */ }
  }
  document.addEventListener('visibilitychange', function () { if (!document.hidden) keepAwake(); });
  keepAwake();

  /* -------------------------------- start ------------------------------- */
  updateStatus();
  document.querySelectorAll('#controls [data-mode]').forEach(function (b) {
    b.classList.toggle('active', b.dataset.mode === mode);
  });
  /* ---------------- sign-in: the wall is for the projector only ---------------- */
  const PW_KEY = 'wallPw:' + api.mainUrl;
  function storedPw() {
    try { return sessionStorage.getItem(PW_KEY) || localStorage.getItem(PW_KEY) || ''; } catch (e) { return ''; }
  }
  function forgetPw() {
    try { sessionStorage.removeItem(PW_KEY); localStorage.removeItem(PW_KEY); } catch (e) { /* ignore */ }
  }
  async function signIn(pw) {
    await api.postUrl(api.mainUrl, { action: 'adminCheck', adminPassword: pw }, 20000);
    api.setAuth({ adminPassword: pw });
  }
  function showGate(message) {
    $('gate').classList.remove('hidden');
    $('gateMsg').textContent = message || '';
    $('gatePw').focus();
  }
  let started = false;
  function startWall() {
    $('gate').classList.add('hidden');
    if (started) return;
    started = true;
    schedulePoll();
  }
  $('gate').querySelector('form').addEventListener('submit', async function (e) {
    e.preventDefault();
    const pw = $('gatePw').value;
    $('gateMsg').textContent = 'Checking…';
    try {
      await signIn(pw);
      forgetPw();
      (($('gateRemember').checked) ? localStorage : sessionStorage).setItem(PW_KEY, pw);
      startWall();
    } catch (err) { $('gateMsg').textContent = err.message; }
  });

  if (!api.endpoints.length) showEmpty(true);
  else if (storedPw()) {
    signIn(storedPw()).then(startWall).catch(function (err) {
      if (/password/i.test(err.message)) { forgetPw(); showGate(err.message); }
      else { api.setAuth({ adminPassword: storedPw() }); startWall(); } // offline for a moment: keep trying
    });
  } else showGate();

  // When you press Save in admin.html, the wall reloads itself within a minute
  setInterval(async function () {
    try { if (await api.settingsChanged()) location.reload(); } catch (e) { /* offline: keep going */ }
  }, 60000);
});
