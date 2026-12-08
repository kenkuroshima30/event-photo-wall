# 📸 Event Photo Wall — free QR uploader + live slideshow

Guests scan a QR code, upload photos/videos from their phones (no login), and the photos appear on a big screen. Storage is pooled across **5 free Google Drive accounts**.

```
 Guest phone ──► index.html ──┐                 ┌─► Google account 1 (Drive folder)
                              ├─ picks the ────►├─► Google account 2
 Projector  ──► wall.html ────┘  emptiest       ├─► Google account 3
                                 account        ├─► Google account 4
 Printer    ──► qr.html                         └─► Google account 5
 (website on GitHub Pages)                     (same Code.gs in each)
```

## What's in this folder

| File | What it does | Do you edit it? |
|---|---|---|
| `apps-script/Code.gs` | The "backend". You paste it into Google Apps Script, once per account. | 2 lines, inside Google |
| `config.js` | Event name, date, your 5 Web App links, token, optional PIN | **Yes** |
| `index.html` + `upload.js` | Guest upload page (what the QR code opens) | No |
| `wall.html` + `wall.js` | Live photo wall for the projector/TV (needs the admin password) | No |
| `qr.html` | Prints the QR code and table cards | No |
| `gallery.html` + `gallery.js` | Guest gallery of all photos — only via the secret link from admin, only while switched on | No |
| `admin.html` + `admin.js` | Password-protected admin: wording, form, wall, accounts, download/delete/reset | No |
| `jszip.min.js` | Free ZIP library for photo downloads (MIT licence) | No |
| `common.js` | Shared code that talks to Google | No |
| `qrcode.js` | Free QR code library (MIT licence, by Kazuhiko Arase) | No |

## Good to know before you start

- **Biggest file is 30 MB, not 45 MB.** Files travel to Google as text (base64), which makes them about 33% bigger, and a Google Web App request tops out at about 50 MB. So 30 MB is the safe maximum. Photos are shrunk on the phone first, so they're usually only 0.5–2 MB each. A 30 MB video is about 15–30 seconds of phone video.
- **The 15 GB per account is shared with Gmail and Google Photos.** Fresh, empty accounts give the most room. The site reads each account's real free space and skips any account with less than 500 MB left.
- **Progress bars are estimates.** Browsers can't report real upload progress to Google Apps Script without being blocked, so the bar estimates from file size and speed. "Done ✓" only shows when Google confirms the file is saved.
- **Videos show as a still picture on the wall** (with a ▶ badge). The full video is in your Drive folder.
- **Anyone can read `config.js` on a public website**, including the token. The token only stops random bots. Don't put anything private in it.
- Each account can handle about **30 uploads at the same moment**. With 5 accounts that's plenty for a party.

---

## STEP 1 — Set up the 5 Google accounts (about 5 minutes each)

Do steps 1.1 to 1.6 **once for each of your 5 accounts**.

> 💡 **Tip:** Google gets confused when several Google accounts are signed in in the same browser window. Use a separate **Chrome profile** for each account (click your profile picture at the top right of Chrome ▸ **Add**), or an **Incognito window** signed in to only one account.

### 1.1 Pick a secret token (only once)
Make up a long phrase with no spaces, e.g. `kenjohn-party-2026-blue-mango-71`. You'll use **the same** token in all 5 accounts and in `config.js`.

### 1.2 Create the Drive folder
1. Go to **drive.google.com**, signed in as account 1.
2. Click **+ New** ▸ **New folder**, name it `Event Uploads`, click **Create**.
3. Double-click the folder to open it.
4. Look at the address bar. It looks like
   `https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz`
   The part after `/folders/` is the **folder ID**. Copy it.

### 1.3 Create the script
1. Go to **script.google.com** (same account) and click **+ New project**.
2. Click **Untitled project** at the top and rename it `Event Photo Wall`.
3. In the editor, delete everything in `Code.gs`.
4. Open `apps-script/Code.gs` from this folder, copy all of it, and paste it in.
5. Change the three lines at the top:
   ```js
   const FOLDER_ID      = '1AbCdEfGhIjKlMnOpQrStUvWxYz';      // your folder ID from 1.2
   const SECRET_TOKEN   = 'kenjohn-party-2026-blue-mango-71'; // your token from 1.1
   const ADMIN_PASSWORD = 'a-password-only-you-know';         // for admin.html (same in every account)
   ```
   Keep the quote marks `' '`.
6. Press **Ctrl+S** (Mac: **Cmd+S**) to save.

### 1.4 Give the script permission (run `setup` once)
1. In the toolbar, the drop-down next to **▷ Run** shows a function name. Choose **`setup`**.
2. Click **▷ Run**.
3. A box says *Authorization required*. Click **Review permissions** and choose your account.
4. Google shows *"Google hasn't verified this app"*. That's normal, because it's your own script. Click **Advanced** ▸ **Go to Event Photo Wall (unsafe)** ▸ **Allow**.
5. At the bottom, the **Execution log** should show `✅ Folder found: "Event Uploads"` and your free space.
   If it shows an error about the folder, check `FOLDER_ID`.

### 1.5 Publish it as a Web App
1. At the top right, click **Deploy** ▸ **New deployment**.
2. Click the **⚙ gear** next to "Select type" and choose **Web app**.
3. Fill in:
   - **Description:** `v1`
   - **Execute as:** **Me** (your email)
   - **Who has access:** **Anyone** ← important. *Not* "Anyone with Google account".
4. Click **Deploy** (click **Authorize access** again if it asks).
5. Copy the **Web app URL**. It looks like `https://script.google.com/macros/s/AKfy...xyz/exec`.
   Paste it into a notes file as "Account 1".

### 1.6 Test it
Paste your URL into a new browser tab with `?action=status` added at the end:
```
https://script.google.com/macros/s/AKfy...xyz/exec?action=status
```
You should see something like:
```json
{"ok":true,"totalBytes":16106127360,"usedBytes":...,"remainingBytes":...,"photoCount":0,...}
```
✅ Account 1 is done. **Repeat 1.2–1.6 for accounts 2, 3, 4 and 5.**

> 🔁 **If you change `Code.gs` later:** saving isn't enough. Go to **Deploy ▸ Manage deployments ▸ ✏️ (pencil) ▸ Version: New version ▸ Deploy**. The URL stays the same.

---

## STEP 2 — Fill in `config.js`

Open `config.js` in any text editor (Notepad, TextEdit, or VS Code) and fill in:

```js
eventTitle: "Ken & Friends Christmas Party",
eventSubtitle: "Saturday, 20 December 2026",
endpoints: [
  "https://script.google.com/macros/s/AKfy...111/exec",
  "https://script.google.com/macros/s/AKfy...222/exec",
  "https://script.google.com/macros/s/AKfy...333/exec",
  "https://script.google.com/macros/s/AKfy...444/exec",
  "https://script.google.com/macros/s/AKfy...555/exec",
],
secretToken: "kenjohn-party-2026-blue-mango-71",   // same as in Code.gs
```
Everything else (wording, form options, wall PIN, extra Google accounts) is edited on **admin.html**. See the System Admin & Admin Guide.
Keep every quote mark and comma. Save the file.

---

## STEP 3 — Put the website online for free (about 3 minutes)

### Option A: GitHub Pages (recommended)
1. Create a free account at **github.com** and sign in.
2. Click **+** (top right) ▸ **New repository**. Name it `event-photo-wall`, choose **Public**, and click **Create repository**.
3. On the next page, click the link **"uploading an existing file"**.
4. Open this project folder on your computer, select **all the files inside it** (not the folder itself), and drag them into the browser. The `apps-script` folder can come too; it does no harm.
5. Scroll down and click **Commit changes**.
6. Go to **Settings** (tab at the top) ▸ **Pages** (left menu).
7. Under **Build and deployment ▸ Source**, choose **Deploy from a branch**. Set the branch to **main** and the folder to **/ (root)**, then click **Save**.
8. Wait 1–2 minutes and refresh. Your site's address appears at the top:
   `https://YOUR-USERNAME.github.io/event-photo-wall/`

To change `config.js` later, click it in your repository, click the ✏️ pencil, edit, then click **Commit changes**. The site updates in about a minute.

### Option B: Vercel
1. Do steps 1–5 above so the files are on GitHub.
2. Go to **vercel.com** ▸ **Sign up with GitHub**.
3. Click **Add New… ▸ Project**, then **Import** your `event-photo-wall` repository.
4. For **Framework Preset**, choose **Other**. Click **Deploy**.
5. You get an address like `https://event-photo-wall.vercel.app`.

Your three pages:
- Guests: `https://YOUR-SITE/` (this is `index.html`)
- Projector: `https://YOUR-SITE/wall.html`
- Printing: `https://YOUR-SITE/qr.html`

---

## STEP 4 — Test everything

1. **Upload:** on your phone, open `https://YOUR-SITE/`, tap **Select Photos / Videos**, pick 2–3 photos, type a name, and tap **Upload**. Wait for **Done ✓** on each one.
2. **Check Drive:** open the `Event Uploads` folder in one of your accounts. Your photo is there, plus a small `_photo_index.json` file (that's the list the wall reads, so don't delete it). Right-click the photo ▸ **File information ▸ Details** to see the guest name in its description.
   Uploads are spread over the accounts, so check others if the first folder is empty.
3. **Wall:** on a laptop, open `https://YOUR-SITE/wall.html` and sign in with the admin password. The top right should say `5/5 accounts online · N photos`, and your photos should start showing.
4. **Live test:** keep the wall open and upload one more photo from your phone. Within about 10 seconds a **"📸 New photo from …"** banner appears and the photo shows with a **✨ JUST IN** tag.
5. **QR:** open `qr.html`, check the link under the QR code is your upload page, then scan the preview with your phone camera to make sure it opens. Print the **A5 card** or the **table tent**.

### Using the wall on the day
- Move the mouse to show the control bar (it hides after 3 seconds).
- Keyboard: **S** spotlight · **G** shuffle grid · **N** newest · **Space** shuffle now · **F** full screen · **Q** show/hide QR.
- Turn off sleep on the laptop, keep it plugged in, and press **F** for full screen.

### Removing a photo
Move it to the bin in that Drive folder, then in that account's Apps Script editor choose **`rebuildIndex`** ▸ **▷ Run**. It disappears from the wall within about 5 minutes (refresh the wall to remove it right away).

---

## Troubleshooting

| What you see | Fix |
|---|---|
| Wall says `0/5 accounts online` | Check the URLs in `config.js` end in `/exec`, and that each deployment's access is **Anyone**. |
| `Not a valid Web App reply` | The deployment's access isn't "Anyone", or the URL is wrong. Redo step 1.5. |
| `Unauthorized: the secret token does not match` | `secretToken` in `config.js` and `SECRET_TOKEN` in `Code.gs` must be exactly the same. If you changed `Code.gs`, make a **New version** (see 🔁 above). |
| `Authorization required` or a "Sorry, unable to open the file" page | Sign out of other Google accounts, or use a separate Chrome profile, then run `setup` again. |
| Photo uploaded but shows a blank tile | Google takes a few seconds to make thumbnails (longer for videos). The wall tries again automatically. |
| A video says "Too big" | Trim it on the phone, or send a shorter clip. The limit is 30 MB. |
| You changed `config.js` but nothing changed | Wait a minute, then hard-refresh (Ctrl+Shift+R). |
