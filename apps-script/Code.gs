/**
 * EVENT PHOTO WALL — Google Apps Script backend
 * ------------------------------------------------------------------
 * Paste this SAME file into the Apps Script editor of each of your
 * 5 Google accounts. Only the two lines in the CONFIG box change.
 *
 * Actions:
 *   GET  ?action=status            -> storage numbers + photo count
 *   GET  ?action=list[&afterSeq=N] -> photos/videos, newest first
 *   POST {"action":"upload", ...}  -> saves one photo/video
 *
 * Why no CORS errors: the website sends POSTs as "text/plain", which
 * browsers treat as a "simple" request (no pre-flight check). Google
 * then answers from googleusercontent.com with
 * "Access-Control-Allow-Origin: *", so any website may read the reply.
 */

// ===================== CONFIG — EDIT THESE 2 LINES =====================
const FOLDER_ID    = 'PASTE_YOUR_DRIVE_FOLDER_ID_HERE';
const SECRET_TOKEN = 'change-me-to-a-long-random-phrase'; // same in all 5 accounts + config.js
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

function list_(p) {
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
  const seq = addToIndex_({
    id: id, guest: guest, caption: caption, timestamp: timestamp,
    type: type, mimeType: mimeType
  });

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

function readIndex_() {
  const f = indexFile_();
  if (!f) return rebuildIndex();
  try {
    const data = JSON.parse(f.getBlob().getDataAsString());
    if (data && Array.isArray(data.items)) return data;
  } catch (err) { /* corrupted — rebuild below */ }
  return rebuildIndex();
}

function writeIndex_(index) {
  const text = JSON.stringify(index);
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
  lock.waitLock(30000); // two guests uploading at once must not overwrite each other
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
}
