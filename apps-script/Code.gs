/**
 * EVENT PHOTO WALL — Google Apps Script backend
 * ------------------------------------------------------------------
 * Paste this SAME file into the Apps Script editor of each of your
 * Google accounts. Only the lines in the CONFIG box change.
 *
 * Public actions:
 *   GET  ?action=status            -> storage numbers + photo count
 *   GET  ?action=getSettings       -> event settings saved from admin.html
 *   POST {"action":"upload", ...}  -> saves one photo/video
 * Locked actions:
 *   POST {"action":"list"}         -> photos/videos, newest first. Needs the
 *        admin password (wall, admin) or the guest gallery key (when open).
 * Admin actions (POST, need ADMIN_PASSWORD):
 *   adminCheck, adminStatus, saveSettings, setGallery, delete, reset, download
 *
 * Why no CORS errors: the website sends POSTs as "text/plain", which
 * browsers treat as a "simple" request (no pre-flight check). Google
 * then answers from googleusercontent.com with
 * "Access-Control-Allow-Origin: *", so any website may read the reply.
 */

// ===================== CONFIG — EDIT THESE 3 LINES =====================
const FOLDER_ID      = 'PASTE_YOUR_DRIVE_FOLDER_ID_HERE';    // different in each account
const SECRET_TOKEN   = 'change-me-to-a-long-random-phrase';  // same in all accounts + config.js
const ADMIN_PASSWORD = 'change-me-admin-password';           // same in all accounts; NEVER put it in config.js
// =======================================================================

// Largest single file accepted, in MB. Keep this the same as maxUploadMB in
// config.js. Files travel as base64 text (about 33% bigger), and a web app
// request tops out at roughly 50 MB, so 30 MB of real file is the safe limit.
const MAX_UPLOAD_MB = 30;

const INDEX_FILE_NAME = '_photo_index.json'; // small list file kept in your folder
const MB = 1024 * 1024;

/* ---------------------------- entry points ---------------------------- */

function doGet(e) {
  const p = (e && e.parameter) || {};
  return respond_(p.action || 'status', p);
}

function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'The request body was not valid JSON.' });
  }
  return respond_(body.action || 'upload', body);
}

function respond_(action, p) {
  try {
    if (action === 'status') return json_(status_());
    if (action === 'list')   return json_(list_(p));
    if (action === 'upload') return json_(upload_(p));
    if (action === 'getSettings') return json_(getSettings_());
    if (ADMIN_ACTIONS[action]) {
      checkAdmin_(p.adminPassword);
      return json_(ADMIN_ACTIONS[action](p));
    }
    return json_({ ok: false, error: 'Unknown action: ' + action });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

/* ------------------------------- status ------------------------------- */

function status_() {
  const total = DriveApp.getStorageLimit();   // bytes this account may use
  const used  = DriveApp.getStorageUsed();    // bytes used (Drive + Gmail + Photos)
  const remaining = total > 0 ? Math.max(0, total - used) : Number.MAX_SAFE_INTEGER;
  const index = readIndex_();
  return {
    ok: true,
    totalBytes: total,
    usedBytes: used,
    remainingBytes: remaining,
    photoCount: index.items.length,
    maxUploadBytes: MAX_UPLOAD_MB * MB,
    serverTime: new Date().toISOString()
  };
}

/* -------------------------------- list -------------------------------- */

// Only the wall/admin (admin password) or the guest gallery (its secret key,
// while the gallery is switched on) may see the list of photos.
function checkListAccess_(p) {
  if (p.adminPassword) { checkAdmin_(p.adminPassword); return; }
  const g = gallery_();
  if (p.galleryKey && g.open && g.key && String(p.galleryKey) === g.key) return;
  if (p.galleryKey) throw new Error(g.open ? 'This gallery link is not valid.' : 'The photo gallery is closed right now.');
  throw new Error('Not allowed: this list is private.');
}

function gallery_() {
  const raw = PropertiesService.getScriptProperties().getProperty('GALLERY');
  try { return raw ? JSON.parse(raw) : { open: false, key: '' }; } catch (err) { return { open: false, key: '' }; }
}

function list_(p) {
  checkListAccess_(p);
  const index = readIndex_();
  const afterSeq = Number(p.afterSeq || 0);
  let items = index.items;
  // The wall asks only for items newer than the last one it saw (saves data).
  // If the index was rebuilt, its "version" changes and the wall reloads fully.
  if (afterSeq > 0 && String(p.version || '') === index.version) {
    items = items.filter(function (it) { return it.seq > afterSeq; });
  }
  items = items.slice().sort(function (a, b) { return b.seq - a.seq; }); // newest first
  return {
    ok: true,
    version: index.version,
    maxSeq: index.seq,
    count: items.length,
    items: items.map(function (it) {
      return {
        id: it.id,
        guest: it.guest,
        caption: it.caption,
        timestamp: it.timestamp,
        type: it.type,
        mimeType: it.mimeType,
        seq: it.seq
      };
    })
  };
}

/* ------------------------------- upload ------------------------------- */

function upload_(p) {
  if (String(p.token || '') !== SECRET_TOKEN) {
    throw new Error('Unauthorized: the secret token does not match.');
  }
  const mimeType = String(p.mimeType || '').toLowerCase();
  if (!/^(image|video)\//.test(mimeType)) {
    throw new Error('Only photos and videos are accepted.');
  }
  const base64 = String(p.data || '').replace(/^data:[^,]*,/, '');
  if (!base64) throw new Error('No file data received.');

  const bytes = Utilities.base64Decode(base64);
  if (bytes.length > MAX_UPLOAD_MB * MB) {
    throw new Error('File is larger than ' + MAX_UPLOAD_MB + ' MB.');
  }

  const guest   = clean_(p.guest, 60) || 'Guest';
  const caption = clean_(p.caption, 280);
  const timestamp = new Date().toISOString();
  const type = mimeType.indexOf('video/') === 0 ? 'video' : 'image';

  const original = clean_(p.fileName, 80).replace(/[^\w.\-]+/g, '_') || type;
  const name = timestamp.replace(/[:.]/g, '-') + '_' + original;

  const folder = DriveApp.getFolderById(FOLDER_ID);
  const file = folder.createFile(Utilities.newBlob(bytes, mimeType, name));
  file.setDescription(JSON.stringify({ guest: guest, caption: caption, timestamp: timestamp }));

  let warning = '';
  try {
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (err) {
    warning = 'Saved, but could not make it public: ' + err.message;
  }

  const id = file.getId();
  let seq = 0;
  try {
    seq = addToIndex_({
      id: id, guest: guest, caption: caption, timestamp: timestamp,
      type: type, mimeType: mimeType
    });
  } catch (err) {
    // The photo IS saved in Drive. Never report failure here, or the phone
    // would retry and save a duplicate. Running rebuildIndex adds it to the wall.
    warning = 'Saved, but the wall list is busy: ' + err.message;
  }

  return {
    ok: true,
    fileId: id,
    seq: seq,
    type: type,
    thumbnailUrl: 'https://drive.google.com/thumbnail?id=' + id + '&sz=w600',
    viewUrl: 'https://drive.google.com/file/d/' + id + '/view',
    warning: warning
  };
}

function clean_(value, maxLen) {
  return String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/* ------------------------------- settings -------------------------------
 * Event wording, form options, wall timings and extra account URLs are
 * saved here by admin.html. Only your MAIN account (the first URL in
 * config.js) is used for settings.
 * -------------------------------------------------------------------- */

function getSettings_() {
  const raw = PropertiesService.getScriptProperties().getProperty('SETTINGS');
  let settings = {};
  try { settings = raw ? JSON.parse(raw) : {}; } catch (err) { settings = {}; }
  return { ok: true, settings: settings };
}

/* ------------------------------- admin ---------------------------------- */

const ADMIN_ACTIONS = {
  adminCheck: function () { return { ok: true }; },

  adminStatus: function () {
    const folder = DriveApp.getFolderById(FOLDER_ID);
    return Object.assign(status_(), {
      gallery: gallery_(),
      folderId: FOLDER_ID,
      folderName: folder.getName(),
      folderUrl: folder.getUrl()
    });
  },

  saveSettings: function (p) {
    const s = p.settings;
    if (!s || typeof s !== 'object' || Array.isArray(s)) throw new Error('Settings must be an object.');
    const text = JSON.stringify(s);
    if (text.length > 8500) throw new Error('Settings are too long (keep texts shorter).');
    PropertiesService.getScriptProperties().setProperty('SETTINGS', text);
    return { ok: true, savedAt: new Date().toISOString() };
  },

  // Turns the guest gallery on/off and sets its secret key (sent to every account)
  setGallery: function (p) {
    const key = String(p.key || '').trim();
    if (p.open && key.length < 8) throw new Error('The gallery key must be at least 8 characters.');
    PropertiesService.getScriptProperties().setProperty('GALLERY', JSON.stringify({ open: !!p.open, key: key }));
    return { ok: true, gallery: gallery_() };
  },

  // Moves photos to the Drive bin (recoverable for 30 days) and hides them from the wall
  delete: function (p) {
    const ids = Array.isArray(p.ids) ? p.ids.map(String) : [];
    if (!ids.length) throw new Error('No photos selected.');
    const lock = LockService.getScriptLock();
    lock.waitLock(300000);
    try {
      const index = readIndex_();
      const wanted = new Set(ids);
      let deleted = 0;
      index.items.forEach(function (it) {
        if (!wanted.has(it.id)) return;
        try { DriveApp.getFileById(it.id).setTrashed(true); } catch (err) { /* already gone */ }
        deleted++;
      });
      index.items = index.items.filter(function (it) { return !wanted.has(it.id); });
      index.version = String(Date.now()); // tells walls to reload their list
      writeIndex_(index);
      return { ok: true, deleted: deleted, remaining: index.items.length };
    } finally {
      lock.releaseLock();
    }
  },

  // Moves EVERY photo/video in this account's folder to the bin
  reset: function () {
    const lock = LockService.getScriptLock();
    lock.waitLock(300000);
    try {
      const files = DriveApp.getFolderById(FOLDER_ID).getFiles();
      let deleted = 0;
      while (files.hasNext()) {
        const f = files.next();
        if (f.getName() === INDEX_FILE_NAME) continue;
        f.setTrashed(true);
        deleted++;
      }
      writeIndex_({ version: String(Date.now()), seq: 0, items: [] });
      return { ok: true, deleted: deleted };
    } finally {
      lock.releaseLock();
    }
  },

  // Sends one file's bytes to admin.html so it can build a ZIP
  download: function (p) {
    const file = DriveApp.getFileById(String(p.id || ''));
    const parents = file.getParents();
    let inFolder = false;
    while (parents.hasNext()) { if (parents.next().getId() === FOLDER_ID) inFolder = true; }
    if (!inFolder) throw new Error('That file is not in the event folder.');
    const blob = file.getBlob();
    return {
      ok: true,
      name: file.getName(),
      mimeType: blob.getContentType(),
      data: Utilities.base64Encode(blob.getBytes())
    };
  }
};

function checkAdmin_(password) {
  if (ADMIN_PASSWORD.indexOf('change-me') === 0) {
    throw new Error('Set ADMIN_PASSWORD in Code.gs first (then deploy a new version).');
  }
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('admin_fails') || 0);
  if (fails >= 20) throw new Error('Too many wrong passwords. Wait 15 minutes and try again.');
  if (String(password || '') !== ADMIN_PASSWORD) {
    cache.put('admin_fails', String(fails + 1), 900);
    throw new Error('Wrong admin password.');
  }
}

/* ------------------------------ the index ------------------------------
 * Listing a Drive folder file-by-file is slow. Instead we keep one small
 * JSON file (_photo_index.json) in the folder with every upload's details,
 * so the wall can poll every 10 seconds cheaply.
 * -------------------------------------------------------------------- */

function indexFile_() {
  const props = PropertiesService.getScriptProperties();
  const cachedId = props.getProperty('INDEX_FILE_ID');
  if (cachedId) {
    try {
      const f = DriveApp.getFileById(cachedId);
      if (!f.isTrashed()) return f;
    } catch (err) { /* deleted — fall through and find/rebuild */ }
  }
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const found = folder.getFilesByName(INDEX_FILE_NAME);
  if (found.hasNext()) {
    const f = found.next();
    props.setProperty('INDEX_FILE_ID', f.getId());
    return f;
  }
  return null;
}

// A copy of the list is kept in Apps Script's fast cache (up to ~95 KB, about
// 400 photos), so most uploads and wall polls skip the slower Drive read.
const CACHE_KEY = 'photo_index_v1';

function readIndex_() {
  const cached = CacheService.getScriptCache().get(CACHE_KEY);
  if (cached) {
    try { return JSON.parse(cached); } catch (err) { /* fall through to Drive */ }
  }
  const f = indexFile_();
  if (!f) return rebuildIndex();
  try {
    const data = JSON.parse(f.getBlob().getDataAsString());
    if (data && Array.isArray(data.items)) { cacheIndex_(JSON.stringify(data)); return data; }
  } catch (err) { /* corrupted — rebuild below */ }
  return rebuildIndex();
}

function cacheIndex_(text) {
  const cache = CacheService.getScriptCache();
  if (text.length < 95000) cache.put(CACHE_KEY, text, 21600); // keep up to 6 hours
  else cache.remove(CACHE_KEY);
}

function writeIndex_(index) {
  const text = JSON.stringify(index);
  cacheIndex_(text);
  const f = indexFile_();
  if (f) {
    f.setContent(text);
  } else {
    const created = DriveApp.getFolderById(FOLDER_ID)
      .createFile(INDEX_FILE_NAME, text, MimeType.PLAIN_TEXT);
    PropertiesService.getScriptProperties().setProperty('INDEX_FILE_ID', created.getId());
  }
}

function addToIndex_(item) {
  const lock = LockService.getScriptLock();
  lock.waitLock(300000); // queue up to 5 min: guests uploading at once must not overwrite each other
  try {
    const index = readIndex_();
    index.seq = (index.seq || 0) + 1;
    item.seq = index.seq;
    index.items.push(item);
    writeIndex_(index);
    return item.seq;
  } finally {
    lock.releaseLock();
  }
}

/**
 * Rebuilds _photo_index.json by scanning the folder.
 * Run this from the editor (select "rebuildIndex" ▸ Run) after you delete
 * photos from Drive by hand, so they disappear from the wall.
 */
function rebuildIndex() {
  const folder = DriveApp.getFolderById(FOLDER_ID);
  const files = folder.getFiles();
  const items = [];
  while (files.hasNext()) {
    const f = files.next();
    const mime = f.getMimeType();
    if (f.getName() === INDEX_FILE_NAME || !/^(image|video)\//.test(mime)) continue;
    let meta = {};
    try { meta = JSON.parse(f.getDescription() || '{}'); } catch (err) { meta = {}; }
    items.push({
      id: f.getId(),
      guest: meta.guest || 'Guest',
      caption: meta.caption || '',
      timestamp: meta.timestamp || f.getDateCreated().toISOString(),
      type: mime.indexOf('video/') === 0 ? 'video' : 'image',
      mimeType: mime
    });
  }
  items.sort(function (a, b) { return a.timestamp < b.timestamp ? -1 : 1; });
  items.forEach(function (it, i) { it.seq = i + 1; });
  const index = { version: String(Date.now()), seq: items.length, items: items };
  writeIndex_(index);
  Logger.log('Index rebuilt with ' + items.length + ' photos/videos.');
  return index;
}

/**
 * STEP 1 helper — select "setup" in the toolbar and press ▶ Run once.
 * It asks Google for permission, checks your folder, and prints storage.
 */
function setup() {
  const folder = DriveApp.getFolderById(FOLDER_ID); // fails loudly if the ID is wrong
  readIndex_();
  const s = status_();
  Logger.log('✅ Folder found: "' + folder.getName() + '"');
  Logger.log('Free space: ' + (s.remainingBytes / 1024 / 1024 / 1024).toFixed(2) + ' GB of ' +
             (s.totalBytes / 1024 / 1024 / 1024).toFixed(2) + ' GB');
  Logger.log('Photos in folder: ' + s.photoCount);
  if (SECRET_TOKEN.indexOf('change-me') === 0) {
    Logger.log('⚠️ Remember to change SECRET_TOKEN to your own phrase.');
  }
  if (ADMIN_PASSWORD.indexOf('change-me') === 0) {
    Logger.log('⚠️ Remember to change ADMIN_PASSWORD to your own password.');
  }
}
