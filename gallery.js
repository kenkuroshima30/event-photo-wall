/* Guest gallery: shows every photo, but only through the secret link the
 * admin shares (gallery.html?k=KEY) and only while the gallery is switched on. */
window.PhotoAPI.ready.then(function () {
  const api = window.PhotoAPI;
  const cfg = api.cfg;
  const $ = function (id) { return document.getElementById(id); };
  const key = new URLSearchParams(location.search).get('k') || '';
  let photos = [];
  let current = -1;

  $('title').textContent = cfg.eventTitle;
  $('subtitle').textContent = cfg.eventSubtitle || '';
  document.title = cfg.eventTitle + ' · Photos';
  api.setAuth({ galleryKey: key });

  function closed(text) {
    $('grid').innerHTML = '';
    $('count').textContent = '';
    $('closedText').textContent = text;
    $('closed').classList.remove('hidden');
  }

  async function load() {
    if (!key) return closed('This link is missing its key. Ask the host for the gallery link.');
    const results = await Promise.allSettled(api.endpoints.map(function (_, i) { return api.list(i); }));
    const ok = results.filter(function (r) { return r.status === 'fulfilled'; });
    if (!ok.length) {
      const why = results[0] && results[0].reason ? results[0].reason.message : 'Gallery unavailable.';
      return closed(why);
    }
    $('closed').classList.add('hidden');
    const seen = new Set();
    photos = [];
    ok.forEach(function (r) {
      r.value.items.forEach(function (it) { if (!seen.has(it.id)) { seen.add(it.id); photos.push(it); } });
    });
    photos.sort(function (a, b) { return a.timestamp < b.timestamp ? 1 : -1; });
    $('count').textContent = photos.length + (photos.length === 1 ? ' photo' : ' photos');
    $('grid').innerHTML = photos.map(function (p, i) {
      return '<div class="tile" data-i="' + i + '"><img loading="lazy" alt="" src="' + api.thumbUrl(p.id, 600) +
        '" onerror="this.onerror=null;this.src=\'' + api.thumbFallbackUrl(p.id, 600) + '\'">' +
        (p.type === 'video' ? '<span class="vid">▶ video</span>' : '') +
        '<div class="who">' + api.escapeHtml(p.guest || 'Guest') + '</div></div>';
    }).join('');
  }

  function open(i) {
    if (i < 0 || i >= photos.length) return;
    current = i;
    const p = photos[i];
    $('viewer').querySelector('img').src = api.thumbUrl(p.id, 1600);
    $('vName').textContent = p.guest || 'Guest';
    $('vCap').textContent = p.caption || '';
    $('vDl').href = api.downloadUrl(p.id);
    $('viewer').classList.remove('hidden');
  }

  $('grid').addEventListener('click', function (e) {
    const t = e.target.closest('.tile');
    if (t) open(Number(t.dataset.i));
  });
  $('prev').onclick = function () { open(current - 1); };
  $('next').onclick = function () { open(current + 1); };
  $('close').onclick = function () { $('viewer').classList.add('hidden'); };
  document.addEventListener('keydown', function (e) {
    if ($('viewer').classList.contains('hidden')) return;
    if (e.key === 'ArrowLeft') open(current - 1);
    if (e.key === 'ArrowRight') open(current + 1);
    if (e.key === 'Escape') $('viewer').classList.add('hidden');
  });

  load();
  setInterval(function () { if ($('viewer').classList.contains('hidden')) load(); }, 60000);
});
