/* ------------------------------------------------------------------
   store.js: where your books live.
   Everything is kept in memory and saved in the browser's localStorage,
   so it stays on this device. When you are signed in (see cloud.js) the
   same data is also copied to your online account.

   A book looks like:
   { id, title, author, genre, status: 'tbr' | 'reading' | 'finished',
     rating (1-10), progress (0-100), notes, added (YYYY-MM-DD),
     cover (url or ''), spine (small photo as text or ''), sample (true/false),
     reads: [{ done: 'YYYY-MM-DD', rating }]   every time you finished it,
     rereading: true while you are reading a finished book again }
------------------------------------------------------------------- */
const Store = (() => {
  const GUEST_KEY = 'bookshelf-v2';
  const STATUSES = ['tbr', 'reading', 'finished'];
  const MAX_CUSTOM = 12;
  const BUILT_IN = Object.keys(GENRES);          /* the seven genres that ship with the site */

  let KEY = GUEST_KEY;
  let isGuest = true;
  const listeners = [];

  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const today = () => new Date().toISOString().slice(0, 10);

  let state;   /* filled in below, once the helper functions exist */

  /* ---------- custom genres ---------- */
  function hexToHsl(hex) {
    const n = parseInt(hex.slice(1), 16), r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
    let h = 0, s = 0;
    if (d) {
      s = d / (1 - Math.abs(2 * l - 1));
      h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return [h, s, l];
  }
  function hslToHex(h, s, l) {
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return '#' + [r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
  }
  /* The page background fades between two dark shades of the genre's colour. */
  function themeFrom(accent) {
    const [h, s] = hexToHsl(accent);
    return { from: hslToHex(h, Math.min(.5, s * .75), .21), to: hslToHex(h, Math.min(.45, s * .6), .07), accent };
  }

  const slug = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);

  /* Turn anything into a safe custom-genre record, or null. */
  function cleanGenre(g) {
    if (!g || typeof g !== 'object') return null;
    const label = String(g.label || '').trim().slice(0, 24);
    const key = 'c-' + slug(String(g.key || '').replace(/^c-/, '') || label);
    if (!label || key === 'c-') return null;
    const carving = BUILT_IN.includes(g.carving) ? g.carving : 'classics';
    const creature = BUILT_IN.includes(g.creature) ? g.creature : '';
    const accent = /^#[0-9a-f]{6}$/i.test(g.accent) ? g.accent.toLowerCase() : GENRES[carving].theme.accent;
    return { key, label, carving, creature, accent };
  }

  /* Put the custom genres into GENRES (and take out any left from another account). */
  function registerCustom() {
    Object.keys(GENRES).forEach(k => { if (GENRES[k].custom) { delete GENRES[k]; delete GENRE_HINTS[k]; } });
    for (const g of state.customGenres) {
      const base = g.creature ? GENRES[g.creature] : null;
      GENRES[g.key] = {
        label: g.label, custom: true, carving: g.carving, creature: g.creature,
        theme: themeFrom(g.accent),
        pet: base ? base.pet : { idle: [], tap: [], sleepy: [] },
        says: [`More ${g.label}? Yes please.`, `Tell me about your ${g.label} shelf.`, 'Some books are worth reading twice.']
      };
      GENRE_HINTS[g.key] = [g.label.toLowerCase()];
    }
  }

  /* ---------- duplicates ---------- */
  /* "The Great Gatsby!" and "the great gatsby" count as the same title. */
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ').replace(/^(the|a|an)\s+/, '').replace(/\s+/g, ' ').trim();
  /* Same title, and the same author (or one of the two has no author written). */
  function sameBook(a, b) {
    if (norm(a.title) !== norm(b.title) || !norm(a.title)) return false;
    const x = norm(a.author), y = norm(b.author);
    return !x || !y || x === y;
  }
  const findDuplicate = (title, author, exceptId) =>
    state.books.find(b => b.id !== exceptId && sameBook(b, { title, author })) || null;

  /* ---------- loading and saving ---------- */
  function fresh(withSamples) {
    return {
      genre: 'romance',
      sort: 'rating',
      lastActivity: Date.now(),
      customGenres: [],
      books: withSamples ? SAMPLES.map(([title, author, genre, status, n, added]) => ({
        id: newId(), title, author, genre, status,
        rating: status === 'finished' ? n : 7,
        progress: status === 'reading' ? n : 0,
        notes: '', added, cover: '', spine: '', sample: true, reads: [], rereading: false
      })) : []
    };
  }

  function load() {
    try {
      const s = JSON.parse(localStorage.getItem(KEY));
      if (s && Array.isArray(s.books)) {
        s.customGenres = (Array.isArray(s.customGenres) ? s.customGenres : []).map(cleanGenre).filter(Boolean).slice(0, MAX_CUSTOM);
        return s;
      }
    } catch (e) { /* storage blocked or corrupt: start fresh */ }
    return fresh(false);              /* everyone starts with empty shelves */
  }

  /* Returns false if the browser refused to save (storage full or blocked). */
  function persist() {
    let ok = true;
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { ok = false; }
    listeners.forEach(fn => { try { fn(); } catch (e) { /* a listener must never break saving */ } });
    return ok;
  }

  /* Turn anything (a form, an imported file) into a clean book object. */
  function clean(b, keep) {
    const genre = GENRES[b.genre] ? b.genre : 'romance';
    const status = STATUSES.includes(b.status) ? b.status : 'tbr';
    const num = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : d; };
    const date = d => /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : today();
    const reads = (Array.isArray(b.reads) ? b.reads : []).slice(-50)
      .map(r => ({ done: date(r && r.done), rating: num(r && r.rating, 1, 10, 7) }));
    return {
      id: keep && b.id ? String(b.id) : newId(),
      title: String(b.title || '').trim().slice(0, 160),
      author: String(b.author || '').trim().slice(0, 120),
      genre, status,
      rating: num(b.rating, 1, 10, 7),
      progress: num(b.progress, 0, 100, 0),
      notes: String(b.notes || '').slice(0, 4000),
      added: date(b.added),
      cover: /^https:\/\/covers\.openlibrary\.org\//.test(b.cover) ? b.cover : '',
      spine: /^data:image\/jpeg;base64,/.test(b.spine) ? b.spine : '',
      sample: !!b.sample,
      reads,
      rereading: status === 'finished' && !!b.rereading
    };
  }

  function use(key, guest) {
    KEY = key; isGuest = guest;
    state = load();
    registerCustom();
  }
  use(GUEST_KEY, true);

  const api = {
    books: () => state.books,
    find: id => state.books.find(b => b.id === id),
    hasSamples: () => state.books.some(b => b.sample),
    findDuplicate,

    /* Returns { book, saved } or, if the book is already in the library, { duplicate }. */
    add(data) {
      const b = clean(data);
      const duplicate = findDuplicate(b.title, b.author);
      if (duplicate) return { book: null, saved: true, duplicate };
      if (b.status === 'finished') b.reads = [{ done: today(), rating: b.rating }];
      state.books.push(b);
      state.lastActivity = Date.now();
      return { book: b, saved: persist() };
    },
    update(id, data) {
      const i = state.books.findIndex(b => b.id === id);
      if (i < 0) return { book: null, saved: false };
      const old = state.books[i];
      const b = clean({ ...old, ...data, id, added: old.added, sample: false, reads: old.reads }, true);
      const duplicate = findDuplicate(b.title, b.author, id);
      if (duplicate) return { book: null, saved: true, duplicate };
      if (b.status === 'finished') {
        if (old.status !== 'finished') b.reads = [...old.reads, { done: today(), rating: b.rating }];     /* finished it just now */
        else if (b.reads.length && !b.rereading) b.reads[b.reads.length - 1].rating = b.rating;            /* corrected the rating */
      }
      state.books[i] = b;
      if (old.status !== 'finished' && b.status === 'finished') state.lastActivity = Date.now();
      return { book: b, saved: persist() };
    },
    remove(id) { state.books = state.books.filter(b => b.id !== id); return persist(); },
    clearSamples() { state.books = state.books.filter(b => !b.sample); return persist(); },

    /* Re-reading: the book stays on its shelf while it also shows under "Reading now". */
    startReread(id) {
      const b = state.books.find(x => x.id === id);
      if (!b || b.status !== 'finished') return { book: null, saved: false };
      b.rereading = true; b.progress = 0; state.lastActivity = Date.now();
      return { book: b, saved: persist() };
    },
    finishReread(id, rating) {
      const b = state.books.find(x => x.id === id);
      if (!b || !b.rereading) return { book: null, saved: false };
      const r = clean({ rating }).rating;
      b.rereading = false; b.progress = 0; b.rating = r;
      b.reads = [...b.reads, { done: today(), rating: r }].slice(-50);
      state.lastActivity = Date.now();
      return { book: b, saved: persist() };
    },
    stopReread(id) {
      const b = state.books.find(x => x.id === id);
      if (!b) return { book: null, saved: false };
      b.rereading = false; b.progress = 0;
      return { book: b, saved: persist() };
    },

    /* ----- genres ----- */
    genre: () => (GENRES[state.genre] ? state.genre : 'romance'),
    setGenre(g) { state.genre = g; persist(); },
    customGenres: () => state.customGenres,
    maxCustom: MAX_CUSTOM,
    /* Returns { genre } or { error }. */
    addGenre(data) {
      const g = cleanGenre(data);
      if (!g) return { error: 'Give the genre a name.' };
      if (state.customGenres.length >= MAX_CUSTOM) return { error: `You can add up to ${MAX_CUSTOM} genres of your own.` };
      const taken = Object.entries(GENRES).some(([k, x]) => k === g.key || x.label.toLowerCase() === g.label.toLowerCase());
      if (taken) return { error: 'You already have a genre with that name.' };
      state.customGenres.push(g);
      registerCustom();
      persist();
      return { genre: g };
    },
    /* A genre can only go once it is empty, so no book ever loses its shelf. */
    removeGenre(key) {
      const g = state.customGenres.find(x => x.key === key);
      if (!g) return { error: 'That genre cannot be removed.' };
      const n = state.books.filter(b => b.genre === key).length;
      if (n) return { error: `Move or delete its ${n} book${n === 1 ? '' : 's'} first.` };
      state.customGenres = state.customGenres.filter(x => x.key !== key);
      if (state.genre === key) state.genre = 'romance';
      registerCustom();
      persist();
      return { ok: true };
    },

    lastActivity: () => state.lastActivity || Date.now(),
    touch() { state.lastActivity = Date.now(); persist(); },

    /* How books are ordered inside a shelf (see SORT_MODES in data.js). */
    sort: () => (SORT_MODES.some(m => m.key === state.sort) ? state.sort : 'rating'),
    setSort(s) { state.sort = s; persist(); },

    exportJSON: () => JSON.stringify({ app: 'bookshelf', version: 3, customGenres: state.customGenres, books: state.books }, null, 2),

    /* Replaces everything with the contents of a backup file.
       Books that appear twice in the file are kept once. Returns { count, skipped, saved }. */
    importJSON(text) {
      const data = JSON.parse(text);
      const list = Array.isArray(data) ? data : data.books;
      if (!Array.isArray(list)) throw new Error('No books found in that file.');
      const genres = (Array.isArray(data.customGenres) ? data.customGenres : []).map(cleanGenre).filter(Boolean).slice(0, MAX_CUSTOM);
      const keep = state.customGenres;
      state.customGenres = genres; registerCustom();             /* so books in those genres are accepted */
      const books = [];
      let skipped = 0;
      for (const raw of list) {
        const b = clean(raw, true);
        if (!b.title) continue;
        if (books.some(x => sameBook(x, b))) { skipped++; continue; }
        books.push(b);
      }
      if (!books.length) { state.customGenres = keep; registerCustom(); throw new Error('No books found in that file.'); }
      state.books = books;
      state.lastActivity = Date.now();
      return { count: books.length, skipped, saved: persist() };
    },

    /* ----- for the online account (cloud.js) ----- */
    isGuest: () => isGuest,
    onChange(fn) { listeners.push(fn); },
    snapshot: () => ({
      books: state.books,
      settings: { genre: state.genre, sort: state.sort, lastActivity: state.lastActivity, customGenres: state.customGenres }
    }),
    /* Signed in: use this account's own saved copy (empty until the first sync). */
    useAccount(userId) { use('bookshelf-v3-u-' + String(userId).replace(/[^a-z0-9-]/gi, ''), false); },
    useGuest() { use(GUEST_KEY, true); },
    /* Signing out: take this account's saved copy off the device. */
    forgetAccount(userId) { try { localStorage.removeItem('bookshelf-v3-u-' + String(userId).replace(/[^a-z0-9-]/gi, '')); } catch (e) { /* ignore */ } },
    /* Replace everything with what the online account holds. Does not need a duplicate check:
       the account's data is cleaned the same way as an imported file. */
    replaceAll(books, settings) {
      const s = settings || {};
      state.customGenres = (Array.isArray(s.customGenres) ? s.customGenres : []).map(cleanGenre).filter(Boolean).slice(0, MAX_CUSTOM);
      registerCustom();
      state.books = (books || []).map(b => clean(b, true)).filter(b => b.title);
      if (typeof s.sort === 'string') state.sort = s.sort;
      if (typeof s.genre === 'string') state.genre = s.genre;
      if (Number.isFinite(s.lastActivity)) state.lastActivity = s.lastActivity;
      return persist();
    },
    /* Add books from the guest library into the account, skipping any already there. */
    mergeBooks(list) {
      let added = 0;
      for (const raw of list) {
        const b = clean(raw, false);
        if (!b.title || findDuplicate(b.title, b.author)) continue;
        b.sample = false;
        state.books.push(b); added++;
      }
      if (added) persist();
      return added;
    },
    /* The guest copy kept in this browser (without switching to it). */
    guestBooks() {
      try {
        const s = JSON.parse(localStorage.getItem(GUEST_KEY));
        return s && Array.isArray(s.books) ? s.books.filter(b => !b.sample) : [];
      } catch (e) { return []; }
    }
  };
  return api;
})();
