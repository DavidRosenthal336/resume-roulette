/* Resume Roulette — a private, on-device sorter for shidduch resumes.
   Every PDF and every note lives in this browser's own storage (IndexedDB).
   Nothing is ever uploaded anywhere: there is no server, no account, no sync. */

(function () {
  'use strict';

  // ---------------------------------------------------------------- piles ---
  var PILES = [
    { id: 'unsorted', label: 'Unsorted',                 color: 'var(--p-unsorted)', empty: 'Nothing waiting. Nice.' },
    { id: 'bashert',  label: 'Future Bashert',           color: 'var(--p-bashert)',  empty: 'The good ones land here.' },
    { id: 'possible', label: 'Possible',                 color: 'var(--p-possible)', empty: 'Worth a second look.' },
    { id: 'chesed',   label: 'Chesed Date Then Dump Them',color: 'var(--p-chesed)',  empty: 'Mitzvah pending.' },
    { id: 'no',       label: 'No',                       color: 'var(--p-no)',       empty: 'Empty for now.' },
    { id: 'fat',      label: 'Fat/Redhead',              color: 'var(--p-fat)',      empty: 'Empty for now.' }
  ];
  var pileById = {};
  PILES.forEach(function (p) { pileById[p.id] = p; });

  var $ = function (id) { return document.getElementById(id); };
  var state = { items: [], openId: null, undo: null, undoTimer: null };

  // ------------------------------------------------------------- database ---
  var DB_NAME = 'resume-roulette', STORE = 'resumes', db = null;

  function openDB() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        if (!req.result.objectStoreNames.contains(STORE)) {
          req.result.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function tx(mode, fn) {
    return new Promise(function (resolve, reject) {
      var t = db.transaction(STORE, mode), store = t.objectStore(STORE), out;
      out = fn(store);
      t.oncomplete = function () { resolve(out && out.result !== undefined ? out.result : out); };
      t.onerror = function () { reject(t.error); };
      t.onabort = function () { reject(t.error); };
    });
  }

  var dbPut = function (rec) { return tx('readwrite', function (s) { return s.put(rec); }); };
  var dbDelete = function (id) { return tx('readwrite', function (s) { return s.delete(id); }); };
  var dbAll = function () { return tx('readonly', function (s) { return s.getAll(); }); };

  // --------------------------------------------------------------- helpers ---
  function uid() {
    return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function prettyName(filename) {
    var n = String(filename || 'Resume').replace(/\.pdf$/i, '');
    n = n.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    return n || 'Resume';
  }

  function fmtDate(ms) {
    try {
      return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    } catch (e) { return ''; }
  }

  function fmtSize(bytes) {
    if (!bytes) return '';
    var kb = bytes / 1024;
    return kb < 1024 ? Math.round(kb) + ' KB' : (kb / 1024).toFixed(1) + ' MB';
  }

  function byPile(pileId) {
    return state.items
      .filter(function (r) { return r.pile === pileId; })
      .sort(function (a, b) { return b.addedAt - a.addedAt; });
  }

  function find(id) {
    for (var i = 0; i < state.items.length; i++) {
      if (state.items[i].id === id) return state.items[i];
    }
    return null;
  }

  function busy(on, text) {
    $('busyText').textContent = text || 'Working…';
    $('busy').hidden = !on;
  }

  // ----------------------------------------------------------------- toast ---
  function toast(msg, undoFn) {
    var el = $('toast'), btn = $('undoBtn');
    $('toastText').textContent = msg;
    btn.hidden = !undoFn;
    btn.onclick = function () {
      el.hidden = true;
      if (undoFn) undoFn();
    };
    el.hidden = false;
    clearTimeout(state.undoTimer);
    state.undoTimer = setTimeout(function () { el.hidden = true; }, 7000);
  }

  // ---------------------------------------------------------------- dialog ---
  function dialog(title, bodyHTML, actions) {
    $('dialogTitle').textContent = title;
    $('dialogBody').innerHTML = bodyHTML;
    var wrap = $('dialogActions');
    wrap.innerHTML = '';
    (actions || [{ label: 'Close' }]).forEach(function (a) {
      var b = document.createElement('button');
      b.className = 'btn' + (a.primary ? ' btn-primary' : '') + (a.danger ? ' btn-danger' : '');
      b.textContent = a.label;
      b.onclick = function () {
        closeDialog();
        if (a.onClick) a.onClick();
      };
      wrap.appendChild(b);
    });
    $('dialogScrim').hidden = false;
    $('dialog').hidden = false;
  }

  function closeDialog() {
    $('dialog').hidden = true;
    $('dialogScrim').hidden = true;
  }

  // ----------------------------------------------------------------- board ---
  function renderTabs() {
    var nav = $('laneTabs');
    nav.innerHTML = '';
    PILES.forEach(function (p, i) {
      var b = document.createElement('button');
      b.className = 'tab';
      b.type = 'button';
      b.innerHTML = '<span class="dot" style="background:' + p.color + '"></span>';
      b.appendChild(document.createTextNode(p.label));
      if (i === 0) b.setAttribute('aria-current', 'true');
      b.onclick = function () {
        var lane = document.querySelector('.lane[data-pile="' + p.id + '"]');
        if (lane) lane.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
        markTab(p.id);
      };
      b.dataset.pile = p.id;
      nav.appendChild(b);
    });
  }

  function markTab(pileId) {
    Array.prototype.forEach.call($('laneTabs').children, function (t) {
      if (t.dataset.pile === pileId) t.setAttribute('aria-current', 'true');
      else t.removeAttribute('aria-current');
    });
  }

  function cardEl(rec) {
    var pile = pileById[rec.pile] || PILES[0];
    var el = document.createElement('button');
    el.className = 'card';
    el.type = 'button';
    el.dataset.id = rec.id;
    el.style.borderLeftColor = pile.color;
    el.draggable = true;

    var name = document.createElement('div');
    name.className = 'card-name';
    name.textContent = rec.name;
    el.appendChild(name);

    var meta = document.createElement('div');
    meta.className = 'card-meta';
    meta.textContent = 'Added ' + fmtDate(rec.addedAt) + (rec.size ? ' · ' + fmtSize(rec.size) : '');
    el.appendChild(meta);

    if (rec.notes && rec.notes.trim()) {
      var note = document.createElement('div');
      note.className = 'card-note';
      note.textContent = rec.notes.trim();
      el.appendChild(note);
    }

    el.onclick = function () { openSheet(rec.id); };
    el.addEventListener('dragstart', function (e) {
      e.dataTransfer.setData('text/plain', rec.id);
      e.dataTransfer.effectAllowed = 'move';
      el.classList.add('dragging');
    });
    el.addEventListener('dragend', function () { el.classList.remove('dragging'); });
    return el;
  }

  function render(landedId) {
    var board = $('board');
    var scrollLeft = board.scrollLeft;
    board.innerHTML = '';

    PILES.forEach(function (p) {
      var lane = document.createElement('section');
      lane.className = 'lane';
      lane.dataset.pile = p.id;

      var head = document.createElement('div');
      head.className = 'lane-head';
      var sw = document.createElement('span');
      sw.className = 'lane-swatch';
      sw.style.background = p.color;
      var title = document.createElement('span');
      title.className = 'lane-title';
      title.textContent = p.label;
      head.appendChild(sw);
      head.appendChild(title);
      lane.appendChild(head);

      var body = document.createElement('div');
      body.className = 'lane-body';
      var items = byPile(p.id);
      if (!items.length) {
        var e = document.createElement('p');
        e.className = 'lane-empty';
        e.textContent = p.empty;
        body.appendChild(e);
      } else {
        items.forEach(function (rec) {
          var c = cardEl(rec);
          if (rec.id === landedId) c.classList.add('landed');
          body.appendChild(c);
        });
      }
      lane.appendChild(body);

      lane.addEventListener('dragover', function (ev) {
        ev.preventDefault();
        ev.dataTransfer.dropEffect = 'move';
        lane.classList.add('dragover');
      });
      lane.addEventListener('dragleave', function () { lane.classList.remove('dragover'); });
      lane.addEventListener('drop', function (ev) {
        ev.preventDefault();
        lane.classList.remove('dragover');
        var id = ev.dataTransfer.getData('text/plain');
        if (id && find(id)) moveTo(id, p.id);
      });

      board.appendChild(lane);
    });

    board.scrollLeft = scrollLeft;

    var isEmpty = state.items.length === 0;
    board.hidden = isEmpty;
    $('laneTabs').hidden = isEmpty;
    $('empty').hidden = !isEmpty;
    updateNag();
  }

  // Keep the tab bar in sync with whichever lane is showing.
  var scrollTick = null;
  $('board').addEventListener('scroll', function () {
    if (scrollTick) return;
    scrollTick = setTimeout(function () {
      scrollTick = null;
      var board = $('board'), best = null, bestDist = Infinity;
      Array.prototype.forEach.call(board.children, function (lane) {
        var d = Math.abs(lane.offsetLeft - board.scrollLeft - 14);
        if (d < bestDist) { bestDist = d; best = lane; }
      });
      if (best) markTab(best.dataset.pile);
    }, 90);
  });

  // ----------------------------------------------------------------- moves ---
  function moveTo(id, pileId) {
    var rec = find(id);
    if (!rec || rec.pile === pileId) { closeSheet(); return; }
    var from = rec.pile;
    rec.pile = pileId;
    dbPut(rec).catch(reportWriteError);
    closeSheet();
    render(id);
    toast('Moved to “' + pileById[pileId].label + '”', function () {
      var r = find(id);
      if (!r) return;
      r.pile = from;
      dbPut(r).catch(reportWriteError);
      render(id);
    });
  }

  function removeRecord(id) {
    var rec = find(id);
    if (!rec) return;
    var snapshot = rec;
    state.items = state.items.filter(function (r) { return r.id !== id; });
    dbDelete(id).catch(reportWriteError);
    closeSheet();
    render();
    toast('Deleted “' + snapshot.name + '”', function () {
      state.items.push(snapshot);
      dbPut(snapshot).catch(reportWriteError);
      render(snapshot.id);
    });
  }

  function reportWriteError(err) {
    console.error(err);
    dialog('Could not save',
      '<p>This device refused to save the change. That usually means the browser is out of storage space, or it is in Private Browsing mode.</p>' +
      '<p>Try deleting resumes you no longer need, or free up space on the device, then try again.</p>');
  }

  // ----------------------------------------------------------------- sheet ---
  function openSheet(id) {
    var rec = find(id);
    if (!rec) return;
    state.openId = id;

    $('sheetName').value = rec.name;
    $('sheetSub').textContent = rec.filename + ' · added ' + fmtDate(rec.addedAt) +
      (rec.size ? ' · ' + fmtSize(rec.size) : '');
    $('sheetNotes').value = rec.notes || '';

    var wrap = $('pileButtons');
    wrap.innerHTML = '';
    PILES.forEach(function (p) {
      var b = document.createElement('button');
      b.className = 'pile-btn';
      b.type = 'button';
      b.style.borderLeftColor = p.color;
      b.textContent = p.label;
      if (p.id === rec.pile) {
        b.setAttribute('aria-current', 'true');
        var c = document.createElement('span');
        c.className = 'check';
        c.textContent = '✓ here now';
        b.appendChild(c);
      }
      b.onclick = function () {
        saveSheetEdits();
        moveTo(rec.id, p.id);
      };
      wrap.appendChild(b);
    });

    $('sheetScrim').hidden = false;
    $('sheet').hidden = false;
  }

  function saveSheetEdits() {
    var rec = find(state.openId);
    if (!rec) return;
    var newName = $('sheetName').value.trim() || rec.filename;
    var newNotes = $('sheetNotes').value;
    if (newName === rec.name && newNotes === (rec.notes || '')) return;
    rec.name = newName;
    rec.notes = newNotes;
    dbPut(rec).catch(reportWriteError);
  }

  function closeSheet() {
    if (!$('sheet').hidden) saveSheetEdits();
    $('sheet').hidden = true;
    $('sheetScrim').hidden = true;
    state.openId = null;
    render();
  }

  // ---------------------------------------------------------------- import ---
  function addFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []).filter(function (f) {
      return /\.pdf$/i.test(f.name) || f.type === 'application/pdf';
    });
    if (!files.length) {
      dialog('Not a PDF', '<p>Only PDF files can be added. Resumes that arrive as Word documents or photos need to be saved as a PDF first.</p>');
      return;
    }
    busy(true, 'Adding ' + files.length + (files.length === 1 ? ' resume…' : ' resumes…'));

    var chain = Promise.resolve();
    files.forEach(function (f) {
      chain = chain.then(function () {
        var rec = {
          id: uid(),
          name: prettyName(f.name),
          filename: f.name,
          size: f.size,
          type: 'application/pdf',
          pile: 'unsorted',
          notes: '',
          addedAt: Date.now(),
          blob: f
        };
        return dbPut(rec).then(function () { state.items.push(rec); });
      });
    });

    chain.then(function () {
      busy(false);
      render();
      $('board').scrollLeft = 0;
      markTab('unsorted');
      toast(files.length === 1 ? 'Added 1 resume' : 'Added ' + files.length + ' resumes');
    }).catch(function (err) {
      busy(false);
      render();
      reportWriteError(err);
    });
  }

  // ---------------------------------------------------------------- viewer ---
  var pdfReady = false;
  if (window.pdfjsLib) {
    window.pdfjsLib.GlobalWorkerOptions.workerSrc =
      'vendor/pdf.worker.min.js';
    pdfReady = true;
  }

  var viewerURL = null;

  function openViewer(id) {
    var rec = find(id);
    if (!rec) return;
    $('viewerTitle').textContent = rec.name;
    $('viewerPages').textContent = '';
    $('toast').hidden = true;
    var pane = $('viewerPane');
    pane.innerHTML = '<p class="viewer-msg">Opening…</p>';
    $('viewer').hidden = false;

    if (viewerURL) { URL.revokeObjectURL(viewerURL); viewerURL = null; }

    if (!pdfReady) { fallbackOpen(rec, pane); return; }

    rec.blob.arrayBuffer().then(function (buf) {
      return window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
    }).then(function (pdf) {
      pane.innerHTML = '';
      $('viewerPages').textContent = pdf.numPages + (pdf.numPages === 1 ? ' page' : ' pages');
      var seq = Promise.resolve();
      for (var n = 1; n <= pdf.numPages; n++) {
        (function (pageNum) {
          seq = seq.then(function () { return renderPage(pdf, pageNum, pane); });
        })(n);
      }
      return seq;
    }).catch(function (err) {
      console.error(err);
      fallbackOpen(rec, pane);
    });
  }

  function renderPage(pdf, pageNum, pane) {
    return pdf.getPage(pageNum).then(function (page) {
      var available = Math.min(pane.clientWidth - 24, 900);
      var base = page.getViewport({ scale: 1 });
      var ratio = Math.min(window.devicePixelRatio || 1, 2);
      var viewport = page.getViewport({ scale: (available / base.width) * ratio });
      var canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      canvas.style.maxWidth = available + 'px';
      pane.appendChild(canvas);
      return page.render({ canvasContext: canvas.getContext('2d'), viewport: viewport }).promise;
    });
  }

  // If pdf.js is unavailable (offline, CDN blocked), hand the file to the OS.
  function fallbackOpen(rec, pane) {
    viewerURL = URL.createObjectURL(rec.blob);
    pane.innerHTML = '';
    var msg = document.createElement('p');
    msg.className = 'viewer-msg';
    msg.textContent = 'This resume could not be shown inside the app. ';
    var a = document.createElement('a');
    a.href = viewerURL;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = 'Open it in a new tab instead.';
    msg.appendChild(a);
    pane.appendChild(msg);
  }

  function closeViewer() {
    $('viewer').hidden = true;
    $('viewerPane').innerHTML = '';
    if (viewerURL) { URL.revokeObjectURL(viewerURL); viewerURL = null; }
  }

  // ---------------------------------------------------------------- backup ---
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result).split(',')[1] || ''); };
      fr.onerror = function () { reject(fr.error); };
      fr.readAsDataURL(blob);
    });
  }

  function base64ToBlob(b64, type) {
    var bin = atob(b64), len = bin.length, bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: type || 'application/pdf' });
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
    return 'downloaded';
  }

  // On an iPhone or iPad added to the home screen, a download link often does
  // nothing at all. The share sheet is the reliable way to get the file out, and
  // it lands the backup straight in Files or iCloud Drive.
  function deliverBackup(blob, filename) {
    var file = null;
    try { file = new File([blob], filename, { type: 'application/json' }); } catch (e) {}
    var shareable = file && navigator.share && navigator.canShare &&
                    navigator.canShare({ files: [file] });
    if (!shareable) return Promise.resolve(downloadBlob(blob, filename));
    return navigator.share({ files: [file], title: 'Resume Roulette backup' })
      .then(function () { return 'shared'; })
      .catch(function (err) {
        if (err && err.name === 'AbortError') return 'cancelled';
        return downloadBlob(blob, filename);
      });
  }

  function doBackup() {
    if (!state.items.length) {
      dialog('Nothing to back up', '<p>There are no resumes on this device yet.</p>');
      return;
    }
    busy(true, 'Building backup file…');
    var out = { app: 'resume-roulette', version: 1, savedAt: Date.now(), resumes: [] };
    var chain = Promise.resolve();
    state.items.forEach(function (rec) {
      chain = chain.then(function () {
        return blobToBase64(rec.blob).then(function (b64) {
          out.resumes.push({
            id: rec.id, name: rec.name, filename: rec.filename, size: rec.size,
            pile: rec.pile, notes: rec.notes || '', addedAt: rec.addedAt, data: b64
          });
        });
      });
    });

    chain.then(function () {
      var blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
      var d = new Date();
      var stamp = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' +
                  String(d.getDate()).padStart(2, '0');
      var filename = 'resume-roulette-backup-' + stamp + '.json';
      busy(false);
      return deliverBackup(blob, filename).then(function (how) {
        if (how === 'cancelled') { toast('Backup cancelled'); return; }
        localStorage.setItem('rr:lastBackup', String(Date.now()));
        updateNag();
        if (how === 'shared') {
          dialog('Backup ready to save',
            '<p>The share sheet has a file called <b>' + filename + '</b>. Choose <b>Save to Files</b> and put it in iCloud Drive \u2014 then it survives even if this device does not.</p>' +
            '<p>\u201cRestore from a backup\u201d reads that file back: every resume, pile and note returns exactly as it was.</p>');
        } else {
          dialog('Backup saved',
            '<p>A file called <b>' + filename + '</b> was downloaded. Move it somewhere safe \u2014 iCloud Drive, Files, or email it to yourself.</p>' +
            '<p>If this device is ever wiped or the browser clears its data, \u201cRestore from a backup\u201d brings every resume, pile and note back from that file.</p>');
        }
      });
    }).catch(function (err) {
      busy(false);
      console.error(err);
      dialog('Backup failed', '<p>The backup file could not be built on this device. If there are a great many large resumes, try deleting some you no longer need and back up again.</p>');
    });
  }

  function doRestore(file) {
    busy(true, 'Restoring…');
    file.text().then(function (text) {
      var data = JSON.parse(text);
      if (!data || data.app !== 'resume-roulette' || !Array.isArray(data.resumes)) {
        throw new Error('not a Resume Roulette backup');
      }
      var existing = {};
      state.items.forEach(function (r) { existing[r.id] = true; });
      var added = 0, chain = Promise.resolve();
      data.resumes.forEach(function (r) {
        if (existing[r.id]) return;
        chain = chain.then(function () {
          var rec = {
            id: r.id || uid(),
            name: r.name || prettyName(r.filename),
            filename: r.filename || 'resume.pdf',
            size: r.size || 0,
            type: 'application/pdf',
            pile: pileById[r.pile] ? r.pile : 'unsorted',
            notes: r.notes || '',
            addedAt: r.addedAt || Date.now(),
            blob: base64ToBlob(r.data, 'application/pdf')
          };
          return dbPut(rec).then(function () { state.items.push(rec); added++; });
        });
      });
      return chain.then(function () { return added; });
    }).then(function (added) {
      busy(false);
      render();
      dialog('Restored', '<p>' + added + (added === 1 ? ' resume was' : ' resumes were') +
        ' brought back from the backup file. Anything already on this device was left alone.</p>');
    }).catch(function (err) {
      busy(false);
      console.error(err);
      dialog('Could not restore',
        '<p>That file could not be read as a Resume Roulette backup. Make sure it is the <b>.json</b> file this app saved, not a PDF.</p>');
    });
  }

  // ------------------------------------------------------------ backup nag ---
  function updateNag() {
    var nag = $('backupNag');
    if (!state.items.length || sessionStorage.getItem('rr:nagOff') === '1') {
      nag.hidden = true;
      return;
    }
    var last = parseInt(localStorage.getItem('rr:lastBackup') || '0', 10);
    var days = last ? (Date.now() - last) / 86400000 : Infinity;
    if (!last && state.items.length >= 3) {
      $('backupNagText').textContent = 'These resumes live only on this device. Save a backup so a browser cleanup can’t lose them.';
      nag.hidden = false;
    } else if (last && days >= 14) {
      $('backupNagText').textContent = 'Last backup was ' + Math.floor(days) + ' days ago.';
      nag.hidden = false;
    } else {
      nag.hidden = true;
    }
  }

  // ------------------------------------------------------------------ menu ---
  function openMenu() {
    $('menuScrim').hidden = false;
    $('menu').hidden = false;
  }

  function closeMenu() {
    $('menu').hidden = true;
    $('menuScrim').hidden = true;
  }

  function showStats() {
    var rows = PILES.map(function (p) {
      var n = byPile(p.id).length;
      return '<div class="row"><span>' + p.label + '</span><b>' + n + '</b></div>';
    }).join('');
    dialog('What’s in each pile',
      rows + '<div class="row"><span><b>Total</b></span><b>' + state.items.length + '</b></div>');
  }

  function showHelp() {
    dialog('How this works',
      '<p><b>Keep it handy.</b> In Safari, tap the share button and choose <b>Add to Home Screen</b>. It then opens like an app, with its own icon, and the board is exactly where you left it.</p>' +
      '<p><b>Adding.</b> Tap “Add resumes” and pick PDFs from Files, iCloud Drive, or an email attachment you saved. You can add many at once. They land in <b>Unsorted</b>.</p>' +
      '<p><b>Sorting.</b> Tap a card, then tap the pile you want. Swipe sideways to move between piles. On a computer you can also drag a card across.</p>' +
      '<p><b>Renaming and notes.</b> Tap a card and type over the name at the top, or jot anything in the Notes box. Notes show on the card so you see them at a glance.</p>' +
      '<p><b>Undo.</b> After a move or a delete, the black bar at the bottom has an Undo button for a few seconds.</p>' +
      '<p><b>Privacy.</b> Every resume stays on this device, inside this browser. Nothing is uploaded and nobody else can see it — not even from the same link on another device.</p>' +
      '<p><b>Backups matter.</b> Because nothing is on a server, clearing the browser’s data would erase everything, and iPhones and iPads clear unused websites after a few weeks. Every so often use <b>Save a backup file</b>, then <b>Save to Files</b> into iCloud Drive. Restoring from it brings back every resume, pile and note.</p>');
  }

  // --------------------------------------------------------------- wire-up ---
  $('addBtn').onclick = function () { $('fileInput').click(); };
  $('emptyAddBtn').onclick = function () { $('fileInput').click(); };
  $('fileInput').onchange = function (e) {
    addFiles(e.target.files);
    e.target.value = '';
  };

  $('menuBtn').onclick = openMenu;
  $('menuScrim').onclick = closeMenu;
  $('backupBtn').onclick = function () { closeMenu(); doBackup(); };
  $('statsBtn').onclick = function () { closeMenu(); showStats(); };
  $('helpBtn').onclick = function () { closeMenu(); showHelp(); };
  $('restoreBtn').onclick = function () { closeMenu(); $('restoreInput').click(); };
  $('restoreInput').onchange = function (e) {
    if (e.target.files && e.target.files[0]) doRestore(e.target.files[0]);
    e.target.value = '';
  };

  $('nagBackupBtn').onclick = doBackup;
  $('nagDismissBtn').onclick = function () {
    sessionStorage.setItem('rr:nagOff', '1');
    updateNag();
  };

  $('sheetClose').onclick = closeSheet;
  $('sheetScrim').onclick = closeSheet;
  $('openPdfBtn').onclick = function () {
    saveSheetEdits();
    if (state.openId) openViewer(state.openId);
  };
  $('viewerClose').onclick = closeViewer;

  $('deleteBtn').onclick = function () {
    var rec = find(state.openId);
    if (!rec) return;
    var id = rec.id;
    dialog('Delete this resume?',
      '<p>“' + rec.name.replace(/[<>&]/g, '') + '” and its notes will be removed from this device. You can undo it right afterwards, but not later.</p>',
      [{ label: 'Keep it' }, { label: 'Delete', danger: true, onClick: function () { removeRecord(id); } }]);
  };

  $('dialogScrim').onclick = closeDialog;

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('viewer').hidden) closeViewer();
    else if (!$('dialog').hidden) closeDialog();
    else if (!$('sheet').hidden) closeSheet();
    else if (!$('menu').hidden) closeMenu();
  });

  // Drop PDFs anywhere on the page (desktop convenience).
  ['dragover', 'drop'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (!e.dataTransfer || !e.dataTransfer.types) return;
      if (Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') === -1) return;
      e.preventDefault();
      if (type === 'drop') addFiles(e.dataTransfer.files);
    });
  });

  // ------------------------------------------------------------------ boot ---
  renderTabs();

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persisted().then(function (already) {
      if (!already) navigator.storage.persist();
    }).catch(function () {});
  }

  openDB().then(function (d) {
    db = d;
    return dbAll();
  }).then(function (rows) {
    state.items = (rows || []).map(function (r) {
      if (!pileById[r.pile]) r.pile = 'unsorted';
      return r;
    });
    render();
  }).catch(function (err) {
    console.error(err);
    $('empty').hidden = true;
    dialog('This browser can’t store the resumes',
      '<p>The app could not open its storage on this device. The usual cause is <b>Private Browsing</b> — open the link in a normal window instead.</p>' +
      '<p>If it keeps happening, check that this site is allowed to store data in the browser’s settings.</p>');
  });
})();
