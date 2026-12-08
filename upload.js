/* Guest upload page: pick files, shrink big photos, spread uploads
 * across your Google accounts, retry on another account if one fails. */
window.PhotoAPI.ready.then(function () {
  const api = window.PhotoAPI;
  const cfg = api.cfg;
  const MB = api.MB;
  const MAX_BYTES = (cfg.maxUploadMB || 30) * MB;
  const MIN_FREE = (cfg.minFreeMB || 500) * MB;

  const $ = function (id) { return document.getElementById(id); };
  const els = {
    input: $('fileInput'), grid: $('grid'), name: $('guestName'), caption: $('caption'),
    upload: $('uploadBtn'), more: $('moreBtn'), msg: $('msg'), pick: $('pickBtn')
  };

  /* ----------------- apply wording & form options from admin ----------------- */
  document.title = cfg.eventTitle + ' · Share your photos';
  $('title').textContent = cfg.eventTitle;
  $('subtitle').textContent = cfg.eventSubtitle || '';
  $('pickTitle').textContent = cfg.textPickTitle;
  $('pickHint').textContent = cfg.textPickHint;
  $('nameLabel').textContent = cfg.textNameLabel;
  els.name.placeholder = cfg.textNamePlaceholder;
  $('captionLabel').textContent = cfg.textCaptionLabel;
  els.caption.placeholder = cfg.textCaptionPlaceholder;
  $('mineTitle').textContent = cfg.textMyUploads;
  $('mineHint').textContent = cfg.textMyUploadsHint;
  $('nameWrap').classList.toggle('hidden', cfg.nameField === 'hidden');
  $('captionWrap').classList.toggle('hidden', cfg.captionField === 'hidden');
  $('nameTag').textContent = cfg.nameField === 'required' ? '(required)' : '(optional)';
  $('captionTag').textContent = cfg.captionField === 'required' ? '(required)' : '(optional)';
  els.input.accept = cfg.allowVideos ? 'image/*,video/*' : 'image/*';
  $('limitHint').textContent = 'Photos are resized for fast upload.' +
    (cfg.allowVideos ? ' Videos up to ' + cfg.maxUploadMB + ' MB.' : '');
  if (!cfg.uploadsOpen) {
    $('formArea').classList.add('hidden');
    $('closedMsg').textContent = cfg.textClosed;
    $('closedMsg').classList.remove('hidden');
  }
  try { els.name.value = localStorage.getItem('guestName') || ''; } catch (e) { /* private mode */ }

  let items = [];      // { id, file, el, state: 'ready'|'uploading'|'done'|'error'|'skipped' }
  let busy = false;
  let nextId = 1;
  let speedBps = 250 * 1024; // first guess at upload speed; updated after each upload

  /* ------------------------------ messages ------------------------------ */
  function say(text, kind) {
    els.msg.textContent = text;
    els.msg.className = 'msg show ' + (kind || 'info');
  }
  function clearMsg() { els.msg.className = 'msg'; }

  if (!api.endpoints.length) {
    say('Setup needed: paste your Web App URLs into config.js.', 'err');
  }

  /* --------------------------- picking files ---------------------------- */
  els.input.addEventListener('change', function () {
    Array.from(els.input.files || []).forEach(addFile);
    els.input.value = ''; // lets the same file be chosen again later
    refreshButton();
  });

  function addFile(file) {
    const isVideo = /^video\//.test(file.type);
    const isImage = /^image\//.test(file.type) || /\.(heic|heif)$/i.test(file.name);
    const item = { id: nextId++, file: file, state: 'ready', isVideo: isVideo };
    const el = document.createElement('div');
    el.className = 'item';
    const url = URL.createObjectURL(file);
    el.innerHTML =
      (isVideo
        ? '<video src="' + url + '#t=0.1" muted playsinline preload="metadata"></video><span class="badge">▶ video</span>'
        : '<img alt="" src="' + url + '">') +
      '<button class="remove" aria-label="Remove">×</button>' +
      '<div class="bar"><i></i><b>Ready</b></div>';
    el.querySelector('.remove').onclick = function () {
      if (busy) return;
      items = items.filter(function (x) { return x !== item; });
      el.remove();
      URL.revokeObjectURL(url);
      refreshButton();
    };
    item.el = el;
    els.grid.appendChild(el);
    items.push(item);

    if (!isVideo && !isImage) {
      setState(item, 'skipped', 0, 'Not a photo/video');
    } else if (isVideo && !cfg.allowVideos) {
      setState(item, 'skipped', 0, 'Videos not allowed');
    } else if (isVideo && file.size > MAX_BYTES) {
      setState(item, 'skipped', 0, 'Too big (' + api.formatBytes(file.size) + ')');
      say('A video is larger than ' + cfg.maxUploadMB + ' MB. Please trim it or share a shorter clip.', 'err');
    }
  }

  function setState(item, state, pct, label) {
    item.state = state;
    item.el.classList.toggle('done', state === 'done');
    item.el.classList.toggle('error', state === 'error' || state === 'skipped');
    if (pct != null) item.el.querySelector('.bar i').style.width = Math.round(pct) + '%';
    if (label != null) item.el.querySelector('.bar b').textContent = label;
    const rm = item.el.querySelector('.remove');
    if (rm) rm.style.display = (state === 'uploading' || state === 'done') ? 'none' : '';
  }

  function pending() {
    return items.filter(function (x) { return x.state === 'ready' || x.state === 'error'; });
  }

  function refreshButton() {
    const n = pending().length;
    els.upload.disabled = busy || n === 0 || !api.endpoints.length;
    const label = cfg.textUploadButton;
    els.upload.textContent = busy ? 'Uploading…' : (n ? label + ' (' + n + ')' : label);
  }

  /* ------------------------ shrinking big photos ------------------------ */
  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('cannot decode')); };
      img.src = url;
    });
  }

  async function preparePhoto(file) {
    if (file.type === 'image/gif') return file; // keep animations as they are
    let loaded;
    try { loaded = await loadImage(file); }
    catch (e) { return file; } // e.g. HEIC on Android: send the original
    const img = loaded.img;
    const w = img.naturalWidth, h = img.naturalHeight;
    const scale = Math.min(1, (cfg.maxImageSide || 2560) / Math.max(w, h));
    if (scale === 1 && file.size <= 2.5 * MB && file.type === 'image/jpeg') {
      URL.revokeObjectURL(loaded.url);
      return file; // already small enough
    }
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; // transparent PNGs get a white background in JPEG
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height); // browsers apply phone rotation automatically
    URL.revokeObjectURL(loaded.url);
    const blob = await new Promise(function (r) { canvas.toBlob(r, 'image/jpeg', cfg.jpegQuality || 0.85); });
    if (!blob || (scale === 1 && blob.size >= file.size)) return file;
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], name, { type: 'image/jpeg' });
  }

  function toBase64(file) {
    return new Promise(function (resolve, reject) {
      const r = new FileReader();
      r.onload = function () { resolve(String(r.result).split(',')[1] || ''); };
      r.onerror = function () { reject(r.error || new Error('Could not read file')); };
      r.readAsDataURL(file);
    });
  }

  function guessMime(file) {
    if (file.type) return file.type;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return { heic: 'image/heic', heif: 'image/heif', jpg: 'image/jpeg', jpeg: 'image/jpeg',
             png: 'image/png', mov: 'video/quicktime', mp4: 'video/mp4' }[ext] || 'application/octet-stream';
  }

  /* ------------------------- 5-account balancer ------------------------- */
  let accounts = [];  // healthy accounts: { index, remainingBytes }
  let rr = 0;         // round-robin pointer

  async function checkAccounts() {
    const statuses = await api.statusAll();
    accounts = statuses
      .filter(function (s) { return s.ok && s.remainingBytes >= MIN_FREE; })
      .map(function (s) { return { index: s.index, remainingBytes: s.remainingBytes }; })
      .sort(function (a, b) { return b.remainingBytes - a.remainingBytes; });
    if (!accounts.length && statuses.every(function (s) { return !s.ok; })) {
      // Status checks all failed (weak signal?) — still try every account blindly.
      accounts = api.endpoints.map(function (_, i) { return { index: i, remainingBytes: Infinity }; });
    }
    rr = Math.floor(Math.random() * Math.max(1, accounts.length)); // spread guests out
    return accounts.length;
  }

  // Next healthy account (round-robin) that has room for this file and hasn't failed it yet
  function chooseAccount(size, tried) {
    for (let k = 0; k < accounts.length; k++) {
      const a = accounts[(rr + k) % accounts.length];
      if (!tried.has(a.index) && a.remainingBytes - size >= MIN_FREE) {
        rr = (rr + k + 1) % accounts.length;
        return a;
      }
    }
    return null;
  }

  /* ------------------------------ uploading ----------------------------- */
  // Browsers can't report real upload progress here (that would trigger a CORS
  // check Apps Script can't answer), so the bar estimates from file size and speed.
  function fakeProgress(item, bytes, from, to) {
    const expectedMs = Math.max(1500, (bytes * 1.37 / speedBps) * 1000);
    const start = Date.now();
    const timer = setInterval(function () {
      const t = (Date.now() - start) / expectedMs;
      const pct = from + (to - from) * (1 - Math.exp(-2.2 * t)); // eases toward "to", never passes it
      setState(item, 'uploading', pct, 'Uploading ' + Math.round(pct) + '%');
    }, 250);
    return function stop() { clearInterval(timer); };
  }

  async function uploadOne(item, guest, caption) {
    try {
      setState(item, 'uploading', 4, 'Preparing…');
      const file = item.isVideo ? item.file : await preparePhoto(item.file);
      if (file.size > MAX_BYTES) throw new Error('Too big (' + api.formatBytes(file.size) + ')');
      const data = await toBase64(file);
      setState(item, 'uploading', 15, 'Uploading…');

      const tried = new Set();
      let lastErr = null;
      let account;
      while ((account = chooseAccount(file.size, tried))) {
        tried.add(account.index);
        const stop = fakeProgress(item, file.size, 15, 95);
        const started = Date.now();
        try {
          const res = await api.upload(account.index, {
            data: data, mimeType: guessMime(file), fileName: file.name, guest: guest, caption: caption
          });
          stop();
          account.remainingBytes -= file.size;
          const secs = (Date.now() - started) / 1000;
          if (secs > 1) speedBps = (speedBps + (file.size * 1.37) / secs) / 2;
          setState(item, 'done', 100, res.warning ? 'Saved ⚠' : 'Done ✓');
          rememberMine({ id: res.fileId, type: res.type, at: new Date().toISOString() });
          return true;
        } catch (err) {
          stop();
          lastErr = err;
          setState(item, 'uploading', 15, 'Retrying…');
        }
      }
      throw lastErr || new Error('No account has free space');
    } catch (err) {
      console.error('Upload failed:', err);
      setState(item, 'error', 100, 'Failed – tap Upload to retry');
      item.error = err.message;
      return false;
    }
  }

  els.upload.addEventListener('click', async function () {
    const queue = pending();
    if (!queue.length || busy) return;

    const guest = cfg.nameField === 'hidden' ? '' : els.name.value.trim();
    const caption = cfg.captionField === 'hidden' ? '' : els.caption.value.trim();
    if (cfg.nameField === 'required' && !guest) {
      say('Please type your name first.', 'err'); els.name.focus(); return;
    }
    if (cfg.captionField === 'required' && !caption) {
      say('Please add a message first.', 'err'); els.caption.focus(); return;
    }
    try { localStorage.setItem('guestName', guest); } catch (e) { /* ignore */ }
    busy = true; refreshButton(); clearMsg();
    els.pick.style.pointerEvents = 'none';

    say('Finding the best storage space…');
    const healthy = await checkAccounts();
    if (!healthy) {
      say('All storage accounts are full or offline right now. Please try again in a minute.', 'err');
    } else {
      say('Uploading ' + queue.length + (queue.length === 1 ? ' file…' : ' files…') +
          ' Please keep this page open.');
      let ok = 0;
      const work = queue.slice();
      const workers = [];
      for (let w = 0; w < Math.max(1, cfg.parallelUploads || 2); w++) {
        workers.push((async function () {
          let item;
          while ((item = work.shift())) { if (await uploadOne(item, guest, caption)) ok++; }
        })());
      }
      await Promise.all(workers);

      const failed = queue.length - ok;
      if (!failed) {
        say(cfg.textThankYou, 'ok');
        els.more.classList.remove('hidden');
      } else {
        const why = (queue.find(function (x) { return x.error; }) || {}).error || '';
        say(ok + ' uploaded, ' + failed + ' failed' + (why ? ' (' + why + ')' : '') +
            '. Tap Upload to try the failed ones again.', 'err');
      }
    }
    busy = false;
    els.pick.style.pointerEvents = '';
    refreshButton();
  });

  /* ------------------ "Your uploads": only this phone's photos ------------------
   * The file IDs this phone uploaded are kept in this browser only. Nobody
   * else can see this list, and this phone cannot see anyone else's photos. */
  const MINE_KEY = 'myUploads:' + (api.mainUrl || 'site');
  function loadMine() {
    try { return JSON.parse(localStorage.getItem(MINE_KEY) || '[]'); } catch (e) { return []; }
  }
  function rememberMine(entry) {
    const mine = loadMine();
    mine.unshift(entry);
    try { localStorage.setItem(MINE_KEY, JSON.stringify(mine.slice(0, 300))); } catch (e) { /* storage full */ }
    renderMine();
  }
  function renderMine() {
    const mine = loadMine();
    $('mineCard').classList.toggle('hidden', !mine.length);
    $('mineTitle').textContent = cfg.textMyUploads + ' (' + mine.length + ')';
    $('mineGrid').innerHTML = mine.map(function (m) {
      const t = new Date(m.at);
      return '<div class="item" data-id="' + api.escapeHtml(m.id) + '">' +
        '<img alt="" loading="lazy" src="' + api.thumbUrl(m.id, 400) + '" onerror="this.onerror=null;this.src=\'' +
        api.thumbFallbackUrl(m.id, 400) + '\'">' +
        (m.type === 'video' ? '<span class="badge">▶ video</span>' : '') +
        '<span class="when">' + t.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + '</span></div>';
    }).join('');
  }
  $('mineGrid').addEventListener('click', function (e) {
    const tile = e.target.closest('.item');
    if (!tile) return;
    $('viewer').querySelector('img').src = api.thumbUrl(tile.dataset.id, 1600);
    $('viewer').classList.remove('hidden');
  });
  $('viewer').addEventListener('click', function () { $('viewer').classList.add('hidden'); });
  renderMine();

  els.more.addEventListener('click', function () {
    items.filter(function (x) { return x.state === 'done' || x.state === 'skipped'; })
      .forEach(function (x) { x.el.remove(); });
    items = items.filter(function (x) { return x.state !== 'done' && x.state !== 'skipped'; });
    els.caption.value = '';
    els.more.classList.add('hidden');
    clearMsg(); refreshButton();
    els.input.click();
  });

  window.addEventListener('beforeunload', function (e) {
    if (busy) { e.preventDefault(); e.returnValue = ''; }
  });

  refreshButton();
});
