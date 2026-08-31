# Resume Roulette

A private board for sorting shidduch resumes into piles. Built for one person, on one
device, with a phone and iPad in mind.

## How it works

Resumes arrive as PDFs. You add them to the board, tap a card to read the resume, jot
notes, and drop it into one of five piles:

| Pile | |
|---|---|
| Unsorted | where every new resume lands |
| Future Bashert | |
| Possible | |
| Chesed Date Then Dump Them | |
| No | |
| Fat/Redhead | |

Tap a card and tap a pile to move it. On a computer you can also drag cards between
columns. Every move and every delete can be undone from the black bar at the bottom.

## Privacy

There is no server, no account, and no login. Every PDF, name and note is stored in the
browser's own storage (IndexedDB) on the device that added it. Nothing is ever uploaded.
Opening the same link on a different device shows an empty board.

`pdf.js` is vendored into `public/vendor/` rather than loaded from a CDN, so the page
makes no outbound requests at all once it has loaded — and works offline.

## Backups matter

Because nothing lives on a server, clearing the browser's website data erases everything.
iOS also evicts storage for sites left unvisited for about seven days, so the app asks for
persistent storage and nags for a backup.

**Menu (⋯) → Save a backup file** writes one `.json` file holding every resume, pile and
note. Keep it in iCloud Drive or Files. **Restore from a backup** reads it back, skipping
anything already on the device.

## On the home screen

In Safari: share button → **Add to Home Screen**. It launches full-screen with its own
icon (`icon-180.png`, a six-colour wheel matching the piles) and is labelled *Resumes*.

Standalone mode is why backups go through the share sheet where one is available:
`<a download>` frequently does nothing in an iOS home-screen app, so `deliverBackup()`
prefers `navigator.share({files})` — which also drops the file straight into iCloud
Drive — and falls back to a download link everywhere else.

## Layout

```
public/
  index.html          markup and dialogs
  app.js              storage, board, viewer, backup — no framework, no build step
  styles.css
  vendor/pdf.min.js   pdf.js 3.11.174, vendored
  vendor/pdf.worker.min.js
  icon-180/192/512.png
  manifest.webmanifest
  robots.txt
vercel.json           static hosting config, noindex headers
```

## Running it locally

It is a static site — no build. Open `public/index.html` through any static server:

```
npm start
```

## Deploying

Any static host works; the site root is `public/`. It is deployed on Vercel from this
repository.
