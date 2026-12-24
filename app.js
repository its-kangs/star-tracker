/* ------------------------------------------------------------------
   app.js: connects everything. It draws the page, listens for taps
   and clicks, and uses Store (saving), Search, Shelves, Pet and Cloud
   (sign-in and the online copy of your library).
------------------------------------------------------------------- */
(() => {
  const $ = s => document.querySelector(s);
  const esc = Shelves.esc;
  const fmtDate = d => new Date(d + 'T00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const books = () => Store.books();
  const STATUS_NAME = { tbr: 'to be read', reading: 'reading now', finished: 'finished' };

  let genre = Store.genre();
  let lastWidth = 0;   /* width the shelves were last laid out at */
  let drawn = false;   /* false while we wait to hear whether you are signed in */

  /* ---------- small helpers ---------- */
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('on'), 4200);
  }
  const saveWarning = saved => { if (!saved) toast("Couldn't save. Your browser's storage is full or blocked. Use Export to keep a backup."); };

  function applyTheme(g) {
    const t = GENRES[g].theme, s = document.documentElement.style;
    s.setProperty('--from', t.from); s.setProperty('--to', t.to); s.setProperty('--accent', t.accent);
  }

  /* ---------- drawing the page ---------- */
  function renderGenres() {
    $('#genres').innerHTML = Object.entries(GENRES).map(([k, g]) =>
      `<button class="chip" data-genre="${k}" aria-pressed="${k === genre}">${esc(g.label)}</button>`).join('') +
      '<button class="chip add" id="addGenre" type="button">+ Genre</button>';
  }

  function renderShelf(fade) {
    const el = $('#rows');
    const n = Shelves.render(el, genre, books(), { sort: Store.sort() });
    $('#genreTitle').textContent = GENRES[genre].label;
    $('#genreCount').textContent = `${n} finished`;
    $('#welcome').hidden = books().length > 0;
    $('#rmGenre').hidden = !GENRES[genre].custom;
    $('#rmGenre').textContent = 'Remove this genre';
    lastWidth = el.clientWidth;
    if (fade) { el.classList.remove('fade'); void el.offsetWidth; el.classList.add('fade'); }
  }

  function renderReading() {
    const list = books().filter(b => b.status === 'reading' || b.rereading);
    $('#reading').innerHTML = list.length
      ? list.map(b => `<button class="cu" data-id="${b.id}"><b>${esc(b.title)}</b><small>${esc(b.author)}</small>
          <span class="bar" role="progressbar" aria-valuenow="${b.progress}" aria-valuemin="0" aria-valuemax="100"><i style="width:${b.progress}%"></i></span>
          <small>${b.rereading ? 'Re-reading &middot; ' : ''}${b.progress}% read</small></button>`).join('')
      : '<p class="note">Nothing in progress. Start a book from the pile.</p>';
  }

  function renderPile() {
    const list = books().filter(b => b.status === 'tbr');
    $('#tbr').innerHTML = list.length
      ? list.map((b, i) => {
          const h = Shelves.hash(b.title);
          return `<button class="tb" data-id="${b.id}" style="width:${160 + h % 90}px;background:${Shelves.COLORS[h % Shelves.COLORS.length]};transform:translateX(${(i % 4) * 7}px) rotate(${(i % 3 - 1) * 1.2}deg)">${esc(b.title)}</button>`;
        }).join('')
      : '<p class="note">The pile is empty. Search a title above to add one.</p>';
    $('#pickResult').innerHTML = '';
  }

  function renderSamples() {
    $('#samples').hidden = !Store.hasSamples();
  }

  function renderAll(fade) {
    drawn = true;
    renderGenres(); renderShelf(fade); renderReading(); renderPile(); renderSamples(); renderAccount();
  }

  /* ---------- switching genre ---------- */
  function setGenre(g) {
    if (g === genre) return;
    genre = g;
    Store.setGenre(g);
    applyTheme(g);
    renderGenres();
    renderShelf(true);
    Pet.setGenre(g);
  }

  /* After the library is swapped (signing in or out), redraw everything from the start. */
  function resetView() {
    genre = Store.genre();
    applyTheme(genre);
    $('#arrange').value = Store.sort();
    renderAll(true);
    Pet.setGenre(genre);
  }

  /* ---------- the add / edit dialog ---------- */
  function readSpine(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const w = im.naturalWidth, h = im.naturalHeight;
        const rotate = w > h * 1.2;                       /* spines are tall: turn wide photos upright */
        const s = Math.min(1, 320 / Math.max(w, h));
        const cw = Math.round((rotate ? h : w) * s), ch = Math.round((rotate ? w : h) * s);
        const c = document.createElement('canvas');
        c.width = cw; c.height = ch;
        const x = c.getContext('2d');
        if (rotate) { x.translate(cw, 0); x.rotate(Math.PI / 2); x.drawImage(im, 0, 0, Math.round(w * s), Math.round(h * s)); }
        else x.drawImage(im, 0, 0, cw, ch);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.8));
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
      im.src = url;
    });
  }

  /* existing = a saved book (edit) or null; draft = values to prefill (add) */
  function openDialog(existing, draft) {
    const b = existing || { title: '', author: '', genre, status: 'tbr', rating: 7, progress: 0, notes: '', cover: '', spine: '', reads: [], rereading: false, ...draft };
    let spine = b.spine, delArmed = false;
    const dlg = $('#dlg');
    const finished = existing && existing.status === 'finished';

    const history = existing && existing.reads.length
      ? `<p class="meta">Read ${existing.reads.length} time${existing.reads.length === 1 ? '' : 's'}</p>
         <ul class="reads">${existing.reads.map(r => `<li>${fmtDate(r.done)} &middot; ${r.rating}/10</li>`).join('')}</ul>` : '';

    const reread = !finished ? '' : existing.rereading
      ? `<div class="rr"><p class="note">You are re-reading this one. Move the progress slider as you go.</p>
           <button type="button" class="ghost" id="rrDone">Finished re-reading</button>
           <button type="button" class="ghost" id="rrStop">Stop re-reading</button></div>`
      : '<div class="rr"><button type="button" class="ghost" id="rrStart">Read it again</button></div>';

    dlg.innerHTML = `<form id="bf" novalidate>
      <div class="dh"><h3 id="dlgTitle">${existing ? 'Your book' : 'Add a book'}</h3><button type="button" class="ghost" id="dClose">Close</button></div>
      ${b.cover ? `<img class="cover" src="${esc(b.cover)}" alt="Cover of ${esc(b.title)}" onerror="this.remove()">` : ''}
      <label>Title<input id="fTitle" maxlength="160" autocomplete="off"></label>
      <label>Author<input id="fAuthor" maxlength="120" autocomplete="off"></label>
      <p class="err" id="fErr" role="alert" hidden></p>
      <div class="two">
        <label>Genre<select id="fGenre">${Object.entries(GENRES).map(([k, g]) => `<option value="${k}">${esc(g.label)}</option>`).join('')}</select></label>
        <label>Status<select id="fStatus"><option value="tbr">To be read</option><option value="reading">Reading now</option><option value="finished">Finished</option></select></label>
      </div>
      <label id="rRate">Rating: <output id="oRate"></output> / 10<input type="range" id="fRate" min="1" max="10" step="1"></label>
      <label id="rProg">Progress: <output id="oProg"></output>%<input type="range" id="fProg" min="0" max="100" step="5"></label>
      ${reread}
      <div class="photo">
        <span>Photo of the real spine (optional)</span>
        <div class="photo-row"><span id="spinePrev" class="prev"></span>
          <label class="ghost file">Choose photo<input type="file" id="fPhoto" accept="image/*" class="vh"></label>
          <button type="button" class="ghost" id="fPhotoDel">Remove</button></div>
        <small class="hint">Take it with the book standing up. It shows on the shelf instead of the generated spine.</small>
      </div>
      <label>Notes<textarea id="fNotes" rows="3" maxlength="4000" placeholder="Your thoughts..."></textarea></label>
      ${existing ? `<p class="meta">Added ${fmtDate(b.added)}</p>` : ''}${history}
      <div class="actions">${existing ? '<button type="button" class="ghost danger" id="fDel">Delete</button>' : '<span></span>'}<button type="submit" class="primary">Save</button></div>
    </form>`;

    const f = id => dlg.querySelector('#' + id);
    f('fTitle').value = b.title; f('fAuthor').value = b.author; f('fGenre').value = b.genre;
    f('fStatus').value = b.status; f('fRate').value = b.rating; f('fProg').value = b.progress; f('fNotes').value = b.notes;

    const sync = () => {
      f('rRate').hidden = f('fStatus').value !== 'finished';
      f('rProg').hidden = !(f('fStatus').value === 'reading' || (existing && existing.rereading));
      f('oRate').textContent = f('fRate').value;
      f('oProg').textContent = f('fProg').value;
      f('spinePrev').innerHTML = spine ? `<img src="${spine}" alt="Your spine photo">` : '';
      f('fPhotoDel').hidden = !spine;
    };
    sync();
    ['fStatus', 'fRate', 'fProg'].forEach(id => f(id).addEventListener('input', sync));

    /* Tell the reader straight away if this book is already in the library. */
    function showDuplicate(d) {
      f('fErr').innerHTML = `Already in your library: <b>${esc(d.title)}</b> (${esc(GENRES[d.genre].label)}, ${STATUS_NAME[d.status]}). <button type="button" class="ghost" id="fOpen">Open it</button>`;
      f('fErr').hidden = false;
      f('fOpen').onclick = () => { dlg.close(); openDialog(d); };
    }
    const checkDuplicate = () => {
      const d = Store.findDuplicate(f('fTitle').value, f('fAuthor').value, existing && existing.id);
      if (d) showDuplicate(d); else f('fErr').hidden = true;
    };
    f('fTitle').addEventListener('input', checkDuplicate);
    f('fAuthor').addEventListener('input', checkDuplicate);
    if (!existing) checkDuplicate();

    f('dClose').onclick = () => dlg.close();
    f('fPhoto').onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;
      try { spine = await readSpine(file); sync(); } catch (err) { toast(err.message); }
    };
    f('fPhotoDel').onclick = () => { spine = ''; f('fPhoto').value = ''; sync(); };

    if (existing) {
      f('fDel').onclick = () => {
        if (!delArmed) {                                   /* ask once before deleting */
          delArmed = true; f('fDel').textContent = 'Tap again to delete';
          setTimeout(() => { delArmed = false; if (f('fDel')) f('fDel').textContent = 'Delete'; }, 3000);
          return;
        }
        saveWarning(Store.remove(existing.id));
        dlg.close(); renderAll(true);
      };
    }

    /* Re-reading */
    if (f('rrStart')) f('rrStart').onclick = () => {
      saveWarning(Store.startReread(existing.id).saved);
      dlg.close(); renderAll(false); Pet.cheer('Back to an old favourite. Lovely.');
    };
    if (f('rrDone')) f('rrDone').onclick = () => {
      const res = Store.finishReread(existing.id, f('fRate').value);
      saveWarning(res.saved);
      dlg.close(); renderAll(true);
      if (res.book) Pet.cheer(`That is ${res.book.reads.length} reads of ${res.book.title}.`);
    };
    if (f('rrStop')) f('rrStop').onclick = () => {
      saveWarning(Store.stopReread(existing.id).saved);
      dlg.close(); renderAll(false);
    };

    f('bf').onsubmit = e => {
      e.preventDefault();
      const title = f('fTitle').value.trim();
      if (!title) { f('fErr').textContent = 'Enter a title.'; f('fErr').hidden = false; f('fTitle').focus(); return; }
      const data = {
        title, author: f('fAuthor').value, genre: f('fGenre').value, status: f('fStatus').value,
        rating: f('fRate').value, progress: f('fProg').value, notes: f('fNotes').value, cover: b.cover, spine
      };
      const res = existing ? Store.update(existing.id, data) : Store.add(data);
      if (res.duplicate) { showDuplicate(res.duplicate); return; }     /* the same book cannot be added twice */
      saveWarning(res.saved);
      dlg.close();
      afterSave(res.book, !existing);
    };

    dlg.showModal();
    f('fTitle').focus();
  }

  function afterSave(b, isNew) {
    const changed = b.status === 'finished' && b.genre !== genre;
    if (changed) setGenre(b.genre);
    renderAll(true);
    let msg;
    if (b.status === 'finished') {
      const row = ROWS.find(r => r.test(b.rating));
      msg = b.rating === 10 ? 'A 10 out of 10! Top shelf for that one.' : `Finished! It goes on the ${row.name.toLowerCase()}.`;
    } else if (b.status === 'reading') msg = 'Happy reading!';
    else msg = isNew ? 'Added to the pile.' : 'Saved.';
    Pet.cheer(msg);
  }

  /* ---------- adding a genre of your own ---------- */
  function openGenreDialog() {
    const dlg = $('#dlg');
    const builtIn = Object.entries(GENRES).filter(([, g]) => !g.custom);
    dlg.innerHTML = `<form id="gf" novalidate>
      <div class="dh"><h3 id="dlgTitle">Add a genre</h3><button type="button" class="ghost" id="dClose">Close</button></div>
      <label>Name<input id="gName" maxlength="24" autocomplete="off" placeholder="Cosy fantasy"></label>
      <p class="err" id="gErr" role="alert" hidden></p>
      <label>Carved shelf style<select id="gCarve">${builtIn.map(([k, g]) => `<option value="${k}">${esc(g.label)}</option>`).join('')}</select></label>
      <span id="gPrev" class="strip-prev" role="img" aria-label="Preview of the carved shelf edge"></span>
      <label>Creature<select id="gPet"><option value="">None</option>${Object.entries(CREATURES).map(([k, n]) => `<option value="${k}">${esc(n)}</option>`).join('')}</select></label>
      <label>Colour<input type="color" id="gColor"></label>
      <p class="hint">The page background and the highlights take this colour.</p>
      <div class="actions"><span></span><button type="submit" class="primary">Add genre</button></div>
    </form>`;
    const f = id => dlg.querySelector('#' + id);
    let petTouched = false, colorTouched = false;
    const preview = () => {
      const k = f('gCarve').value;
      f('gPrev').style.backgroundImage = `url(assets/strips/${k}-top.webp)`;
      if (!petTouched) f('gPet').value = k;
      if (!colorTouched) f('gColor').value = GENRES[k].theme.accent;
    };
    f('gCarve').value = 'classics';
    f('gCarve').addEventListener('input', preview);
    f('gPet').addEventListener('input', () => { petTouched = true; });
    f('gColor').addEventListener('input', () => { colorTouched = true; });
    f('gName').addEventListener('input', () => { f('gErr').hidden = true; });
    preview();
    f('dClose').onclick = () => dlg.close();
    f('gf').onsubmit = e => {
      e.preventDefault();
      const res = Store.addGenre({ label: f('gName').value, carving: f('gCarve').value, creature: f('gPet').value, accent: f('gColor').value });
      if (res.error) { f('gErr').textContent = res.error; f('gErr').hidden = false; f('gName').focus(); return; }
      dlg.close();
      renderGenres();
      setGenre(res.genre.key);
      renderAll(true);
      toast(`Added ${res.genre.label}. Its shelves are empty for now.`);
    };
    dlg.showModal();
    f('gName').focus();
  }

  let rmArmed = false;
  $('#rmGenre').addEventListener('click', () => {
    const btn = $('#rmGenre');
    if (!rmArmed) {
      rmArmed = true; btn.textContent = 'Tap again to remove';
      setTimeout(() => { rmArmed = false; btn.textContent = 'Remove this genre'; }, 3000);
      return;
    }
    rmArmed = false;
    const res = Store.removeGenre(genre);
    if (res.error) { btn.textContent = 'Remove this genre'; toast(res.error); return; }
    resetView();
    toast('Genre removed.');
  });

  /* ---------- search ---------- */
  let hits = [], searchCtrl = null, searchTimer;
  const hitsEl = $('#hits'), qEl = $('#q');

  function showHits(html) { hitsEl.innerHTML = html; hitsEl.hidden = false; qEl.setAttribute('aria-expanded', 'true'); }
  function hideHits() { hitsEl.hidden = true; qEl.setAttribute('aria-expanded', 'false'); }

  async function doSearch(q) {
    if (searchCtrl) searchCtrl.abort();
    searchCtrl = new AbortController();
    showHits('<p class="note">Searching...</p>');
    try {
      const { results, live } = await Search.run(q, searchCtrl.signal);
      hits = results;
      showHits(
        results.map((r, i) => {
          const have = Store.findDuplicate(r.title, r.author);
          return `<button class="hit${have ? ' have' : ''}" role="option" data-i="${i}"${have ? ` data-have="${have.id}"` : ''}>
          ${r.cover ? `<img src="${esc(r.cover)}" alt="" loading="lazy" onerror="this.remove()">` : '<span class="nocover"></span>'}
          <span><b>${esc(r.title)}${have ? '<span class="tag">On your shelf</span>' : ''}</b><small>${esc(r.author)}${r.genre && GENRES[r.genre] ? ' &middot; ' + esc(GENRES[r.genre].label) : ''}</small></span></button>`;
        }).join('') +
        `<button class="hit manual" data-i="-1">Add &ldquo;${esc(q)}&rdquo; myself</button>` +
        (live ? '' : '<p class="note">Live search is not reachable right now, so this is the built-in list.</p>'));
    } catch (e) { /* a newer search replaced this one */ }
  }

  qEl.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = qEl.value.trim();
    if (q.length < 2) { if (searchCtrl) searchCtrl.abort(); hideHits(); return; }
    searchTimer = setTimeout(() => doSearch(q), 300);
  });
  qEl.addEventListener('keydown', e => { if (e.key === 'Escape') hideHits(); });

  hitsEl.addEventListener('click', e => {
    const btn = e.target.closest('.hit');
    if (!btn) return;
    const i = Number(btn.dataset.i), q = qEl.value.trim();
    qEl.value = ''; hideHits();
    if (btn.dataset.have) {                                  /* already owned: open it instead of adding again */
      const have = Store.find(btn.dataset.have);
      if (have) { toast('Already in your library.'); openDialog(have); return; }
    }
    if (i < 0) {
      const have = Store.findDuplicate(q, '');
      if (have) { toast('Already in your library.'); openDialog(have); return; }
    }
    openDialog(null, i >= 0 ? { title: hits[i].title, author: hits[i].author, genre: hits[i].genre || genre, cover: hits[i].cover } : { title: q });
  });

  /* ---------- clicks everywhere else ---------- */
  document.addEventListener('click', e => {
    if (!e.target.closest('.search')) hideHits();

    if (e.target.closest('#addGenre')) { openGenreDialog(); return; }
    const chip = e.target.closest('.chip');
    if (chip) { setGenre(chip.dataset.genre); return; }

    if (e.target.closest('#signInBtn')) { openAuth('in'); return; }
    if (e.target.closest('#signOutBtn')) { signOut(false); return; }

    const bookBtn = e.target.closest('[data-id]');
    if (bookBtn && !bookBtn.closest('#dlg')) { const b = Store.find(bookBtn.dataset.id); if (b) openDialog(b); return; }

    const start = e.target.closest('[data-start]');
    if (start) {
      saveWarning(Store.update(start.dataset.start, { status: 'reading', progress: 0 }).saved);
      renderAll(false); Pet.cheer('Happy reading!');
    }
  });

  $('#pick').addEventListener('click', () => {
    const list = books().filter(b => b.status === 'tbr');
    $('#pickResult').innerHTML = list.length
      ? (b => `Try <b>${esc(b.title)}</b> next. <button class="ghost" data-start="${b.id}">Start reading</button>`)(list[Math.floor(Math.random() * list.length)])
      : 'Your pile is empty.';
  });

  $('#dlg').addEventListener('click', e => { if (e.target === $('#dlg')) $('#dlg').close(); });   /* click outside to close */

  /* ---------- footer: samples, export, import ---------- */
  $('#clearSamples').addEventListener('click', () => { saveWarning(Store.clearSamples()); renderAll(true); });

  $('#export').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([Store.exportJSON()], { type: 'application/json' }));
    a.download = 'my-library.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  /* Import asks first (inside the page), because it replaces your current books. */
  let pendingImport = null;
  $('#importFile').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text), list = Array.isArray(data) ? data : data.books;
      if (!Array.isArray(list) || !list.length) throw new Error();
      pendingImport = { text, count: list.length };
    } catch (err) { toast('That file could not be read.'); return; }
    const ask = $('#importAsk');
    ask.innerHTML = `Replace your ${books().length} books with the ${pendingImport.count} in this file? ` +
      '<button class="ghost" id="impYes" type="button">Replace</button> <button class="ghost" id="impNo" type="button">Cancel</button>';
    ask.hidden = false;
  });

  $('#importAsk').addEventListener('click', e => {
    const id = e.target.id;
    if (id !== 'impYes' && id !== 'impNo') return;
    $('#importAsk').hidden = true;
    if (id === 'impNo' || !pendingImport) { pendingImport = null; return; }
    try {
      const { count, skipped, saved } = Store.importJSON(pendingImport.text);
      saveWarning(saved);
      resetView();
      toast(`Imported ${count} books.` + (skipped ? ` ${skipped} repeat${skipped === 1 ? '' : 's'} skipped.` : ''));
    } catch (err) { toast(err.message || 'That file could not be read.'); }
    pendingImport = null;
  });

  /* ---------- arrange by, and re-flowing the shelves when the window changes ---------- */
  const arrange = $('#arrange');
  arrange.innerHTML = SORT_MODES.map(m => `<option value="${m.key}">${m.label}</option>`).join('');
  arrange.value = Store.sort();
  arrange.addEventListener('change', () => { Store.setSort(arrange.value); renderShelf(true); });

  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (drawn && Math.abs($('#rows').clientWidth - lastWidth) > 24) renderShelf(false); }, 200);
  });

  /* ---------- your account (only when sign-in is switched on in js/config.js) ---------- */
  function renderAccount() {
    const el = $('#account'), note = $('#saveNote');
    if (!Cloud.enabled()) { el.hidden = true; return; }
    const u = Cloud.user(), st = Cloud.status();
    if (st === 'unavailable') {
      el.innerHTML = '<span class="sync">Sign-in is unavailable right now</span>';
    } else if (!u) {
      el.innerHTML = '<button class="ghost" id="signInBtn" type="button">Sign in</button>';
      note.textContent = 'Your books are saved in this browser only. Sign in to keep them online, on every device.';
    } else {
      const label = { syncing: 'Saving...', synced: 'Saved online', offline: 'Not saved online yet. Trying again soon.' }[st] || '';
      el.innerHTML = `<span class="who" title="${esc(u.email)}">${esc(u.email)}</span><span class="sync" role="status">${label}</span>` +
        '<button class="ghost" id="signOutBtn" type="button">Sign out</button>';
      note.textContent = 'Your books are saved to your account and on this device. Export a backup now and then.';
    }
    el.hidden = false;
  }

  function askBanner(html) { const a = $('#accountAsk'); a.innerHTML = html; a.hidden = false; }

  async function signOut(force) {
    $('#accountAsk').hidden = true;
    const r = await Cloud.signOut(force);
    if (r.unsynced) {
      askBanner('Some changes have not reached your account yet. If you sign out now they will be lost. ' +
        '<button class="ghost" id="soForce" type="button">Sign out anyway</button><button class="ghost" id="soStay" type="button">Stay signed in</button>');
    }
  }

  $('#accountAsk').addEventListener('click', e => {
    const id = e.target.id;
    if (!id) return;
    const ask = $('#accountAsk');
    if (id === 'soForce') { ask.hidden = true; signOut(true); }
    else if (id === 'soStay') { ask.hidden = true; Cloud.syncNow(); }
    else if (id === 'gYes' || id === 'gNo') {
      ask.hidden = true;
      const added = Cloud.answerGuestOffer(id === 'gYes');
      if (id === 'gYes') { renderAll(true); toast(added ? `Added ${added} book${added === 1 ? '' : 's'} to your account.` : 'Those books were already in your account.'); }
    }
  });

  /* The sign-in / create-account dialog. */
  function openAuth(mode) {
    const dlg = $('#dlg'), up = mode === 'up';
    dlg.innerHTML = `<form id="af" novalidate>
      <div class="dh"><h3 id="dlgTitle">${up ? 'Create account' : 'Sign in'}</h3><button type="button" class="ghost" id="dClose">Close</button></div>
      <label>Email<input id="aEmail" type="email" autocomplete="email" inputmode="email"></label>
      <label>Password<input id="aPass" type="password" autocomplete="${up ? 'new-password' : 'current-password'}"></label>
      ${up ? '<p class="hint">At least 8 characters.</p>' : '<p class="hint"><button type="button" class="linkbtn" id="aForgot">Forgot your password?</button></p>'}
      <p class="err" id="aMsg" role="alert" hidden></p>
      <div class="actions"><button type="button" class="ghost" id="aSwitch">${up ? 'I have an account' : 'Create an account'}</button>
        <button type="submit" class="primary" id="aGo">${up ? 'Create account' : 'Sign in'}</button></div>
    </form>`;
    const f = id => dlg.querySelector('#' + id);
    const say = (text, good) => { f('aMsg').textContent = text; f('aMsg').className = good ? 'ok' : 'err'; f('aMsg').hidden = false; };
    const goodEmail = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
    f('dClose').onclick = () => dlg.close();
    f('aSwitch').onclick = () => openAuth(up ? 'in' : 'up');
    if (f('aForgot')) f('aForgot').onclick = async () => {
      const email = f('aEmail').value.trim();
      if (!goodEmail(email)) { say('Type your email above first.'); return; }
      const r = await Cloud.resetPassword(email);
      say(r.error || 'If that email has an account, a link to choose a new password is on its way.', !r.error);
    };
    f('af').onsubmit = async e => {
      e.preventDefault();
      const email = f('aEmail').value.trim(), pass = f('aPass').value;
      if (!goodEmail(email)) { say('Enter a valid email address.'); return; }
      if (!pass || (up && pass.length < 8)) { say(up ? 'Choose a password of at least 8 characters.' : 'Enter your password.'); return; }
      f('aGo').disabled = true;
      const r = up ? await Cloud.signUp(email, pass) : await Cloud.signIn(email, pass);
      f('aGo').disabled = false;
      if (r.error) { say(r.error); return; }
      if (r.confirm) { say('Almost there. Check your email for a link to confirm your account, then come back and sign in.', true); return; }
      dlg.close();
    };
    dlg.showModal();
    f('aEmail').focus();
  }

  /* After clicking the link in a password-reset email. */
  function openNewPassword() {
    const dlg = $('#dlg');
    dlg.innerHTML = `<form id="nf" novalidate>
      <div class="dh"><h3 id="dlgTitle">New password</h3><button type="button" class="ghost" id="dClose">Close</button></div>
      <label>Choose a new password<input id="nPass" type="password" autocomplete="new-password"></label>
      <p class="hint">At least 8 characters.</p>
      <p class="err" id="nMsg" role="alert" hidden></p>
      <div class="actions"><span></span><button type="submit" class="primary">Save password</button></div>
    </form>`;
    const f = id => dlg.querySelector('#' + id);
    f('dClose').onclick = () => dlg.close();
    f('nf').onsubmit = async e => {
      e.preventDefault();
      if (f('nPass').value.length < 8) { f('nMsg').textContent = 'Choose a password of at least 8 characters.'; f('nMsg').hidden = false; return; }
      const r = await Cloud.setPassword(f('nPass').value);
      if (r.error) { f('nMsg').textContent = r.error; f('nMsg').hidden = false; return; }
      dlg.close(); toast('Password updated.');
    };
    dlg.showModal();
    f('nPass').focus();
  }

  Cloud.on(ev => {
    if (ev.type === 'status' || ev.type === 'ready') {
      renderAccount();
      if (ev.type === 'ready' && !drawn) renderAll(false);          /* the saved sign-in turned out to be stale */
    } else if (ev.type === 'loading') {
      $('#rows').innerHTML = '<p class="note loading">Loading your library...</p>';
      renderAccount();
    } else if (ev.type === 'signin') {
      const dlg = $('#dlg');
      if (dlg.open && dlg.querySelector('#af')) dlg.close();
      resetView();
    } else if (ev.type === 'signout') {
      resetView();
      toast('Signed out.');
    } else if (ev.type === 'guest-offer') {
      askBanner(`You have ${ev.count} book${ev.count === 1 ? '' : 's'} saved in this browser from before you signed in. Add ${ev.count === 1 ? 'it' : 'them'} to your account? ` +
        '<button class="ghost" id="gYes" type="button">Add them</button><button class="ghost" id="gNo" type="button">Not now</button>');
    } else if (ev.type === 'recovery') {
      openNewPassword();
    }
  });

  /* ---------- start ---------- */
  applyTheme(genre);
  if (Cloud.enabled() && Cloud.maybeSignedIn()) {
    /* A sign-in is probably saved: wait for it, rather than flashing the guest library first. */
    renderGenres();
    $('#rows').innerHTML = '<p class="note loading">Loading your library...</p>';
  } else {
    renderAll(false);
  }
  Pet.init({ genre, finishedIn: g => books().filter(b => b.genre === g && b.status === 'finished').length });
  Cloud.init();
})();
