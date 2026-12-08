/* ================================================================
 *  EVENT SETTINGS — this is the only file you normally edit.
 *  Keep the quotes "..." and the commas at the end of each line.
 * ================================================================ */
window.EVENT_CONFIG = {
  // Shown at the top of the upload page, the wall and the QR card
  eventTitle: "HFW Thanksgiving 2026",
  eventSubtitle: "Saturday, 20 December 2026",

  // Paste your 5 Apps Script Web App URLs here (each ends in /exec).
  // You can start with fewer — empty or placeholder lines are ignored.
  endpoints: [
    "https://script.google.com/macros/s/AKfycbwZb8HIIWeRPG-MNKYmohP70YZyLsejFDVW__HH-VLRYcAis_j5rB5YV28dbFaTLwD10A/exec",
    "PASTE_WEB_APP_URL_2_HERE",
    "PASTE_WEB_APP_URL_3_HERE",
    "PASTE_WEB_APP_URL_4_HERE",
    "PASTE_WEB_APP_URL_5_HERE",
  ],

  // Must be EXACTLY the same as SECRET_TOKEN in Code.gs (all 5 accounts).
  // Note: anyone can read this file, so it only stops random bots.
  secretToken: "ken-party-2026-blue-mango-71",

  // Optional: a PIN that must be typed before the wall's buttons work.
  // Leave as "" for no PIN.
  adminPin: "",

  // Optional: full link to your upload page for the QR codes.
  // Leave "" to work it out automatically from where the site is hosted.
  uploadPageUrl: "",

  /* ---------- advanced (fine to leave as they are) ---------- */
  maxUploadMB: 30,        // biggest single file; must match MAX_UPLOAD_MB in Code.gs
  minFreeMB: 500,         // skip a Google account with less free space than this
  maxImageSide: 2560,     // phone photos are shrunk so the longest side is at most this
  jpegQuality: 0.85,      // 0.85 = 85% JPEG quality
  parallelUploads: 2,     // files uploaded at the same time from one phone

  pollSeconds: 10,        // how often the wall checks for new photos
  spotlightSeconds: 6,    // time each photo stays up in Spotlight mode
  gridShuffleSeconds: 20, // how often the grid reshuffles
  gridMaxTiles: 40,       // most photos shown at once in grid modes
  defaultWallMode: "spotlight", // "spotlight", "grid" or "newest"
};
