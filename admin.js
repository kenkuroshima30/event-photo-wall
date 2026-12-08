/* Admin page: settings, Google accounts, photo download / delete / reset.
 * The password is sent to your Google script to check; it is kept only in
 * this browser tab (sessionStorage) and disappears when you close it. */
window.PhotoAPI.adminReady.then(function () {
  const api = window.PhotoAPI;
  const cfg = api.cfg;
  const $ = function (id) { return document.getElementById(id); };
  let password = sessionStorage.getItem('adminPw') || '';

  $('loginSub').textContent = cfg.eventTitle;

  function show(el, text, kind) {
    el.textContent = text;
    el.className = 'msg ' + (kind || 'info');
  }
  function admin(url, body, timeout) {
    return api.postUrl(url, Object.assign({ adminPassword: password }, body), timeout);
  }

  /* ================================ login ================================ */
  async function tryLogin(pw) {
    if (!api.mainUrl) throw new Error('No Web App URL in config.js yet.');
    password = pw;
    await admin(api.mainUrl, { action: 'adminCheck' }, 20000);
    sessionStorage.setItem('adminPw', pw);
    api.setAuth({ adminPassword: pw }); // lets this page read the private photo list
    $('login').classList.add('hidden');
    $('app').classList.remove('hidden');
    startApp();
  }

  $('loginForm').addEventListener('submit', async function (e) {
    e.preventDefault();
    $('loginBtn').disabled = true;
    $('loginBtn').textContent = 'Checking…';
    try { await tryLogin($('pw').value); }
    catch (err) { show($('loginMsg'), err.message, 'err'); }
    $('loginBtn').disabled = false;
    $('loginBtn').textContent = 'Sign in';
  });

  $('logout').addEventListener('click', function (e) {
    e.preventDefault();
    sessionStorage.removeItem('adminPw');
    location.reload();
  });

  if (password) tryLogin(password).catch(function () { sessionStorage.removeItem('adminPw'); password = ''; });

  /* ================================ tabs ================================= */
  $('tabs').addEventListener('click', function (e) {
    const b = e.target.closest('button');
    if (!b) return;
    document.querySelectorAll('#tabs button').forEach(function (x) { x.classList.toggle('active', x === b); });
    document.querySelectorAll('[data-panel]').forEach(function (p) {
      p.classList.toggle('hidden', p.dataset.panel !== b.dataset.tab);
    });
    if (b.dataset.tab === 'photos' && !photosLoaded) loadPhotos();
    if (b.dataset.tab === 'accounts') renderAccounts(true);
    if (b.dataset.tab === 'gallery') loadGallery();
  });

  /* ============================== settings =============================== */
  const fields = document.querySelectorAll('[data-key]');
  let extraEndpoints = (cfg.extraEndpoints || []).slice();
  let dirty = false;

  function fillForm() {
    fields.forEach(function (el) {
      const v = cfg[el.dataset.key];
      if (el.type === 'checkbox') el.checked = !!v;
      else el.value = v == null ? '' : v;
    });
  }

  function collect() {
    const s = {};
    fields.forEach(function (el) {
      const k = el.dataset.key;
      if (el.type === 'checkbox') s[k] = el.checked;
      else if (el.type === 'number') s[k] = Math.max(Number(el.min) || 0, Number(el.value) || api.DEFAULTS[k]);
      else s[k] = el.value.trim();
    });
    s.extraEndpoints = extraEndpoints;
    return s;
  }

  function markDirty() {
    dirty = true;
    $('saveNote').textContent = 'You have unsaved changes.';
    $('saveNote').className = 'note dirty';
  }
  fields.forEach(function (el) { el.addEventListener('input', markDirty); el.addEventListener('change', markDirty); });

  async function save() {
    $('saveBtn').disabled = true;
    $('saveNote').textContent = 'Saving…';
    $('saveNote').className = 'note';
    try {
      const s = collect();
      await admin(api.mainUrl, { action: 'saveSettings', settings: s });
      try { localStorage.setItem('eventSettings:' + api.mainUrl, JSON.stringify(s)); } catch (e) { /* ignore */ }
      Object.assign(cfg, s);
      dirty = false;
      $('saveNote').textContent = '✓ Saved at ' + new Date().toLocaleTimeString() + '. Guests see it next time they open the page.';
      $('appTitle').textContent = 'Admin · ' + (s.eventTitle || cfg.eventTitle);
      return true;
    } catch (err) {
      $('saveNote').textContent = '✗ Not saved: ' + err.message;
      $('saveNote').className = 'note dirty';
      return false;
    } finally {
      $('saveBtn').disabled = false;
    }
  }
  $('saveBtn').addEventListener('click', save);
  window.addEventListener('beforeunload', function (e) { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  /* ============================== accounts =============================== */
  const accStatus = {}; // url -> status object or {error}

  function allAccounts() {
    const list = api.fileEndpoints.map(function (u, i) { return { url: u, fromConfig: true, main: i === 0 }; });
    extraEndpoints.forEach(function (u) {
      if (api.fileEndpoints.indexOf(u) < 0) list.push({ url: u, fromConfig: false, main: false });
    });
    return list;
  }

  async function fetchStatus(url) {
    try { accStatus[url] = await admin(url, { action: 'adminStatus' }, 25000); }
    catch (err) { accStatus[url] = { error: err.message }; }
  }

  async function renderAccounts(refresh) {
    const accs = allAccounts();
    drawAccounts(accs);
    if (refresh) {
      await Promise.all(accs.map(function (a) { return fetchStatus(a.url); }));
      drawAccounts(accs);
      drawFolderLinks(accs);
    }
  }

  function drawAccounts(accs) {
    $('accRows').innerHTML = accs.map(function (a, i) {
      const s = accStatus[a.url];
      let status = '<span class="pill wait">checking…</span>', storage = '', photos = '';
      if (s && s.error) status = '<span class="pill err" title="' + api.escapeHtml(s.error) + '">offline</span><br><small>' + api.escapeHtml(s.error) + '</small>';
      else if (s) {
        const usedPct = s.totalBytes > 0 ? Math.round(s.usedBytes / s.totalBytes * 100) : 0;
        status = '<span class="pill ok">online</span>';
        storage = api.formatBytes(s.remainingBytes) + ' free<div class="meter"><i style="width:' + usedPct + '%"></i></div>';
        photos = s.photoCount + (s.folderUrl ? '<br><a href="' + s.folderUrl + '" target="_blank">Open folder ↗</a>' : '');
      }
      return '<tr><td>' + (i + 1) + '</td><td><b>' + (a.main ? 'Main' : 'Account ' + (i + 1)) + '</b>' +
        (a.fromConfig ? ' <small>(config.js)</small>' : '') +
        (s && s.folderName ? '<br>' + api.escapeHtml(s.folderName) : '') +
        '<div class="url">' + api.escapeHtml(a.url) + '</div></td><td>' + status + '</td><td>' + storage + '</td><td>' + photos +
        '</td><td>' + (a.fromConfig ? '' : '<button class="btn" data-remove="' + api.escapeHtml(a.url) + '">Remove</button>') + '</td></tr>';
    }).join('');
  }

  function drawFolderLinks(accs) {
    $('folderLinks').innerHTML = accs.map(function (a, i) {
      const s = accStatus[a.url];
      return s && s.folderUrl
        ? '<a class="btn" style="text-decoration:none;display:inline-block;margin:0 6px 6px 0" target="_blank" href="' + s.folderUrl + '">📁 ' +
          (a.main ? 'Main' : 'Account ' + (i + 1)) + ' folder ↗</a>'
        : '';
    }).join('');
  }

  $('accRows').addEventListener('click', async function (e) {
    const url = e.target.dataset && e.target.dataset.remove;
    if (!url) return;
    if (!confirm('Stop sending new uploads to this account?\n\nPhotos already in it stay in its Drive folder but will no longer show on the wall.')) return;
    extraEndpoints = extraEndpoints.filter(function (u) { return u !== url; });
    if (await save()) { show($('accMsg'), 'Account removed.', 'ok'); renderAccounts(false); }
  });

  $('addAcc').addEventListener('click', async function () {
    const url = $('newAcc').value.trim();
    if (!api.isAppsScriptUrl(url) || !/\/exec(\?|$)/.test(url)) {
      return show($('accMsg'), 'That doesn\'t look like a Web App URL. It should start with https://script.google.com/ and end in /exec', 'err');
    }
    if (allAccounts().some(function (a) { return a.url === url; })) return show($('accMsg'), 'That account is already in the list.', 'err');
    $('addAcc').disabled = true;
    show($('accMsg'), 'Testing the account…');
    try {
      await admin(url, { action: 'adminStatus' }, 25000);
      extraEndpoints.push(url);
      try { await admin(url, Object.assign({ action: 'setGallery' }, gallery)); } catch (e) { /* shown on Gallery tab */ }
      if (await save()) {
        $('newAcc').value = '';
        show($('accMsg'), '✓ Account added and saved. New uploads can go there now.', 'ok');
        renderAccounts(true);
      }
    } catch (err) {
      show($('accMsg'), 'Could not use that account: ' + err.message +
        '. Check it uses the same Code.gs, SECRET_TOKEN and ADMIN_PASSWORD, with access set to Anyone.', 'err');
    }
    $('addAcc').disabled = false;
  });
  $('refreshAcc').addEventListener('click', function () { renderAccounts(true); });

  /* ============================ guest gallery ============================ */
  // Stored in EVERY account (not in public settings), so the key stays secret.
  let gallery = { open: false, key: '' };

  function newKey() {
    const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes, function (b) { return chars[b % chars.length]; }).join('');
  }
  function galleryLink() {
    return new URL('gallery.html?k=' + encodeURIComponent($('galKey').value), location.href).href;
  }
  function drawGallery() {
    $('galOpen').checked = gallery.open;
    $('galKey').value = gallery.key || newKey();
    $('galLink').value = galleryLink();
    $('galOpenLink').href = galleryLink();
    $('galQr').href = 'qr.html?url=' + encodeURIComponent(galleryLink()) + '&cta=' + encodeURIComponent('See all the photos!');
  }
  async function loadGallery() {
    try {
      const st = await admin(api.mainUrl, { action: 'adminStatus' }, 25000);
      gallery = st.gallery || gallery;
    } catch (err) { show($('galMsg'), 'Could not read gallery settings: ' + err.message, 'err'); }
    drawGallery();
  }
  $('galNewKey').addEventListener('click', function () {
    if (gallery.key && !confirm('Make a new key? The current gallery link will stop working.')) return;
    $('galKey').value = newKey();
    $('galLink').value = galleryLink();
    show($('galMsg'), 'New key made. Press "Save gallery settings" to use it.');
  });
  $('galCopy').addEventListener('click', async function () {
    try { await navigator.clipboard.writeText($('galLink').value); show($('galMsg'), '✓ Link copied.', 'ok'); }
    catch (e) { $('galLink').select(); show($('galMsg'), 'Press Ctrl+C to copy the selected link.'); }
  });
  $('galSave').addEventListener('click', async function () {
    const next = { open: $('galOpen').checked, key: $('galKey').value };
    show($('galMsg'), 'Saving to every account…');
    const accs = allAccounts();
    const results = await Promise.allSettled(accs.map(function (a) {
      return admin(a.url, Object.assign({ action: 'setGallery' }, next));
    }));
    const failed = results.map(function (r, i) { return r.status === 'rejected' ? (accs[i].main ? 'Main' : 'Account ' + (i + 1)) + ': ' + r.reason.message : null; }).filter(Boolean);
    if (!failed.length) {
      gallery = next; drawGallery();
      show($('galMsg'), next.open ? '✓ Gallery is open. Share the link above.' : '✓ Gallery is closed. The link shows "Gallery closed".', 'ok');
    } else show($('galMsg'), 'Saved with problems — ' + failed.join('; '), 'err');
  });

  /* =============================== photos ================================ */
  let photos = [];            // { id, guest, caption, timestamp, type, url (account), accNo }
  const selected = new Set();
  let photosLoaded = false;

  async function loadPhotos() {
    photosLoaded = true;
    show($('photoMsg'), 'Loading photos from all accounts…');
    const accs = allAccounts();
    const results = await Promise.allSettled(accs.map(function (a) {
      return api.listUrl(a.url);
    }));
    photos = [];
    const problems = [];
    results.forEach(function (r, i) {
      if (r.status === 'fulfilled') {
        r.value.items.forEach(function (it) { photos.push(Object.assign({ url: accs[i].url, accNo: i + 1 }, it)); });
      } else problems.push('Account ' + (i + 1) + ': ' + r.reason.message);
    });
    photos.sort(function (a, b) { return a.timestamp < b.timestamp ? 1 : -1; });
    selected.clear();
    if (problems.length) show($('photoMsg'), 'Some accounts did not answer — ' + problems.join('; '), 'err');
    else $('photoMsg').className = 'msg hidden';
    drawPhotos();
    if (!Object.keys(accStatus).length) renderAccounts(true);
  }

  function visiblePhotos() {
    const q = $('search').value.trim().toLowerCase();
    if (!q) return photos;
    return photos.filter(function (p) {
      return (p.guest + ' ' + p.caption).toLowerCase().indexOf(q) >= 0;
    });
  }

  function drawPhotos() {
    const list = visiblePhotos();
    $('pgrid').innerHTML = list.map(function (p) {
      const when = new Date(p.timestamp);
      return '<div class="ptile' + (selected.has(p.id) ? ' sel' : '') + '" data-id="' + p.id + '">' +
        '<img loading="lazy" alt="" src="' + api.thumbUrl(p.id, 300) + '" onerror="this.onerror=null;this.src=\'' + api.thumbFallbackUrl(p.id, 300) + '\'">' +
        '<input type="checkbox" class="cb"' + (selected.has(p.id) ? ' checked' : '') + '>' +
        '<a class="dl" href="' + api.downloadUrl(p.id) + '" target="_blank" title="Download this file">⬇</a>' +
        (p.type === 'video' ? '<span class="vid">▶ video</span>' : '') +
        '<div class="info"><b>' + api.escapeHtml(p.guest || 'Guest') + '</b><span>' +
        when.toLocaleDateString() + ' ' + when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) +
        ' · #' + p.accNo + '</span></div></div>';
    }).join('') || '<p style="color:#6f6680">No photos yet.</p>';
    updateCount();
  }

  function updateCount() {
    $('pcount').textContent = selected.size + ' selected · ' + photos.length + ' total';
    $('dlSel').disabled = !selected.size;
    $('delSel').disabled = !selected.size;
  }

  $('pgrid').addEventListener('click', function (e) {
    if (e.target.closest('a')) return; // the ⬇ link
    const tile = e.target.closest('.ptile');
    if (!tile) return;
    const id = tile.dataset.id;
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    tile.classList.toggle('sel', selected.has(id));
    tile.querySelector('.cb').checked = selected.has(id);
    updateCount();
  });
  $('selAll').addEventListener('click', function () { visiblePhotos().forEach(function (p) { selected.add(p.id); }); drawPhotos(); });
  $('selNone').addEventListener('click', function () { selected.clear(); drawPhotos(); });
  $('search').addEventListener('input', drawPhotos);
  $('refreshPhotos').addEventListener('click', loadPhotos);

  // ---- download selected as a ZIP (built in your browser) ----
  $('dlSel').addEventListener('click', async function () {
    const chosen = photos.filter(function (p) { return selected.has(p.id); });
    if (chosen.length > 150 && !confirm(chosen.length + ' files is a lot to zip in the browser (it may take several minutes).\n\nFor everything, opening the Drive folders is faster. Continue anyway?')) return;
    $('dlSel').disabled = $('delSel').disabled = true;
    const bar = $('dlProg'); bar.classList.remove('hidden');
    const zip = new JSZip();
    const usedNames = {};
    let done = 0, failed = 0, lastError = '';
    const queue = chosen.slice();

    async function worker() {
      let p;
      while ((p = queue.shift())) {
        try {
          const r = await admin(p.url, { action: 'download', id: p.id }, 120000);
          const safeGuest = (p.guest || 'Guest').replace(/[^\w\- ]+/g, '').trim() || 'Guest';
          let name = safeGuest + ' - ' + r.name;
          if (usedNames[name]) name = name.replace(/(\.[^.]+)?$/, ' (' + (++usedNames[name]) + ')$1'); else usedNames[name] = 1;
          zip.file(name, r.data, { base64: true });
        } catch (err) { failed++; lastError = err.message; console.warn('Download failed for', p.id, err); }
        done++;
        bar.firstElementChild.style.width = Math.round(done / chosen.length * 90) + '%';
        show($('photoMsg'), 'Downloading ' + done + ' of ' + chosen.length + '…');
      }
    }
    await Promise.all([worker(), worker(), worker()]);
    if (failed === chosen.length) {
      bar.classList.add('hidden');
      show($('photoMsg'), 'Download failed: ' + lastError, 'err');
      updateCount();
      return;
    }
    show($('photoMsg'), 'Making the ZIP file…');
    const blob = await zip.generateAsync({ type: 'blob' });
    bar.firstElementChild.style.width = '100%';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = (cfg.eventTitle || 'event').replace(/[^\w\- ]+/g, '').trim() + ' photos.zip';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); bar.classList.add('hidden'); }, 3000);
    show($('photoMsg'), '✓ ZIP ready: ' + (chosen.length - failed) + ' files' + (failed ? ', ' + failed + ' could not be downloaded' : '') + '.', failed ? 'err' : 'ok');
    updateCount();
  });

  // ---- delete selected (moves to Drive bin) ----
  $('delSel').addEventListener('click', async function () {
    const chosen = photos.filter(function (p) { return selected.has(p.id); });
    if (!confirm('Delete ' + chosen.length + ' photo(s)?\n\nThey disappear from the wall and move to the Google Drive bin, where you can restore them for 30 days.')) return;
    $('delSel').disabled = $('dlSel').disabled = true;
    show($('photoMsg'), 'Deleting…');
    const byAcc = {};
    chosen.forEach(function (p) { (byAcc[p.url] = byAcc[p.url] || []).push(p.id); });
    const results = await Promise.allSettled(Object.keys(byAcc).map(function (url) {
      return admin(url, { action: 'delete', ids: byAcc[url] });
    }));
    const deleted = results.reduce(function (n, r) { return n + (r.status === 'fulfilled' ? r.value.deleted : 0); }, 0);
    const errs = results.filter(function (r) { return r.status === 'rejected'; }).map(function (r) { return r.reason.message; });
    await loadPhotos();
    show($('photoMsg'), '✓ Deleted ' + deleted + '.' + (errs.length ? ' Problems: ' + errs.join('; ') : ''), errs.length ? 'err' : 'ok');
  });

  // ---- reset everything ----
  $('resetConfirm').addEventListener('input', function () {
    $('resetBtn').disabled = $('resetConfirm').value.trim() !== 'RESET';
  });
  $('resetBtn').addEventListener('click', async function () {
    if (!confirm('Last check: move ALL photos and videos in ALL accounts to the Drive bin?')) return;
    $('resetBtn').disabled = true;
    show($('resetMsg'), 'Resetting… this can take a minute for large events.');
    const accs = allAccounts();
    const results = await Promise.allSettled(accs.map(function (a) { return admin(a.url, { action: 'reset' }); }));
    const lines = results.map(function (r, i) {
      return (accs[i].main ? 'Main' : 'Account ' + (i + 1)) + ': ' +
        (r.status === 'fulfilled' ? r.value.deleted + ' moved to bin' : 'FAILED – ' + r.reason.message);
    });
    const anyFail = results.some(function (r) { return r.status === 'rejected'; });
    show($('resetMsg'), (anyFail ? 'Reset finished with problems. ' : '✓ Reset done. ') + lines.join(' · '), anyFail ? 'err' : 'ok');
    $('resetConfirm').value = '';
    loadPhotos();
  });

  /* ================================ start ================================ */
  function startApp() {
    $('appTitle').textContent = 'Admin · ' + cfg.eventTitle;
    document.title = 'Admin · ' + cfg.eventTitle;
    fillForm();
    renderAccounts(true);
    loadGallery();
  }
});
