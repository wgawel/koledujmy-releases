/* Śpiewajmy – aplikacja prowadzącego (WebView w Androidzie; działa też w zwykłej przeglądarce do testów). */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = Kol.esc;

  // ---------- Most do Androida ----------
  const A = window.Android || null;
  const native = {
    has: !!A,
    call(name, ...args) { try { return A && A[name] ? A[name](...args) : undefined; } catch (e) { console.warn(name, e); return undefined; } },
    json(name, ...args) { const r = this.call(name, ...args); try { return r ? JSON.parse(r) : null; } catch (e) { return null; } },
  };
  // Wersja internetowa (PWA, np. na iPhonie): zamienniki funkcji z Androida
  const WEB_VERSION = document.querySelector('meta[name="kol-version"]')?.content || '';
  const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  let wakeLock = null, wakeWanted = false;
  async function screenOn(on) {
    if (native.has) { native.call('keepScreenOn', on); return; }
    wakeWanted = on;
    if (!('wakeLock' in navigator)) return;
    try {
      if (on && !wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); }
      else if (!on && wakeLock) { const w = wakeLock; wakeLock = null; await w.release(); }
    } catch (e) { /* np. tryb oszczędzania energii */ }
  }
  document.addEventListener('visibilitychange', () => { if (!native.has && document.visibilityState === 'visible' && wakeWanted) screenOn(true); });
  const nativeHandlers = {};
  window.onNative = (type, payload) => {
    let data = payload;
    try { if (typeof payload === 'string') data = JSON.parse(payload); } catch (e) { /* tekst */ }
    (nativeHandlers[type] || (() => {}))(data);
  };

  // ---------- Pamięć ----------
  const store = {
    get(k, d) { try { const v = localStorage.getItem('kol.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    del(k) { try { localStorage.removeItem('kol.' + k); } catch (e) { /* */ } },
    set(k, v) { try { localStorage.setItem('kol.' + k, JSON.stringify(v)); } catch (e) { toast('Nie udało się zapisać: ' + e.message); } },
  };
  const DEFAULTS = {
    theme: 'auto', notation: 'pl', chords: 'show', repeatChords: true, fontSize: 19, keepScreenOn: true, volumeKeys: true,
    books: ['koledy'], sessionBooks: null, speedLevel: 10, serverUrl: 'https://spiewajmy.gaw.ovh', hostName: 'Prowadzący', channel: 'stable', followMe: true, diagrams: true, autoSongs: true, instrument: 'guitar',
    notesMode: false, notesZoom: 100, flute: false, fluteSystem: 'niem', noteNames: 'off', simpleChords: false,
  };
  const settings = Object.assign({}, DEFAULTS, store.get('settings', {}));
  if (/^https?:\/\/koledujmy\./.test(settings.serverUrl)) settings.serverUrl = DEFAULTS.serverUrl; // dawny adres
  const saveSettings = () => store.set('settings', settings);
  let favs = new Set(store.get('favs', []));
  let printList = store.get('printList', []);
  const printOpts = Object.assign({ format: 'a5', toc: true, chords: true, notes: false, names: 'off', flute: false, fingers: 'under', newPage: false, title: '' }, store.get('printOpts', {}));
  let userSongs = store.get('userSongs', {}); // id -> cho
  let songPrefs = store.get('songPrefs', {}); // id -> {t, s, c}

  // ---------- Pieśni ----------
  const SOURCE_NAMES = { sem: 'Seminarium RM', u: 'Moje', nad: 'Nadesłana' };
  const SONGS_FORMAT = 2;
  // Pieśni i nuty z serwera śpiewnika (nie z publicznego GitHuba)
  const serverBase = () => (settings.serverUrl || 'https://spiewajmy.gaw.ovh').replace(/\/+$/, '');
  const channel = () => (settings.channel === 'test' ? 'test' : 'stable');

  // ---------- Urządzenie i zgody ----------
  // Przy pierwszym uruchomieniu aplikacja zgłasza się do serwera i dostaje identyfikator oraz zgody na śpiewniki.
  // Zgody zmienia administrator; ostatnio znane działają też bez internetu. Pieśni nie są wbudowane w aplikację.
  const BOOKS = Kol.BOOKS;
  const bookInfo = id => BOOKS.find(b => b.id === id);
  let dev = store.get('dev', null);    // { id, key }
  let perm = store.get('perm', null);  // { state: ok|wait|off|wipe, books: { koledy: true, … } }
  let consent = store.get('consent', null); // statystyki: true, false albo null (jeszcze nie pytaliśmy)
  for (const k of ['codes', 'device', 'remoteSongs']) store.del(k); // dawne kody i wspólny plik pieśni
  const allowed = id => !!(dev && perm && perm.state === 'ok' && perm.books[id]);
  const authHeaders = () => (dev ? { 'x-device': dev.id, 'x-key': dev.key } : {});
  const remote = {}; // śpiewnik -> { version, songs } pobrane z serwera
  for (const b of BOOKS) if (allowed(b.id)) remote[b.id] = store.get('book.' + b.id, null);
  function bookBase(id) { const r = remote[id]; return r && Array.isArray(r.songs) ? r : { version: 0, songs: [] }; }
  const bookOn = id => settings.books.includes(id) && allowed(id);
  const booksNow = () => BOOKS.filter(b => bookOn(b.id));
  let songs = []; let byId = {}; let linkSongs = [];
  const linkBooks = new Set(); // wyłączone śpiewniki otwarte wyjątkowo przez odsyłacz (do zamknięcia aplikacji)
  function loadSongs() {
    const list = [], have = new Set();
    const temp = new Set(); // pieśni z wyłączonego śpiewnika: tylko dla odsyłaczy z innych aplikacji
    for (const book of [...booksNow(), ...BOOKS.filter(b => linkBooks.has(b.id) && allowed(b.id) && !bookOn(b.id))]) for (const b of bookBase(book.id).songs) {
      if (have.has(b.id)) continue; // pieśń może być w dwóch śpiewnikach
      have.add(b.id); if (!bookOn(book.id)) temp.add(b.id);
      const s = makeSong(b.id, userSongs[b.id] || b.cho, b.id.split('/')[0], !!userSongs[b.id], b.cho);
      if (b.notes && b.notes.n) s.notes = b.notes;
      list.push(s);
    }
    for (const id of Object.keys(userSongs)) {
      if (have.has(id)) continue;
      const s = makeSong(id, userSongs[id], 'u', false, null);
      // własna wersja pieśni ze śpiewnika jest widoczna razem z nim
      if (!id.startsWith('u/') && !s.books.some(bookOn)) continue;
      list.push(s);
    }
    list.sort((a, b) => a.song.title.localeCompare(b.song.title, 'pl'));
    songs = list.filter(s => !temp.has(s.id)); linkSongs = list; byId = {}; list.forEach(s => { byId[s.id] = s; });
  }
  function makeSong(id, cho, src, modified, original) {
    const song = Kol.parseSong(cho);
    return {
      id, cho, src, modified, original, song,
      search: Kol.searchIndex(song, cho.replace(/\{(start_of_abc|soa)[^}]*\}[\s\S]*?\{(end_of_abc|eoa)\}/gi, '').replace(/\[[^\]]*\]|\{[^}]*\}|\|.*$/gm, '')),
      books: Kol.booksOf(song, id),
      christmas: /kol|boże|boze|narodz|pastor|christmas|navidad|natale/i.test(song.category) || src === 'sem' || src === 'wyw' || song.tags.includes('Boże Narodzenie'),
      advent: /adwent|advent/i.test(song.category) || song.tags.includes('Adwent'),
      popular: /\{tags?:[^}]*popularne/i.test(original || cho), // {tags: popularne} w pliku pieśni
    };
  }
  loadSongs();

  // ---------- Motyw ----------
  function applyTheme() {
    let t = settings.theme;
    if (t === 'auto') {
      const n = native.call('isNight');
      t = (n === true || n === 'true' || (n === undefined && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches)) ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = t;
    document.documentElement.style.setProperty('--fs', settings.fontSize + 'px');
    native.call('setBars', t === 'dark' ? '#0f1420' : '#fbf7ef', t === 'dark');
    const tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.content = t === 'dark' ? '#0f1420' : '#fbf7ef';
  }
  applyTheme();
  if (window.matchMedia) matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', applyTheme);

  // ---------- Ikony ----------
  const P = {
    back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
    star: 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
    search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
    minus: 'M19 13H5v-2h14v2z',
    play: 'M8 5v14l11-7z',
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    group: 'M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z',
    settings: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
    add: 'M14 10H3v2h11v-2zm0-4H3v2h11V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM3 16h7v-2H3v2z',
    more: 'M12 8c1.1 0 2-.9 2-2s-.9-2-2-2-2 .9-2 2 .9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
    cast: 'M21 3H3c-1.1 0-2 .9-2 2v3h2V5h18v14h-7v2h7c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zM1 18v3h3c0-1.66-1.34-3-3-3zm0-4v2c2.76 0 5 2.24 5 5h2c0-3.87-3.13-7-7-7zm0-4v2a9 9 0 0 1 9 9h2c0-6.08-4.93-11-11-11z',
    recorder: 'M9 1h6v22H9zM12 3.5a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM12 8.5a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM12 13.5a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4zM12 18.5a1.2 1.2 0 1 0 0 2.4a1.2 1.2 0 1 0 0-2.4z',
    guitar: 'M19.59 3 15 7.59l-.71-.71-1.41 1.41.7.71-2.17 2.17c-.77-.41-1.69-.55-2.6-.37-1.17.23-2.06 1.03-2.48 2.06-.25.61-.82 1.05-1.48 1.1-1.04.08-1.99.66-2.52 1.62-.86 1.56-.37 3.6 1.13 4.6 1.5 1 3.54.59 4.4-.97.33-.6.4-1.28.24-1.92.66-.04 1.23-.48 1.48-1.1.41-1.02.64-2.15.4-3.31L13.71 9.7l.71.7 1.41-1.41-.71-.71L19.71 3.71 19.59 3z',
    text: 'M5 4v3h5.5v12h3V7H19V4z',
    paste: 'M19 2h-4.18C14.4.84 13.3 0 12 0S9.6.84 9.18 2H5c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-7 0c.55 0 1 .45 1 1s-.45 1-1 1-1-.45-1-1 .45-1 1-1zm7 18H5V4h2v3h10V4h2v16z',
    chat: 'M20 2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 9h12v2H6V9zm8 5H6v-2h8v2zm4-6H6V6h12v2z',
    edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    tuner: 'M9 2h2v7a1 1 0 0 0 2 0V2h2v7a3 3 0 0 1-2 2.83V22h-2V11.83A3 3 0 0 1 9 9z',
    camera: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z',
    share: 'M12 2.5 7.5 7l1.41 1.41L11 6.33V15h2V6.33l2.09 2.08L16.5 7 12 2.5zM6 10v10.5c0 .83.67 1.5 1.5 1.5h9c.83 0 1.5-.67 1.5-1.5V10h-3v2h1v8H8v-8h1v-2H6z',
    queue: 'M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z',
    up: 'M7.41 15.41 12 10.83l4.59 4.58L18 14l-6-6-6 6z',
    down: 'M7.41 8.59 12 13.17l4.59-4.58L18 10l-6 6-6-6z',
    print: 'M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zm-1-9H6v4h12V3z',
    note: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
  };
  const icon = (n, extra) => `<svg viewBox="0 0 24 24" ${extra && extra.includes('fill=') ? '' : 'fill="currentColor"'} ${extra || ''}><path d="${P[n]}"/></svg>`;

  // ---------- Pomocnicze UI ----------
  let toastTimer = null;
  function toast(msg) {
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), 2600);
  }
  function sheet(html, onMount) {
    closeSheet();
    const bg = document.createElement('div');
    bg.className = 'sheet-bg'; bg.id = 'sheet';
    bg.innerHTML = `<div class="sheet">${html}</div>`;
    bg.addEventListener('click', e => { if (e.target === bg) closeSheet(); });
    document.body.appendChild(bg);
    if (onMount) onMount(bg.firstChild);
    return bg.firstChild;
  }
  function closeSheet() { const s = $('#sheet'); if (s) { s.remove(); return true; } return false; }
  function copyText(text) {
    if (native.has) { native.call('copy', text); toast('Skopiowano'); return; }
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('Skopiowano'), () => fallbackCopy(text));
    else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Skopiowano'); } catch (e) { toast('Nie udało się skopiować'); }
    ta.remove();
  }
  function openUrl(url) { if (native.has) native.call('openUrl', url); else window.open(url, '_blank'); }
  function randomId(n, abc) { abc = abc || 'abcdefghijkmnpqrstuvwxyz23456789'; let s = ''; const a = new Uint32Array(n); crypto.getRandomValues(a); for (const x of a) s += abc[x % abc.length]; return s; }

  // ---------- Nawigacja ----------
  let view = { name: 'list' };
  const stack = [];
  function go(name, params, replace) {
    stopAutoscroll();
    if (!replace) stack.push(view);
    view = Object.assign({ name }, params || {});
    render();
    window.scrollTo(0, view.scroll || 0);
  }
  function back() {
    if (closeSheet()) return true;
    if (!stack.length) return false;
    stopAutoscroll();
    view = stack.pop();
    render();
    requestAnimationFrame(() => window.scrollTo(0, view.scroll || 0));
    return true;
  }
  window.appBack = () => back();
  window.addEventListener('popstate', () => { if (!native.has) back(); });

  let viewTrackId = null;
  function render() {
    if (view.name !== 'song') { viewTrackId = null; clearInterval(viewTimer); }
    if (view.name !== 'tuner' && window.KolTuner) KolTuner.stop();
    screenOn(!!(settings.keepScreenOn && (view.name === 'song' || view.name === 'tuner' || Session.active)));
    native.call('setVolumeKeys', !!(settings.volumeKeys && view.name === 'song'));
    const app = $('#app');
    const g = gate();
    if (g) { app.innerHTML = renderGate(g); bindGate(); renderBanner(); return; }
    if (view.name === 'list') app.innerHTML = renderList();
    else if (view.name === 'song') { app.innerHTML = renderSongView(); if (viewTrackId !== view.id) { viewTrackId = view.id; trackSongView(view.id); } }
    else if (view.name === 'session') app.innerHTML = renderSession();
    else if (view.name === 'add') app.innerHTML = renderAdd();
    else if (view.name === 'settings') app.innerHTML = renderSettings();
    else if (view.name === 'print') app.innerHTML = renderPrint();
    else if (view.name === 'tuner') app.innerHTML = `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button><h1>Stroik<small>gitara · ukulele · skrzypce</small></h1></div><div id="tuner"></div>`;
    bind();
    renderBanner();
  }

  // ---------- Lista ----------
  const COMMON = [['all', 'Wszystkie'], ['recent', '🕘 Ostatnie'], ['fav', '★ Ulubione']];
  const tagFilters = tags => tags.map(t => ['tag:' + t, t]);
  const FILTERS = {
    koledy: [COMMON[0], ['pop', 'Najpopularniejsze'], COMMON[1], COMMON[2], ['chords', 'Z akordami'], ['notes', 'Z nutami'], ['xmas', 'Kolędy'], ['advent', 'Adwent'], ['pl', 'Po polsku'], ['foreign', 'Inne języki'],
      ['sem', 'Seminarium RM'], ['neo', 'Neokatechumenat'], ['u', 'Moje']],
    neo: [...COMMON, ['cat:Prekatechumenat', 'Prekatechumenat'], ['cat:Katechumenat', 'Katechumenat'], ['cat:Wybranie', 'Wybranie'], ['cat:Pieśni liturgiczne', 'Liturgiczne'], ['psalm', 'Psalmy'],
      ...tagFilters(['Adwent', 'Boże Narodzenie', 'Wielki Post', 'Pascha', 'Pentecoste', 'Maryjne', 'Dla dzieci', 'Na wejście', 'Znak pokoju', 'Łamanie chleba', 'Komunia z kielichem', 'Na zakończenie']),
      ['notes', 'Z nutami'], ['u', 'Moje']],
    ognisko: [...COMMON, ['pop', 'Najpopularniejsze'], ...tagFilters(['Harcerskie', 'Szanty', 'Turystyczne', 'Rock', 'Reggae', 'Pop', 'Ludowe i biesiadne', 'Patriotyczne', 'Zagraniczne', 'Dla dzieci', 'Łatwe chwyty']), ['tekst', 'Z tekstem'], ['chords', 'Z akordami'], ['u', 'Moje']],
  };
  let book = store.get('book', 'koledy');
  if (!bookOn(book)) book = (booksNow()[0] || BOOKS[0]).id;
  const bookSongs = () => songs.filter(s => s.books.includes(book));
  let bookFilters = store.get('filters', {}); // śpiewnik -> wybrany filtr
  let listFilter = bookFilters[book] || 'all';
  let listQuery = '';
  let listRef = ''; // miejsce biblijne z odsyłacza (np. z Brewiarza+): „Ps 23”
  function setFilter(f) { listFilter = f; bookFilters[book] = f; store.set('filters', bookFilters); }
  function setBook(id) { book = id; store.set('book', id); listFilter = bookFilters[id] || 'all'; }
  function passes(s, f) {
    if (f.startsWith('tag:')) return s.song.tags.includes(f.slice(4));
    if (f.startsWith('cat:')) return s.song.category === f.slice(4);
    switch (f) {
      case 'fav': return favs.has(s.id);
      case 'tekst': return !s.song.link || Kol.hasText(s.song);
      case 'pop': return s.popular;
      case 'chords': return Kol.hasChords(s.song);
      case 'notes': return hasNotes(s);
      case 'xmas': return s.christmas;
      case 'advent': return s.advent;
      case 'psalm': return Kol.parseRefs(s.song.ref).some(r => r.book === 'ps');
      case 'pl': return (s.song.language || 'pl') === 'pl';
      case 'foreign': return (s.song.language || 'pl') !== 'pl';
      case 'u': return s.src === 'u' || s.modified;
      case 'sem': case 'neo': return s.src === f;
      default: return true;
    }
  }
  // Filtrów, do których nic nie pasuje, nie pokazujemy (np. „Szanty” w pustym śpiewniku)
  function filtersNow() {
    const all = bookSongs();
    const list = FILTERS[book].filter(([k]) => ['all', 'recent', 'fav', 'u'].includes(k) || all.some(s => passes(s, k)));
    if (!list.some(f => f[0] === listFilter)) listFilter = 'all';
    return list;
  }
  // Sam numer w śpiewniku Drogi otwiera listę od pieśni o tym numerze
  function byNumber(list, q) {
    const n = book === 'neo' && /^\s*\d{1,3}\s*$/.test(q) ? parseInt(q, 10) : 0;
    const s = n && list.find(x => x.song.number === n);
    return s ? [s, ...Kol.searchSongs(list.filter(x => x !== s), q)] : null;
  }
  function filtered() {
    if (listRef) return linkSongs.filter(s => Kol.matchesRef(s.song.ref, listRef));
    const all = bookSongs();
    if (listFilter === 'recent') return Kol.searchSongs(recent.map(r => byId[r.id]).filter(s => s && s.books.includes(book)), listQuery);
    return byNumber(all, listQuery) || Kol.searchSongs(all.filter(s => passes(s, listFilter)), listQuery);
  }
  // Trafienia z pozostałych śpiewników, pod wynikami z otwartego
  const OTHER_MAX = 15;
  function otherHits() {
    if (!listQuery.trim() || listRef) return [];
    return Kol.searchSongs(songs.filter(s => !s.books.includes(book)), listQuery).slice(0, OTHER_MAX);
  }
  function itemHtml(s, other) {
    const tags = other ? [bookInfo(s.books[0]).name] : [];
    if (s.modified) tags.push('zmieniona');
    if (s.song.link && !Kol.hasText(s.song)) tags.push('strona www'); else if (!Kol.hasChords(s.song)) tags.push('bez chwytów');
    if (s.notes || s.song.abc) tags.push('nuty');
    let sub = [s.song.subtitle, SOURCE_NAMES[s.src]].filter(Boolean).join(' · ');
    if (listFilter === 'recent') { const r = recent.find(x => x.id === s.id); if (r) sub = whenText(r.at) + (sub ? ' · ' + sub : ''); }
    return `<li class="item" data-id="${esc(s.id)}"><div class="main" data-open="${esc(s.id)}"><div class="t">${s.song.number && (book === 'neo' || other) ? `<span class="nr">${s.song.number}</span>` : ''}${esc(s.song.title)}</div>
      <div class="s">${tags.map(t => `<span class="tag">${t}</span>`).join('')}${esc(sub)}</div></div>
      <button class="ib star${favs.has(s.id) ? ' on' : ''}" data-fav="${esc(s.id)}" aria-label="Ulubione">${icon('star', favs.has(s.id) ? '' : 'fill="none" stroke="currentColor" stroke-width="1.6"')}</button></li>`;
  }
  const countText = () => `${bookSongs().length} pieśni`;
  function bookTabs() {
    const list = booksNow();
    if (list.length < 2) return '';
    return `<div class="books" role="tablist" aria-label="Śpiewniki">${list.map(b => `<button role="tab" aria-selected="${b.id === book}" class="${b.id === book ? 'on' : ''}" data-book="${b.id}">${b.name}</button>`).join('')}</div>`;
  }
  function renderList() {
    if (!bookOn(book)) setBook((booksNow()[0] || BOOKS[0]).id);
    const chips = filtersNow();
    const list = filtered();
    return `<div class="top"><h1><span class="brand">Śpiewajmy</span><small>${countText()}${Session.active ? ' · sesja: ' + Session.guestCount + ' os.' : ''}</small></h1>
      <button class="ib${Session.active ? ' on' : ''}" data-go="session" aria-label="Wspólne śpiewanie">${icon('group')}${Session.pending() ? `<span class="badge">${Session.pending()}</span>` : ''}</button>
      <button class="ib" data-go="tuner" aria-label="Stroik">${icon('tuner')}</button>
      <button class="ib" data-go="print" aria-label="Drukuj śpiewnik">${icon('print')}${printList.length ? `<span class="badge">${printList.length}</span>` : ''}</button>
      <button class="ib" data-go="add" aria-label="Dodaj pieśń">${icon('add')}</button>
      <button class="ib" data-go="settings" aria-label="Ustawienia">${icon('settings')}</button></div>
      <main><div class="wrap">
      ${bookTabs()}
      <div class="search">${icon('search', 'width="20" height="20" style="opacity:.6"')}<input id="q" type="search" placeholder="${book === 'neo' ? 'Szukaj tytułu, słów lub numeru…' : 'Szukaj tytułu lub słów…'}" value="${esc(listQuery)}" autocomplete="off"></div>
      ${listRef ? `<div class="refbar"><div>Śpiewy do: <b>${esc(listRef)}</b></div><button class="btn sm sec2" id="ref-off">Pokaż wszystkie</button></div>` : ''}
      <div class="chips${listRef ? ' hidden' : ''}">${chips.map(([k, n]) => `<button class="chip${listFilter === k ? ' on' : ''}" data-filter="${k}">${n}</button>`).join('')}</div>
      <div class="count">${listCount(list)}</div>
      <ul class="list" id="list">${listBody(list)}</ul>
      </div></main>`;
  }
  function listCount(list) { const n = bookSongs().length; return listRef || listFilter === 'recent' || list.length === n ? '' : list.length + ' z ' + n; }
  function listBody(list) {
    const others = otherHits();
    const more = others.length ? `<li class="others">W innych śpiewnikach</li>${others.map(s => itemHtml(s, true)).join('')}` : '';
    if (!list.length && !more && !listQuery && listFilter === 'all' && !listRef) return `<div class="empty"><p>${book === 'ognisko' ? 'Ten śpiewnik jest jeszcze pusty.' : 'Nie ma tu jeszcze pieśni.'}</p><p>Dodaj pieśń ze zdjęcia, ze skopiowanego tekstu albo z pliku.</p><button class="btn" data-go="add">Dodaj pieśń</button></div>`;
    if (!list.length) {
      if (more) return more;
      const msg = listFilter === 'fav' ? 'Nie masz jeszcze ulubionych. Dotknij gwiazdki przy pieśni.'
        : listFilter === 'recent' && !listQuery ? 'Tu pojawią się pieśni, które były otwarte dłużej niż 30 sekund.' : 'Nic nie znaleziono.';
      return `<div class="empty">${msg}</div>`;
    }
    let html = list.map(s => itemHtml(s, listRef && !s.books.includes(book))).join('') + more;
    if (listFilter === 'recent' && !listQuery) html += '<div class="btns" style="justify-content:center;margin:16px 0"><button class="btn sec2 sm" id="clear-recent">Wyczyść historię</button></div>';
    return html;
  }
  function refreshList() {
    const list = filtered();
    $('#list').innerHTML = listBody(list);
    $('.count').textContent = listCount(list);
  }

  // ---------- Ostatnio wyświetlane (otwarte co najmniej 30 s) ----------
  const RECENT_SECONDS = 30, RECENT_MAX = 50;
  let recent = store.get('recent', []); // [{id, at}] – najnowsze pierwsze
  let viewTimer = null, viewSeconds = 0, viewCounted = false;
  function trackSongView(id) {
    clearInterval(viewTimer); viewSeconds = 0; viewCounted = false;
    if (!id) return;
    viewTimer = setInterval(() => {
      if (view.name !== 'song' || view.id !== id) { clearInterval(viewTimer); return; }
      if (document.visibilityState !== 'visible') return; // liczymy tylko czas, gdy pieśń jest na ekranie
      if (++viewSeconds >= RECENT_SECONDS && !viewCounted) { viewCounted = true; addRecent(id); record('songs', id.startsWith('u/') ? 'u' : id); clearInterval(viewTimer); }
    }, 1000);
  }
  function addRecent(id) {
    recent = [{ id, at: Date.now() }].concat(recent.filter(r => r.id !== id)).slice(0, RECENT_MAX);
    store.set('recent', recent);
  }
  function whenText(ts) {
    const d = new Date(ts), now = new Date();
    const time = d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
    const day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86400000);
    if (diff === 0) return 'dziś ' + time;
    if (diff === 1) return 'wczoraj ' + time;
    if (diff < 7) return d.toLocaleDateString('pl-PL', { weekday: 'long' }) + ' ' + time;
    return d.toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: now.getFullYear() === d.getFullYear() ? undefined : 'numeric' });
  }
  function toggleFav(id) {
    if (favs.has(id)) favs.delete(id); else favs.add(id);
    store.set('favs', Array.from(favs));
  }

  // ---------- Widok pieśni ----------
  let auto = { on: false, raf: 0, last: 0, base: 0, off: 0, paused: false };
  let panel = store.get('panel', ''); // '' | 'chords' | 'speed'
  function prefs(id) { return Object.assign({ t: 0, l: settings.speedLevel, c: null, n: null, v: null, f: null }, songPrefs[id] || {}); }
  // Wariant akordów (np. „Prostsze akordy”) – tylko gdy pieśń go ma
  function hasVariant(s) { return !!(s.song.variants && s.song.variants.length); }
  // „Prostsze akordy” z ustawień dotyczą tylko wersji uproszczonych, nie innych melodii
  function simpleVariant(s) { return hasVariant(s) && /prost/i.test(s.song.variants[0].name || ''); }
  function variantDefault(s) { return simpleVariant(s) && !!settings.simpleChords; }
  function variantOn(s) { if (!hasVariant(s)) return false; const v = prefs(s.id).v; return v === null || v === undefined ? variantDefault(s) : !!v; }
  function songFor(s) { return variantOn(s) ? Kol.applyVariant(s.song, 0) : s.song; }
  function variantSwitch(s) {
    if (!hasVariant(s)) return '';
    const on = variantOn(s), simple = simpleVariant(s), base = simple ? 'Pełne akordy' : s.song.abcName || 'Wersja podstawowa';
    return `<div class="varsw" role="group" aria-label="${simple ? 'Wersja akordów' : 'Melodia'}"><button class="${on ? '' : 'on'}" data-var="0">${esc(base)}</button><button class="${on ? 'on' : ''}" data-var="1">${esc(s.song.variants[0].name)}</button></div>`;
  }
  /** O ile półtonów przestawić akordy, żeby pasowały do nut (null = nie trzeba). */
  // Pieśń z zapisem ABC może mieć też skan oryginału (do porównania); zapis ABC jest już w tonacji akordów.
  let scanOf = null;
  const abcOn = s => !!s.song.abc && !(s.notes && scanOf === s.id);
  function notesShift(s) { if (s.song.abc) return null; const tr = s.notes && parseInt(s.notes.tr, 10); return tr ? ((tr + 18) % 12) - 6 : null; }
  function hasNotes(s) { return !!(s.song.abc || s.notes); }
  function notesOn(s) { if (!hasNotes(s)) return false; const n = prefs(s.id).n; return n === null || n === undefined ? !!settings.notesMode : !!n; }
  // Prędkość autoprzewijania: poziom 1–30 na skali wykładniczej (każdy krok ≈ +15%).
  // Poziom 10 ≈ 7,5 px/s przy czcionce 19 px; większa czcionka przewija proporcjonalnie szybciej.
  const SPEED_MIN = 1, SPEED_MAX = 30;
  // W widoku nut prędkość rośnie z powiększeniem nut (system nut przy 100% ma wysokość ok. 1,5 wiersza tekstu).
  function speedPx(level) { return 2.1 * Math.pow(1.15, level - 1) * ($('#notes') ? settings.notesZoom / 100 : settings.fontSize / 19); }
  function setPref(id, k, v) { songPrefs[id] = Object.assign(prefs(id), { [k]: v }); store.set('songPrefs', songPrefs); }

  // ---------- Nuty (obrazy stron z repozytorium wydań, zapisywane w pamięci podręcznej) ----------
  const NOTES_CACHE = 'koledujmy-nuty';
  const noteUrl = (s, i) => `${serverBase()}/notes/${s.id.split('/').map(encodeURIComponent).join('/')}/${i}.webp?v=${s.notes.v}`;
  // Nuty w zapisie ABC (rysowane przez abcjs, łamane do szerokości ekranu, z transpozycją)
  let abcjsLoading = null;
  function loadAbcjs() {
    if (window.ABCJS) return Promise.resolve();
    if (!abcjsLoading) abcjsLoading = new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'abcjs.min.js'; sc.onload = res; sc.onerror = rej; document.head.appendChild(sc); });
    return abcjsLoading;
  }
  async function renderAbc(s) {
    const el = $('#abcout'); if (!el || !s) return;
    try { await loadAbcjs(); } catch (e) { el.innerHTML = '<div class="nload err">Nie udało się wczytać modułu nut.</div>'; return; }
    if (!el.isConnected) return;
    const names = settings.noteNames, t = settings.flute ? fluteShift(s) : prefs(s.id).t || 0;
    updateNotesBar(s);
    if (names === 'only') {
      el.innerHTML = `<div class="nl" style="font-size:${(20 * settings.notesZoom / 100).toFixed(1)}px">${KolMelody.lettersHtml(KolMelody.forTranspose(plainAbc(s), t), t, { notation: settings.notation, chords: true, chord: chordNamer(s, t) })}</div>`;
      bindFingers(el);
      return;
    }
    const zoom = 0.8 * settings.notesZoom / 100;
    const w = Math.max(240, el.clientWidth || window.innerWidth);
    let abc = KolMelody.forTranspose(plainAbc(s), t);
    if (names === 'under') abc = KolMelody.withLetters(abc, t, settings.notation);
    abc = KolMelody.spaceWords(abc);
    const fg = getComputedStyle(document.body).color;
    el.innerHTML = '';
    window.ABCJS.renderAbc(el, abc, {
      staffwidth: Math.floor(w / zoom) - 16, responsive: 'resize', paddingleft: 4, paddingright: 4, paddingtop: 4, paddingbottom: 8,
      wrap: { minSpacing: 1.6, maxSpacing: 2.6, preferredMeasuresPerLine: 4 },
      visualTranspose: t, foregroundColor: fg, selectionColor: fg,
      clickListener: settings.flute ? x => { const e = KolMelody.events(abc, t).find(n => n.note && n.start === x.startChar); if (e) showFingering(e.note.midi, KolMelody.letter(e.note, settings.notation)); } : undefined, add_classes: true,
      format: { gchordfont: 'sans-serif 13 bold', vocalfont: 'sans-serif 13', annotationfont: 'sans-serif 12', titlefont: 'sans-serif 18 bold', subtitlefont: 'sans-serif 13', composerfont: 'sans-serif 11 italic' },
    });
    nameAbcChords(el, s, t);
    if (names === 'under') KolMelody.markLetters(el, 'var(--letter)');
    bindFingers(el);
  }
  const plainAbc = s => songFor(s).abc.split('\n').filter(l => !/^\s*[TQ]:/.test(l)).join('\n'); // tytuł i tempo są zbędne w aplikacji
  // Flet prosty: przesunięcie dobrane do skali i łatwych chwytów fletu albo ustawione ręcznie przy pieśni (wymaga wczytanego abcjs)
  function fluteShift(s) { const f = prefs(s.id).f; return f === null || f === undefined ? KolMelody.fluteFit(plainAbc(s)).shift : f; }
  const signed = n => (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n);
  const octaveless = t => (((t % 12) + 18) % 12) - 6; // akordom oktawa jest obojętna
  function updateNotesBar(s) {
    const v = $('#trv'), info = $('#fluteinfo'); if (!settings.flute || !v || !info) return;
    const t = fluteShift(s), r = KolMelody.range(KolMelody.forTranspose(plainAbc(s), t), t, settings.notation), auto = KolMelody.fluteFit(plainAbc(s)).shift;
    v.textContent = signed(t); fluteBar(s, t);
    info.innerHTML = `Tonacja ${t ? 'przesunięta o ' + signed(t) : 'bez zmian'}${r ? ` · dźwięki od <b>${esc(r.lo)}</b> do <b>${esc(r.hi)}</b>` : ''}${r && r.out ? ` · <b>${r.out}</b> poza skalą fletu` : ''}${t !== auto ? ' <button class="btn sec2 sm" id="fluteauto">Dobierz łatwą</button>' : ''}`;
    if ($('#fluteauto')) $('#fluteauto').onclick = () => { setPref(s.id, 'f', null); renderAbc(s); };
  }
  // Chwyty fletu: pasek dźwięków pieśni (jak pasek chwytów gitary) i duży rysunek po dotknięciu dźwięku
  const fluteSystems = { niem: 'Niemiecki', bar: 'Barokowy' };
  function fluteBar(s, t) {
    const bar = $('#flutebar'); if (!bar) return;
    bar.innerHTML = `<button class="instr" id="flutesys" aria-label="Zmień system fletu">${fluteSystems[settings.fluteSystem]}<small>zmień</small></button>` + KolMelody.used(KolMelody.forTranspose(plainAbc(s), t), t, settings.notation).map(x => {
      const f = KolMelody.fingerings(x.midi, settings.fluteSystem);
      return `<div class="chordbox" data-midi="${x.midi}" data-name="${esc(x.name)}"><div class="nm">${esc(x.name)}</div>${f[0] ? KolMelody.fingerSvg(f[0], '72px') : '<div class="lv">poza skalą</div>'}<div class="lv">${f.length > 1 ? f.length + ' wersje' : ''}</div></div>`;
    }).join('');
    $('#flutesys').onclick = () => { settings.fluteSystem = settings.fluteSystem === 'bar' ? 'niem' : 'bar'; saveSettings(); fluteBar(s, t); toast(settings.fluteSystem === 'bar' ? 'Chwyty barokowe' : 'Chwyty niemieckie (renesansowe)'); };
    $$('.chordbox', bar).forEach(b => b.onclick = () => showFingering(+b.dataset.midi, b.dataset.name));
  }
  function showFingering(midi, name) {
    const f = KolMelody.fingerings(midi, settings.fluteSystem);
    sheet(`<h2>${esc(name)} <small style="color:var(--fg2);font-weight:400">flet ${settings.fluteSystem === 'bar' ? 'barokowy' : 'niemiecki'}</small></h2>
      <div class="diags fingdiags">${f.map((x, i) => `<div class="d">${KolMelody.fingerSvg(x, '190px')}<div class="lv">${i ? 'inny chwyt' : 'podstawowy'}</div></div>`).join('') || '<p>Tego dźwięku nie da się zagrać na flecie sopranowym.</p>'}
      ${f.length ? '<div class="fleg"><div>kciuk (z tyłu)</div><div>lewa ręka</div><div>prawa ręka</div></div>' : ''}</div>
      <p style="color:var(--fg2);font-size:13px">● zakryty, ○ odkryty, ◐ do połowy: kciuk lekko uchyl, a przy dwóch małych otworach zakryj jeden. Jeśli dźwięk nie stroi, sprawdź tabelę swojego fletu.</p>`);
  }
  // Dotknięcie litery (w samych literach) pokazuje chwyt; na pięciolinii robi to clickListener abcjs
  function bindFingers(el) { el.onclick = settings.flute ? e => { const c = e.target.closest('[data-midi]'); if (c) showFingering(+c.dataset.midi, c.dataset.name); } : null; }
  function notesHelp() {
    const low = settings.notation === 'int' ? 'C' : 'c';
    sheet(`<h2>Flet i litery</h2>
      <p><b>Flet prosty</b>: melodia jest przestawiana do tonacji, w której mieści się w skali fletu sopranowego (szkolnego) i ma najłatwiejsze chwyty. Przyciskami − i + zmienisz ją o pół tonu. Flet brzmi oktawę wyżej, niż jest zapisane.</p>
      <p><b>Chwyty</b>: przycisk z fletem na dole pokazuje chwyty wszystkich dźwięków pieśni, a dotknięcie nuty albo litery jej chwyt. W tym pasku wybierzesz też system fletu: niemiecki (renesansowy) albo barokowy.</p>
      <p>Akordy nad nutami pasują do fletu; gitara gra je bez kapodastra. Tekst z akordami i goście zostają w swojej tonacji.</p>
      <p><b>Litery</b>: ${low} to najniższy dźwięk fletu, <b>${low}'</b> ten sam dźwięk oktawę wyżej${settings.notation === 'int' ? '' : '; h i b to dwa różne dźwięki, fis to f podwyższone'}. Przecinek (np. ${settings.notation === 'int' ? 'A' : 'a'},) oznacza dźwięk niższy niż najniższy na flecie.</p>
      <p><b>–</b> trzymaj dźwięk dłużej (w samych literach: o jedną miarę), <b>·</b> pauza. Litery nie pokazują dokładnego rytmu: krótkie nuty wyglądają jak ćwierćnuty.</p>`);
  }
  // Akordy nad nutami w polskim zapisie (a, H, B…), jak w tekście (ekran i druk)
  function chordNamer(s, t) {
    const flats = Kol.flatNames(Kol.allChords(songFor(s)), octaveless(t));
    return name => { const c = Kol.parseChord(name.trim().replace(/♯/g, '#').replace(/♭/g, 'b'), 'int'); return c && settings.notation === 'pl' ? Kol.chordName(c, 'pl', 0, flats) : name; };
  }
  function nameAbcChords(root, s, t) {
    const names = $$('.abcjs-chord', root).flatMap(t => t.querySelectorAll('tspan').length ? [...t.querySelectorAll('tspan')] : [t])
      .map(n => [n, Kol.parseChord(n.textContent.trim().replace(/♯/g, '#').replace(/♭/g, 'b'), 'int')]).filter(x => x[1]);
    const flats = Kol.flatNames(Kol.allChords(songFor(s)), octaveless(t)); // As czy Gis: tak samo jak w tekście
    if (settings.notation === 'pl') names.forEach(([n, c]) => { n.textContent = Kol.chordName(c, 'pl', 0, flats); });
  }
  let abcResize = null;
  window.addEventListener('resize', () => { clearTimeout(abcResize); abcResize = setTimeout(() => { if (view.name === 'song' && $('#abcout')) renderAbc(byId[view.id]); }, 200); });

  function notesHtml(s) {
    const swap = s.song.abc && s.notes ? `<div class="nswap"><button class="btn sec2 sm" id="nswap">${abcOn(s) ? 'Pokaż skan oryginału' : 'Wróć do nut dopasowanych do akordów'}</button></div>` : '';
    if (abcOn(s)) {
      const txt = Kol.renderSong(s.song, { chords: 'hide', notation: settings.notation }).html;
      const two = hasVariant(s) && s.song.variants[0].abc ? `<div class="wrap nvar">${variantSwitch(s)}</div>` : ''; // dwie melodie: przełącznik jak przy tekście
      const nn = (v, n) => `<button data-names="${v}" class="${settings.noteNames === v ? 'on' : ''}" aria-pressed="${settings.noteNames === v}">${n}</button>`;
      const bar = `<div class="wrap nbar"><div class="varsw" role="group" aria-label="Zapis nut">${nn('off', 'Nuty')}${nn('under', 'Nuty i litery')}${nn('only', 'Litery')}</div>
        <button class="chip${settings.flute ? ' on' : ''}" id="flute" aria-pressed="${settings.flute}">Flet prosty</button><button class="chip" id="noteshelp" aria-label="Flet i litery – wyjaśnienie">?</button>
        ${settings.flute ? '<div class="d" id="fluteinfo"></div>' : ''}</div>`;
      return `<div class="notes abc" id="notes">${bar}${two}<div id="abcout" class="abcout" role="img" aria-label="Nuty: ${esc(s.song.title)}"><div class="nload">Wczytuję nuty…</div></div>
        <div class="wrap"><div class="song no-chords abctext">${txt}</div></div>${swap}</div>`;
    }
    const n = s.notes;
    let imgs = '';
    for (let i = 1; i <= n.n; i++) imgs += `<div class="npage" data-np="${i}"><div class="nload">Wczytuję nuty…</div></div>`;
    return `<div class="notes" id="notes" style="--nz:${settings.notesZoom}%"><div class="nwrap">${imgs}</div>
      ${n.t && Kol.normalize(n.t) !== Kol.normalize(s.song.title) ? '<div class="nsrc">Nuty: „' + esc(n.t) + '”</div>' : ''}${swap}</div>`;
  }
  async function noteObjectUrl(url, cacheOnly) {
    let c = null; try { c = await caches.open(NOTES_CACHE); } catch (e) { /* bez pamięci podręcznej */ }
    let r = c && await c.match(url);
    if (!r) {
      if (cacheOnly) return null;
      r = await fetch(url, { cache: 'no-store', headers: authHeaders() });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      try { if (c) await c.put(url, r.clone()); } catch (e) { /* brak miejsca – pokaż bez zapisu */ }
    }
    return URL.createObjectURL(await r.blob());
  }
  function loadNotes(s) {
    $$('#notes .npage').forEach(async el => {
      const i = +el.dataset.np;
      try {
        const u = await noteObjectUrl(noteUrl(s, i));
        if (!el.isConnected) return;
        const img = new Image(); img.alt = `${s.song.title} – nuty, strona ${i}`; img.src = u;
        img.onload = () => { el.innerHTML = ''; el.appendChild(img); };
        img.onerror = () => { el.innerHTML = '<div class="nload err">Nie udało się wyświetlić nut.</div>'; };
      } catch (e) {
        if (el.isConnected) el.innerHTML = `<div class="nload err">Nie udało się pobrać nut (${esc(e.message === 'Failed to fetch' ? 'brak internetu' : e.message)}). Nuty raz otwarte – lub pobrane w Ustawieniach – działają bez internetu.</div>`;
      }
    });
  }
  let notesDl = null; // { done, total, failed }
  function notesInfo() {
    return `${songs.filter(hasNotes).length} pieśni z nutami`;
  }
  async function downloadAllNotes() {
    if (notesDl) return;
    const all = songs.filter(x => x.notes && !x.song.abc); // zapis ABC jest w samej pieśni
    const urls = []; all.forEach(x => { for (let i = 1; i <= x.notes.n; i++) urls.push(noteUrl(x, i)); });
    notesDl = { done: 0, total: urls.length, failed: 0 };
    const upd = () => { const e = $('#notesdl'); if (e) e.textContent = notesDl ? `Pobieram nuty… ${notesDl.done}/${notesDl.total}` : ''; };
    upd();
    let next = 0;
    const worker = async () => { while (next < urls.length) { const u = urls[next++]; try { const o = await noteObjectUrl(u); if (o && o.startsWith('blob:')) URL.revokeObjectURL(o); } catch (e) { notesDl.failed++; } notesDl.done++; upd(); } };
    await Promise.all([worker(), worker(), worker(), worker()]);
    // usuń stare wersje stron, których już nie ma w śpiewniku
    try { const c = await caches.open(NOTES_CACHE); const keep = new Set(urls); for (const k of await c.keys()) if (!keep.has(k.url)) await c.delete(k); } catch (e) { /* pomijam */ }
    const f = notesDl.failed; notesDl = null; upd();
    toast(f ? `Pobrano nuty, ale ${f} stron się nie udało – sprawdź internet` : 'Nuty pobrane – działają bez internetu');
  }

  // Pozycja bez tekstu: tytuł i odsyłacz do strony, na której są tekst i chwyty
  function linkView(s) {
    let host = ''; try { host = new URL(s.song.link).hostname; } catch (e) { /* zły adres */ }
    return `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button><h1>${esc(s.song.title)}<small>${esc(s.song.subtitle || '')}</small></h1>
      <button class="ib star${favs.has(s.id) ? ' on' : ''}" data-fav="${esc(s.id)}" aria-label="Ulubione">${icon('star', favs.has(s.id) ? '' : 'fill="none" stroke="currentColor" stroke-width="1.6"')}</button></div>
      <main><div class="wrap linkview"><p>Tekst i chwyty tej piosenki są na stronie ${esc(host)}.</p><button class="btn" id="l-open">Otwórz ${esc(host)}</button>
      <p class="d">Masz własny tekst z chwytami? Dodaj go, a piosenka otworzy się tutaj, także bez internetu.</p><button class="btn sec2" id="l-add">Dodaj własny tekst</button></div></main>`;
  }
  function renderSongView() {
    const s = byId[view.id];
    if (!s) return '<div class="empty">Nie ma takiej pieśni.</div>';
    if (s.song.link && !Kol.hasText(s.song)) return linkView(s);
    const p = prefs(s.id);
    const mode = p.c || settings.chords;
    const vOn = variantOn(s);
    const r = Kol.renderSong(songFor(s), { transpose: p.t, notation: settings.notation, chords: mode, repeatChords: settings.repeatChords });
    view.rendered = r;
    const nm = notesOn(s);
    const capoInfo = [];
    if (mode === 'easy' && r.capo) capoInfo.push(`<span class="capo">Kapodaster: ${r.capo}. próg</span>`);
    if (mode !== 'easy' && s.song.capo) capoInfo.push(`<span class="capo">Kapodaster: ${s.song.capo}. próg (wg źródła)</span>`);
    // nuty bywają w innej tonacji niż akordy w tekście – przycisk przestawia akordy tak, żeby się zgadzały
    const nt = notesShift(s);
    if (p.t && p.t !== nt) capoInfo.push(`<span class="capo">Transpozycja ${p.t > 0 ? '+' : ''}${p.t}</span>`);
    if (nt !== null && r.hasChords && mode !== 'hide') capoInfo.push(p.t === nt ? '<button class="capo tonotes on" id="tonotes" data-t="0">Tonacja jak w nutach · cofnij</button>' : `<button class="capo tonotes" id="tonotes" data-t="${nt}">Dopasuj akordy do nut (${nt > 0 ? '+' : '−'}${Math.abs(nt)})</button>`);
    const varBox = mode !== 'hide' && r.hasChords ? variantSwitch(s) : '';
    const sv = songFor(s);
    const strumBox = sv.strum && mode !== 'hide' ? `<button class="strumbox" id="strumhelp" aria-label="Bicie – wyjaśnienie"><span class="lbl">Bicie${sv.time ? ' · ' + esc(sv.time) : ''}</span>${Kol.strumHtml(sv.strum, sv.time)}${sv.strumNote ? `<span class="note">${esc(sv.strumNote)}</span>` : ''}</button>` : '';
    const live = Session.active && Session.current && Session.current.id === s.id;
    const modeLabel = { show: 'Akordy', easy: 'Łatwe', hide: 'Bez' }[mode];
    const uke = settings.instrument === 'ukulele';
    const chordsPanel = panel === 'chords' && r.hasChords && mode !== 'hide' ? `<div class="panel chordbar"><button class="instr" id="instr" aria-label="Zmień instrument">${uke ? 'Ukulele' : 'Gitara'}<small>zmień</small></button>${r.chordsUsed.map(n => {
      const c = Kol.parseChord(n, settings.notation); const v = c ? voicingsFor(c) : [];
      return `<div class="chordbox" data-diag="${esc(n)}"><div class="nm">${esc(n)}</div>${v[0] ? Kol.diagramSvg(v[0], { size: 64 }) : '<div class="lv">?</div>'}<div class="lv">${v.length > 1 ? v.length + ' wersje' : (v[0] ? v[0].level : '')}</div></div>`;
    }).join('')}</div>` : '';
    const speedPanel = `<div class="panel speed${panel === 'speed' || auto.on ? '' : ' hidden'}" id="speedpanel">
        <span class="speedlbl">Prędkość</span>
        <button class="ib sp" data-sp="-1" aria-label="Wolniej">${icon('minus')}</button>
        <input type="range" id="speed" min="${SPEED_MIN}" max="${SPEED_MAX}" step="1" value="${p.l}">
        <button class="ib sp" data-sp="1" aria-label="Szybciej">${icon('plus')}</button>
        <b id="speedv" class="speedv">${p.l}</b></div>`;
    return `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button>
      <h1>${esc(s.song.title)}<small>${esc([s.song.subtitle, SOURCE_NAMES[s.src]].filter(Boolean).join(' · '))}</small></h1>
      ${Session.active ? `<button class="ib${live ? ' on' : ''}" id="cast" aria-label="Pokaż gościom">${icon('cast')}</button>` : ''}
      <button class="ib star${favs.has(s.id) ? ' on' : ''}" data-fav="${esc(s.id)}" aria-label="Ulubione">${icon('star', favs.has(s.id) ? '' : 'fill="none" stroke="currentColor" stroke-width="1.6"')}</button>
      <button class="ib" id="songmenu" aria-label="Więcej">${icon('more')}</button></div>
      <main>${nm ? notesHtml(s) : `<div class="wrap"><div class="song${mode === 'hide' ? ' no-chords' : ''}" id="songtext">
      ${capoInfo.length || s.song.source ? `<div class="meta">${capoInfo.join('')}${s.song.source ? '<div>' + esc(s.song.source) + '</div>' : ''}</div>` : ''}${varBox}${strumBox}
      ${r.html}</div></div>`}</main>
      <div class="tools">${nm ? (settings.flute && abcOn(s) && panel === 'chords' ? '<div class="panel chordbar" id="flutebar"></div>' : '') : chordsPanel}${speedPanel}<div class="row${nm ? '' : ' txt'}">
        ${nm && !abcOn(s) ? '' : `<div class="grp"><button class="ib" data-tr="-1" aria-label="Obniż">${icon('minus')}</button><span class="v" id="trv">${nm && settings.flute ? '' : r.hasChords || nm ? (p.t > 0 ? '+' + p.t : p.t) : '—'}</span><button class="ib" data-tr="1" aria-label="Podwyższ">${icon('plus')}</button></div>
        ${nm ? '' : `<button class="btn sm sec2" id="mode" ${r.hasChords ? '' : 'disabled'}>${modeLabel}</button>`}`}
        ${hasNotes(s) ? `<button class="ib${nm ? ' on' : ''}" id="pnotes" aria-label="${nm ? 'Pokaż tekst' : 'Pokaż nuty'}">${icon('note')}</button>` : ''}
        ${nm && settings.flute && abcOn(s) ? `<button class="ib${panel === 'chords' ? ' on' : ''}" id="pchords" aria-label="Chwyty fletu">${icon('recorder')}</button>` : ''}
        ${nm ? '' : `<button class="ib${panel === 'chords' ? ' on' : ''}" id="pchords" aria-label="Chwyty" ${r.hasChords ? '' : 'disabled'}>${icon('guitar')}</button>`}
        <div class="grp fsgrp"><button class="ib" data-fs="-1" aria-label="Mniejsza czcionka"><span style="font-size:13px;font-weight:700">A−</span></button><button class="ib" data-fs="1" aria-label="Większa czcionka"><span style="font-size:17px;font-weight:700">A+</span></button></div>
        <button class="ib${auto.on ? ' on' : ''}" id="auto" aria-label="Autoprzewijanie">${icon(auto.on ? 'pause' : 'play')}</button>
      </div></div>`;
  }

  function changeFontSize(d) { settings.fontSize = Math.max(12, Math.min(40, settings.fontSize + d)); saveSettings(); applyTheme(); }
  function songMenu() {
    const s = byId[view.id];
    const inQueue = Session.active && Session.queue.some(q => q.id === s.id);
    sheet(`<h2>${esc(s.song.title)}</h2>
      ${notesOn(s) ? '' : `<div class="setrow"><div>Wielkość tekstu</div><div class="grp"><button class="ib" data-mfs="-1" aria-label="Mniejsza czcionka">${icon('minus')}</button><span class="v" id="m-fsv">${settings.fontSize}</span><button class="ib" data-mfs="1" aria-label="Większa czcionka">${icon('plus')}</button></div></div>`}
      <div class="setrow"><div>Powtarzaj chwyty w kolejnych zwrotkach<div class="d">dopisuje (na szaro) chwyty z pierwszej zwrotki i refrenu</div></div><button class="switch${settings.repeatChords ? ' on' : ''}" id="m-rep"></button></div>
      ${Session.active ? `<div class="setrow"><div>Pokazuj gościom to, co otwieram</div><button class="switch${settings.followMe ? ' on' : ''}" id="m-follow"></button></div>` : ''}
      <div class="btns" style="flex-direction:column;align-items:stretch">
      ${Session.active ? `<button class="btn" id="m-cast">${icon('cast', 'width="18" height="18"')} Pokaż gościom teraz</button>` : ''}
      ${Session.active && !inQueue ? '<button class="btn sec2" id="m-queue">Dodaj do kolejki</button>' : ''}
      <button class="btn sec2" id="m-speed">Prędkość autoprzewijania</button>
      <button class="btn sec2" id="m-edit">${s.src === 'u' ? 'Edytuj / wyślij do śpiewnika' : 'Edytuj (własna kopia) / zaproponuj poprawkę'}</button>
      ${s.modified ? '<button class="btn sec2" id="m-restore">Przywróć oryginał</button>' : ''}
      <button class="btn sec2" id="m-copy">Kopiuj tekst z akordami</button>
      <button class="btn sec2" id="m-print">${printList.includes(s.id) ? 'Usuń ze śpiewnika do druku' : 'Dodaj do śpiewnika do druku'}</button>
      </div>`, el => {
      el.querySelector('#m-print').addEventListener('click', () => {
        const i = printList.indexOf(s.id);
        if (i >= 0) printList.splice(i, 1); else printList.push(s.id);
        savePrint(); closeSheet();
        toast(i >= 0 ? 'Usunięto z wydruku' : `Dodano do wydruku (${printList.length})`);
      });
      $$('[data-mfs]', el).forEach(b => b.onclick = () => { changeFontSize(parseInt(b.dataset.mfs, 10)); el.querySelector('#m-fsv').textContent = settings.fontSize; });
      el.querySelector('#m-rep').addEventListener('click', e => {
        settings.repeatChords = !settings.repeatChords; saveSettings(); e.currentTarget.classList.toggle('on', settings.repeatChords);
        if (Session.active && Session.current) { Session.current.rep = settings.repeatChords; Session.sendState(); }
        keepScroll(render);
      });
      el.querySelector('#m-follow')?.addEventListener('click', e => { settings.followMe = !settings.followMe; saveSettings(); e.currentTarget.classList.toggle('on', settings.followMe); });
      el.querySelector('#m-cast')?.addEventListener('click', () => { Session.show(s.id, prefs(s.id).t); closeSheet(); render(); });
      el.querySelector('#m-queue')?.addEventListener('click', () => { Session.enqueue(s.id, null, settings.hostName); closeSheet(); toast('Dodano do kolejki'); });
      el.querySelector('#m-speed').addEventListener('click', () => { closeSheet(); panel = panel === 'speed' ? '' : 'speed'; store.set('panel', panel); keepScroll(render); });
      el.querySelector('#m-edit').addEventListener('click', () => { closeSheet(); go('add', { editId: s.id }); });
      el.querySelector('#m-restore')?.addEventListener('click', () => { delete userSongs[s.id]; store.set('userSongs', userSongs); loadSongs(); closeSheet(); Session.sendCatalog(); keepScroll(render); toast('Przywrócono oryginał'); });
      el.querySelector('#m-copy').addEventListener('click', () => { copyText(s.cho); closeSheet(); });
    });
  }

  function voicingsFor(c) { return settings.instrument === 'ukulele' ? Kol.ukeVoicings(c) : Kol.voicings(c); }

  function showDiagrams(name) {
    const c = Kol.parseChord(name, settings.notation);
    if (!c) return;
    const vs = voicingsFor(c);
    const flat = /^(As|Ab|Des|Db)/.test(name), alt = Kol.chordName(c, settings.notation === 'pl' ? 'int' : 'pl', 0, { as: flat, des: flat });
    sheet(`<h2>${esc(name)} <small style="color:var(--fg2);font-weight:400">(${esc(alt)})</small></h2>
      <div class="diags">${vs.map(v => `<div class="d">${Kol.diagramSvg(v, { size: 110 })}<div class="lv">${v.level}${v.base > 1 ? ' · ' + v.base + '. próg' : ''}</div></div>`).join('') || '<p>Brak diagramu dla tego chwytu.</p>'}</div>
      <p style="color:var(--fg2);font-size:13px">${settings.instrument === 'ukulele' ? 'Ukulele w stroju G C E A (struny od lewej: G, C, E, A). ' : ''}○ – pusta struna, × – nie grać, pasek – barré.</p>`);
  }

  function keepScroll(fn) { if (auto.on) commitAuto(); const y = window.scrollY; fn(); window.scrollTo(0, y); if (auto.on) auto.base = window.scrollY; }

  // Autoprzewijanie
  // Autoprzewijanie przesuwa tekst transformacją GPU o ułamki piksela (płynnie, bez „skakania” liter),
  // a pozycję strony aktualizuje dopiero po zatrzymaniu albo dotknięciu ekranu.
  function autoEl() { return $('#songtext') || $('#notes'); }
  function commitAuto() {
    const el = autoEl();
    if (el && auto.off) { el.style.transform = ''; window.scrollTo(0, auto.base + auto.off); }
    auto.base = window.scrollY; auto.off = 0;
  }
  function startAutoscroll() {
    if (auto.on) return;
    const el = autoEl(); if (!el) return;
    auto.on = true; auto.last = 0; auto.base = window.scrollY; auto.off = 0; auto.paused = false; auto.sync = 0;
    el.style.willChange = 'transform';
    const step = ts => {
      if (!auto.on) return;
      if (auto.last && !auto.paused) {
        const dt = Math.min(100, ts - auto.last);
        auto.off += speedPx(prefs(view.id).l) * dt / 1000;
        const max = document.documentElement.scrollHeight - window.innerHeight - auto.base;
        if (auto.off >= max) { auto.off = Math.max(0, max); stopAutoscroll(); updateAutoBtn(); return; }
        const cur = autoEl(); if (cur) { if (!cur.style.willChange) cur.style.willChange = 'transform'; cur.style.transform = `translate3d(0, ${-auto.off.toFixed(2)}px, 0)`; }
        if (ts - auto.sync > 400) { auto.sync = ts; syncTopLine(); }
      }
      auto.last = ts;
      auto.raf = requestAnimationFrame(step);
    };
    auto.raf = requestAnimationFrame(step);
    updateAutoBtn();
  }
  function stopAutoscroll() {
    if (auto.on) commitAuto();
    auto.on = false; cancelAnimationFrame(auto.raf);
    const el = autoEl(); if (el) { el.style.transform = ''; el.style.willChange = ''; }
    if (panel !== 'speed') $('#speedpanel')?.classList.add('hidden');
  }
  // Dotknięcie / kółko myszy w trakcie: przenosimy przesunięcie do zwykłego przewijania i wstrzymujemy do puszczenia palca
  window.addEventListener('touchstart', () => { if (auto.on) { commitAuto(); auto.paused = true; } }, { passive: true });
  window.addEventListener('touchend', () => { if (auto.on) { auto.base = window.scrollY; auto.off = 0; setTimeout(() => { if (auto.on) { auto.base = window.scrollY; auto.paused = false; } }, 250); } }, { passive: true });
  window.addEventListener('wheel', () => { if (auto.on) { commitAuto(); auto.paused = true; clearTimeout(auto.wt); auto.wt = setTimeout(() => { auto.base = window.scrollY; auto.paused = false; }, 300); } }, { passive: true });
  function updateAutoBtn() {
    const b = $('#auto'); if (b) { b.classList.toggle('on', auto.on); b.innerHTML = icon(auto.on ? 'pause' : 'play'); }
    if (auto.on) $('#speedpanel')?.classList.remove('hidden');
  }
  function setSpeed(level, announce) {
    const v = Math.max(SPEED_MIN, Math.min(SPEED_MAX, Math.round(level)));
    setPref(view.id, 'l', v);
    settings.speedLevel = v; saveSettings(); // ostatnio wybrana prędkość = domyślna dla innych pieśni
    const sl = $('#speed'); if (sl) sl.value = v;
    const sv = $('#speedv'); if (sv) sv.textContent = v;
    if (announce) toast('Prędkość: ' + v);
  }
  function changeSpeed(d) { setSpeed(prefs(view.id).l + d, !$('#speedpanel') || $('#speedpanel').classList.contains('hidden')); }
  function pageScroll(dir) { window.scrollBy({ top: dir * window.innerHeight * 0.6, behavior: 'smooth' }); }

  // Klawisze głośności (z Androida) i pedały/klawiatura
  window.hwKey = k => {
    if (view.name !== 'song') return false;
    if (auto.on) changeSpeed(k === 'up' ? 1 : -1); else pageScroll(k === 'up' ? -1 : 1);
    return true;
  };
  document.addEventListener('keydown', e => {
    if (view.name !== 'song' || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '')) return;
    if (['PageDown', 'ArrowDown', 'ArrowRight', ' '].includes(e.key)) { e.preventDefault(); auto.on ? changeSpeed(1) : pageScroll(1); }
    else if (['PageUp', 'ArrowUp', 'ArrowLeft'].includes(e.key)) { e.preventDefault(); auto.on ? changeSpeed(-1) : pageScroll(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); auto.on ? (stopAutoscroll(), updateAutoBtn()) : startAutoscroll(); }
  });

  // Wiersz widoczny u góry ekranu – do synchronizacji z gośćmi
  function topLine() {
    const top = ($('.top')?.offsetHeight || 56) + 8;
    for (const el of $$('#songtext .ln')) { const r = el.getBoundingClientRect(); if (r.bottom > top) return parseInt(el.dataset.li, 10); }
    return 0;
  }
  let scrollTimer = null;
  function syncTopLine() {
    if (view.name !== 'song' || !Session.active || !Session.current || Session.current.id !== view.id) return;
    const li = topLine(); if (li !== Session.current.li) { Session.current.li = li; Session.sendState(); }
  }
  window.addEventListener('scroll', () => {
    if (scrollTimer) return;
    scrollTimer = setTimeout(() => { scrollTimer = null; syncTopLine(); }, 350);
  }, { passive: true });

  // Czy pieśń jest w jakimś otwartym śpiewniku (np. kolęda ze śpiewnika Drogi) albo jest własna
  const openSongText = s => s.src === 'u' || s.books.some(b => !bookInfo(b).locked);
  const titleOnly = s => `{title: ${s.song.title}}\n{subtitle: ${s.song.subtitle}}\n{language: ${s.song.language || 'pl'}}\n`;

  // ---------- Sesja wspólnego śpiewania ----------
  const Session = {
    active: false, mode: null, ws: null, status: 'off', room: null, key: null, joinUrls: [], guests: {}, guestCount: 0,
    queue: [], allow: true, current: null, retry: 0, timer: null, lan: null,
    pending() { return this.active ? this.queue.length : 0; },
    start(mode) {
      this.stop(true); record('feat', 'sesja');
      this.mode = mode; this.active = true; this.queue = store.get('queue', []); this.guests = {}; this.guestCount = 0;
      if (mode === 'lan') {
        const r = native.json('startLan');
        if (!r || !r.ok) { this.active = false; toast(r && r.error ? r.error : 'Serwer w sieci lokalnej działa tylko w aplikacji na telefonie.'); render(); return; }
        this.lan = r; this.room = 'lan'; this.key = r.key || randomId(16);
        this.joinUrls = r.urls || [];
        this.wsUrl = `ws://127.0.0.1:${r.port}/ws`;
      } else {
        const saved = store.get('globalRoom', null);
        this.room = saved && saved.room || randomId(4, 'ABCDEFGHJKLMNPQRSTUVWXYZ');
        this.key = saved && saved.key || randomId(20);
        store.set('globalRoom', { room: this.room, key: this.key });
        const base = settings.serverUrl.replace(/\/+$/, '');
        this.joinUrls = [`${base}/?r=${this.room}`];
        this.wsUrl = base.replace(/^http/, 'ws') + '/ws';
      }
      this.connect();
      render();
    },
    newRoom() { store.set('globalRoom', null); this.start('global'); },
    connect() {
      if (!this.active) return;
      const url = `${this.wsUrl}?role=host&room=${encodeURIComponent(this.room)}&key=${encodeURIComponent(this.key)}`;
      this.status = 'connecting'; this.updateStatus();
      let ws;
      try { ws = new WebSocket(url); } catch (e) { this.status = 'error'; this.lastError = e.message; this.updateStatus(); this.scheduleReconnect(); return; }
      this.ws = ws;
      ws.onopen = () => { this.status = 'on'; this.retry = 0; this.updateStatus(); this.sendCatalog(); this.sendState(); };
      ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } this.onMessage(m); };
      ws.onclose = ev => { if (this.ws !== ws) return; this.ws = null; if (this.active) { this.status = 'error'; this.lastError = ev.reason || ''; this.updateStatus(); this.scheduleReconnect(); } };
      ws.onerror = () => { /* onclose obsłuży */ };
    },
    scheduleReconnect() { clearTimeout(this.timer); this.retry = Math.min(this.retry + 1, 6); this.timer = setTimeout(() => this.connect(), 1000 * this.retry); },
    stop(silent) {
      clearTimeout(this.timer);
      const ws = this.ws; this.ws = null;
      if (ws) { try { ws.send(JSON.stringify({ t: 'end' })); } catch (e) { /* */ } try { ws.close(); } catch (e) { /* */ } }
      if (this.mode === 'lan') native.call('stopLan');
      this.active = false; this.mode = null; this.status = 'off'; this.current = null;
      if (!silent) render();
    },
    send(obj) { if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify(obj)); return true; } return false; },
    sendCatalog() {
      if (!this.active) return;
      // Goście dostają pieśni z wybranych śpiewników. Z zamkniętego idą same tytuły, a tekst dopiero przy śpiewaniu.
      this.send({ t: 'catalog', songs: songs.filter(s => this.offers(s)).map(s => (openSongText(s) ? { id: s.id, cho: s.cho, src: s.src } : { id: s.id, cho: titleOnly(s), src: s.src, stub: true })) });
    },
    books() { const b = settings.sessionBooks || [book]; const ok = b.filter(bookOn); return ok.length ? ok : [book]; },
    offers(s) { const b = this.books(); return s.books.some(x => b.includes(x)); },
    // Tekst śpiewanej pieśni, gdy gość nie ma go w katalogu (zamknięty albo niewybrany śpiewnik)
    currentObj() {
      const c = this.current, s = c && byId[c.id];
      return s && !(this.offers(s) && openSongText(s)) ? Object.assign({}, c, { cho: s.cho }) : c;
    },
    stateObj() {
      const q = this.sortedQueue().map(x => ({ id: x.id, votes: x.voters.length, voters: x.voters, names: x.names.slice(0, 6) }));
      return { t: 'state', room: this.room, host: settings.hostName, allow: this.allow, current: this.currentObj(), queue: q, guests: this.guestCount, join: this.joinUrls[0] || '', notation: settings.notation };
    },
    sendState() { if (this.active) this.send(this.stateObj()); store.set('queue', this.queue); },
    sortedQueue() { return this.queue.slice().sort((a, b) => b.voters.length - a.voters.length || a.at - b.at); },
    show(id, transpose) {
      const p = prefs(id);
      this.current = { id, t: transpose === undefined ? p.t : transpose, li: 0, mode: p.c || settings.chords, rep: settings.repeatChords, v: byId[id] ? variantOn(byId[id]) : false };
      this.queue = this.queue.filter(q => q.id !== id);
      this.sendState();
    },
    enqueue(id, gid, name) {
      let q = this.queue.find(x => x.id === id);
      if (!q) { q = { id, voters: [], names: [], at: Date.now() }; this.queue.push(q); }
      const voter = gid || 'host';
      if (!q.voters.includes(voter)) { q.voters.push(voter); if (name && !q.names.includes(name)) q.names.push(name); }
      this.sendState();
    },
    unvote(id, gid) {
      const q = this.queue.find(x => x.id === id); if (!q) return;
      const i = q.voters.indexOf(gid); if (i >= 0) { q.voters.splice(i, 1); const nm = this.guests[gid]; if (nm) q.names = q.names.filter(n => n !== nm); }
      if (!q.voters.length) this.queue = this.queue.filter(x => x !== q);
      this.sendState();
    },
    onMessage(m) {
      if (m.t === 'join') { this.guests[m.gid] = m.name || 'Gość'; this.guestCount = m.count; this.refreshUi(); this.sendState(); }
      else if (m.t === 'leave') { this.guestCount = m.count; this.refreshUi(); this.sendState(); }
      else if (m.t === 'count') { this.guestCount = m.count; this.refreshUi(); }
      else if (m.t === 'error') { toast(m.msg || 'Błąd serwera'); if (m.fatal) { this.lastError = m.msg; if (m.code === 'room-taken') { store.set('globalRoom', null); } this.stop(); } }
      else if (m.t === 'guest') {
        const msg = m.msg || {}; const name = (msg.name || m.name || 'Gość').slice(0, 30);
        this.guests[m.gid] = name;
        if (msg.a === 'propose' || msg.a === 'vote') {
          if (!this.allow && msg.a === 'propose' && !this.queue.some(q => q.id === msg.id)) { this.send({ t: 'to', gid: m.gid, msg: { t: 'notice', msg: 'Prowadzący wyłączył proponowanie.' } }); return; }
          if (!byId[msg.id] || !this.offers(byId[msg.id])) return;
          this.enqueue(msg.id, m.gid, name);
          if (msg.a === 'propose') toast(`${name} proponuje: ${byId[msg.id].song.title}`);
          this.refreshUi();
        } else if (msg.a === 'unvote') { this.unvote(msg.id, m.gid); this.refreshUi(); }
      }
    },
    updateStatus() { const el = $('#sstatus'); if (el) el.outerHTML = this.statusHtml(); },
    statusHtml() {
      const map = { on: ['on', 'Połączono'], connecting: ['warn', 'Łączenie…'], error: ['warn', 'Brak połączenia – ponawiam' + (this.lastError ? ' (' + esc(this.lastError) + ')' : '')], off: ['', 'Wyłączona'] };
      const [cls, txt] = map[this.status] || map.off;
      return `<span class="status" id="sstatus"><span class="dot ${cls}"></span>${txt}</span>`;
    },
    refreshUi() {
      if (view.name === 'session') keepScroll(render);
      else if (view.name === 'list') { const h = $('.top h1 small'); if (h) h.textContent = `${countText()} · sesja: ${this.guestCount} os.`; const b = $('[data-go=session]'); if (b) b.innerHTML = icon('group') + (this.pending() ? `<span class="badge">${this.pending()}</span>` : ''); }
    },
  };

  function qrSvg(text, cell) {
    try {
      const qr = qrcode(0, 'M'); qr.addData(text); qr.make();
      return qr.createSvgTag({ cellSize: cell || 6, margin: 2, scalable: true });
    } catch (e) { return ''; }
  }

  function renderSession() {
    const S = Session;
    let body = '';
    if (!S.active) {
      body = `${native.has ? `<div class="card"><h2>W tej samej sieci Wi-Fi</h2>
        <p>Telefon staje się serwerem. Goście skanują kod QR i widzą tekst w przeglądarce – bez instalowania i bez internetu. Działa też, gdy włączysz na tym telefonie hotspot.</p>
        <div class="btns"><button class="btn" id="s-lan">Rozpocznij w Wi-Fi</button></div></div>` : ''}
        <div class="card"><h2>Sesja globalna (przez internet)</h2>
        <p>Goście w dowolnym miejscu dołączają przez internet – kodem QR albo linkiem.</p>
        <div class="btns"><button class="btn" id="s-global">Rozpocznij globalną</button></div></div>
        <div class="card"><h2>Jak to działa</h2><p>Goście widzą aktualną pieśń (z chwytami lub bez), mogą proponować kolejne i głosować. Ty wybierasz, co śpiewacie. Na telewizorze lub laptopie otwórz ten sam adres i włącz „Tryb ekranu”.</p></div>`;
    } else {
      const url = S.joinUrls[0] || '';
      const cur = S.current && byId[S.current.id];
      const q = S.sortedQueue();
      body = `<div class="card" style="text-align:center">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">${S.statusHtml()}<span class="status">${icon('group', 'width="16" height="16"')} ${S.guestCount} ${S.guestCount === 1 ? 'osoba' : 'osób'}</span></div>
        ${url ? `<div class="qr">${qrSvg(url)}</div>` : '<p class="err">Nie znaleziono adresu w sieci. Połącz telefon z Wi-Fi albo włącz hotspot.</p>'}
        <div class="urls" style="margin-top:8px">${S.joinUrls.map(u => `<div>${esc(u)}</div>`).join('')}</div>
        ${S.mode === 'global' ? `<p>Kod sesji: <b style="font-size:22px;letter-spacing:3px">${esc(S.room)}</b></p>` : ''}
        <div class="btns" style="justify-content:center"><button class="btn sm sec2" id="s-copy">Kopiuj link</button><button class="btn sm sec2" id="s-tv">Link do ekranu/TV</button>${S.mode === 'global' ? '<button class="btn sm sec2" id="s-new">Nowy kod</button>' : ''}</div></div>
        <div class="card"><h2>Teraz śpiewamy</h2>${cur ? `<div class="item"><div class="main" data-open="${esc(cur.id)}"><div class="t">${esc(cur.song.title)}</div><div class="s">dotknij, by otworzyć</div></div></div>` : '<p>Nic. Otwórz pieśń i wybierz „Pokaż gościom” albo wybierz z kolejki.</p>'}
        <div class="setrow"><div>Pokazuj gościom to, co otwieram</div><button class="switch${settings.followMe ? ' on' : ''}" id="s-follow"></button></div>
        <div class="setrow"><div>Goście mogą proponować pieśni</div><button class="switch${S.allow ? ' on' : ''}" id="s-allow"></button></div>
        ${booksNow().length > 1 ? `<div class="setrow"><div>Z których śpiewników<div class="d">na żywo widać każdą pieśń, którą otworzysz</div></div><div class="grp">${booksNow().map(b => `<button class="chip${S.books().includes(b.id) ? ' on' : ''}" data-sbook="${b.id}" aria-pressed="${S.books().includes(b.id)}">${b.name}</button>`).join('')}</div></div>` : ''}</div>
        <div class="card"><h2>Propozycje (${q.length})</h2>
        ${q.length ? `<ul class="queue">${q.map(x => { const s = byId[x.id]; if (!s) return ''; return `<li><div class="votes">${x.voters.length}<small>głosy</small></div><div class="main"><div class="t">${esc(s.song.title)}</div><div class="s" style="font-size:13px;color:var(--fg2)">${esc(x.names.join(', '))}</div></div><button class="btn sm" data-sing="${esc(x.id)}">Śpiewaj</button><button class="ib" data-unq="${esc(x.id)}" aria-label="Usuń">${icon('close')}</button></li>`; }).join('')}</ul>
          <div class="btns"><button class="btn" data-sing="${esc(q[0].id)}">Następna: ${esc(byId[q[0].id] ? byId[q[0].id].song.title : '')}</button></div>` : '<p>Brak propozycji. Goście mogą je zgłaszać ze swoich telefonów.</p>'}</div>
        <div class="btns" style="margin:12px 0"><button class="btn sec2" id="s-stop">Zakończ sesję</button></div>`;
    }
    return `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button><h1>Wspólne śpiewanie<small>${Session.active ? (Session.mode === 'lan' ? 'Sieć lokalna' : 'Sesja globalna') : 'Wybierz rodzaj sesji'}</small></h1></div>
      <main><div class="wrap">${body}</div></main>`;
  }

  // ---------- Dodawanie / edycja ----------
  // Śpiewnik nowej albo edytowanej pieśni: wybrany w formularzu, zapisany w pieśni albo teraz otwarty
  function draftBook() { return view.abook || (view.editId && byId[view.editId] ? byId[view.editId].books[0] : book); }
  function withBook(cho) {
    const b = draftBook(), had = Kol.parseSong(cho).songbook;
    if (view.abook ? had.length === 1 && had[0] === b : had.length || view.editId) return cho; // bez zmiany
    const line = `{songbook: ${b}}`, rest = cho.replace(/^\{songbook:.*\}\n?/gm, '');
    return /^\{(title|t):.*\}$/m.test(rest) ? rest.replace(/^(\{(?:title|t):.*\})$/m, `$1\n${line}`) : line + '\n' + rest;
  }
  function renderAdd() {
    const editing = view.editId ? byId[view.editId] : null;
    const text = view.draft !== undefined ? view.draft : (editing ? editing.cho : '');
    const mine = songs.filter(s => s.src === 'u' || s.modified);
    return `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button><h1>${editing ? 'Edycja pieśni' : 'Dodaj pieśń'}<small>${editing ? esc(editing.song.title) : 'ze zdjęcia, z tekstu albo z pomocą czatu AI'}</small></h1></div>
      <main><div class="wrap">
      ${editing ? '' : `<div class="card"><h2>Skąd wziąć pieśń?</h2>
        <div class="addways">
          <button class="addway" id="w-photo">${icon('camera', 'width="26" height="26"')}<b>Zdjęcie lub zrzut ekranu</b><span>Zrób zdjęcie śpiewnika albo wybierz zrzut ekranu – tekst i akordy rozpozna ${native.has ? 'telefon' : 'przeglądarka'}, bez wysyłania zdjęcia.</span></button>
          <button class="addway" id="w-paste">${icon('paste', 'width="26" height="26"')}<b>Skopiowany tekst</b><span>Wklej tekst ze strony – akordy nad wierszami albo obok tekstu zostaną rozpoznane same.</span></button>
          <button class="addway" id="w-ai">${icon('chat', 'width="26" height="26"')}<b>Z pomocą czatu AI</b><span>Przy trudnych zdjęciach (pismo odręczne, nuty, kilka stron): skopiuj prompt do czatu AI, a wynik wklej poniżej.</span></button>
        </div>
        <div id="a-ai" class="${view.aiOpen ? '' : 'hidden'}" style="margin-top:12px">
          <p>Skopiuj prompt i wklej go do czatu AI (np. Claude) razem ze zdjęciem śpiewnika, zrzutem strony albo tekstem pieśni. Wynik wklej w pole „Tekst pieśni”.</p>
          <div class="btns"><button class="btn" id="a-copy">Kopiuj prompt</button><button class="btn sec2" id="a-show">Pokaż prompt</button><button class="btn sec2" id="a-claude">Otwórz Claude</button></div>
          <div id="a-prompt" class="pre hidden" style="margin-top:10px">${esc(Kol.AI_PROMPT)}</div></div></div>`}
      <div class="card"><h2>Tekst pieśni</h2>
        <textarea id="a-text" spellcheck="false" placeholder="{title: …}&#10;&#10;1. Tekst zwrotki | C G">${esc(text)}</textarea>
        <div class="btns"><button class="btn sec2 sm" id="a-paste">Wklej ze schowka</button><button class="btn sec2 sm" id="a-photo">${icon('camera', 'width="16" height="16"')} Ze zdjęcia / zrzutu</button><button class="btn sec2 sm" id="a-file">Z pliku…</button></div>
        <div id="a-err" class="err"></div>
        <div class="preview song" id="a-prev"></div>
        <div class="setrow"><div>Śpiewnik</div><div class="seg-ctl">${booksNow().map(b => `<button data-abook="${b.id}" class="${draftBook() === b.id ? 'on' : ''}">${b.name}</button>`).join('')}</div></div>
        <div class="btns"><button class="btn" id="a-save">Zapisz</button>${editing && editing.src === 'u' ? '<button class="btn sec2" id="a-del">Usuń pieśń</button>' : ''}</div></div>
      <div class="card"><h2>${editing && editing.src !== 'u' ? 'Zaproponuj poprawkę dla wszystkich' : 'Wyślij do wspólnego śpiewnika'}</h2>
        <p class="d">${editing && editing.src !== 'u' ? 'Twoja wersja trafi do administratora. Po zatwierdzeniu zobaczą ją wszyscy użytkownicy.' : 'Pieśń trafi do administratora. Po zatwierdzeniu pojawi się u wszystkich użytkowników.'}</p>
        <input id="a-author" type="text" placeholder="Twoje imię (opcjonalnie)" value="${esc(store.get('proposeAuthor', ''))}" maxlength="60" class="inp">
        <textarea id="a-note" class="inp" placeholder="Uwagi dla administratora, np. źródło tekstu (opcjonalnie)" maxlength="1000" style="min-height:64px;font-family:inherit"></textarea>
        <div class="btns"><button class="btn sec2" id="a-propose">Wyślij propozycję</button></div></div>
      ${editing ? '' : `<div class="card"><h2>Twoje pieśni (${mine.length})</h2>
        ${mine.length ? `<ul class="list">${mine.map(s => `<li class="item"><div class="main" data-open="${esc(s.id)}"><div class="t">${esc(s.song.title)}</div><div class="s">${s.modified ? 'zmieniona wbudowana' : 'dodana'}</div></div><button class="ib" data-edit="${esc(s.id)}" aria-label="Edytuj">${icon('edit')}</button></li>`).join('')}</ul>` : '<p>Brak. Dodane pieśni zapisują się tylko na tym telefonie – zrób kopię przyciskiem poniżej.</p>'}
        <div class="btns"><button class="btn sec2 sm" id="a-export" ${mine.length ? '' : 'disabled'}>Eksportuj kopię</button><button class="btn sec2 sm" id="a-import">Importuj kopię</button></div></div>`}
      </div></main>`;
  }
  function updatePreview() {
    const ta = $('#a-text'); if (!ta) return;
    view.draft = ta.value;
    const prev = $('#a-prev'), err = $('#a-err');
    if (!ta.value.trim()) { prev.innerHTML = ''; err.textContent = ''; return; }
    try {
      const song = Kol.parseSong(extractCode(ta.value));
      const r = Kol.renderSong(song, { notation: settings.notation });
      prev.innerHTML = `<div style="font-weight:700;font-size:1.1em">${esc(song.title)}</div>${r.html}`;
      err.textContent = /\{title:/.test(ta.value) ? '' : 'Brak {title: …} – tytułem zostanie pierwszy wiersz.';
    } catch (e) { err.textContent = 'Błąd: ' + e.message; }
  }
  function extractCode(t) {
    const m = /```[a-z]*\n([\s\S]*?)```/i.exec(t);
    return (m ? m[1] : t).trim() + '\n';
  }
  function saveDraft() {
    const ta = $('#a-text');
    let cho = extractCode(ta.value);
    if (!cho.trim()) { toast('Wklej tekst pieśni'); return; }
    cho = withBook(cho);
    const song = Kol.parseSong(cho);
    let id = view.editId;
    if (!id) {
      id = 'u/' + Kol.slugify(song.title) + '-' + randomId(4);
    }
    userSongs[id] = cho; store.set('userSongs', userSongs);
    loadSongs(); Session.sendCatalog();
    view.draft = undefined;
    toast('Zapisano: ' + song.title);
    stack.pop(); view = { name: 'song', id }; stack.push({ name: 'list' }); render(); window.scrollTo(0, 0);
  }
  function importText(name, text) {
    try {
      if (/^\s*[\[{]/.test(text) && /"cho"|"songs"/.test(text)) {
        const data = JSON.parse(text);
        const arr = Array.isArray(data) ? data : (data.songs || []);
        let n = 0;
        for (const x of arr) if (x && x.cho) { userSongs[x.id && /^u\/|\//.test(x.id) ? x.id : 'u/' + Kol.slugify(Kol.parseSong(x.cho).title) + '-' + randomId(4)] = x.cho; n++; }
        if (data.favs) data.favs.forEach(f => favs.add(f));
        store.set('userSongs', userSongs); store.set('favs', Array.from(favs)); loadSongs(); Session.sendCatalog();
        toast('Zaimportowano pieśni: ' + n); render();
      } else {
        view.draft = text; render(); toast('Wczytano ' + (name || 'plik') + ' – sprawdź i zapisz');
      }
    } catch (e) { toast('Nie udało się wczytać: ' + e.message); }
  }
  nativeHandlers.file = d => { if (d && d.text !== undefined) importText(d.name, d.text); };
  function pickFile() {
    if (native.has) { native.call('pickFile'); return; }
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.cho,.txt,.json,.chopro,.pro,text/*,application/json';
    inp.onchange = () => { const f = inp.files[0]; if (!f) return; f.text().then(t => importText(f.name, t)); };
    inp.click();
  }
  function exportMine() {
    const mine = Object.keys(userSongs).map(id => ({ id, cho: userSongs[id] }));
    const data = JSON.stringify({ app: 'spiewajmy', version: 1, exported: new Date().toISOString(), songs: mine, favs: Array.from(favs) }, null, 1);
    const name = 'spiewajmy-kopia-' + new Date().toISOString().slice(0, 10) + '.json';
    if (native.has) native.call('shareFile', name, 'application/json', data);
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' })); a.download = name; a.click(); }
  }

  // ---------- Aktualizacja samych pieśni ----------
  function bookInfoText(id) {
    if (!allowed(id)) return 'niedostępny na tym urządzeniu';
    const b = bookBase(id);
    const d = b.version ? new Date(b.version * 1000).toLocaleString('pl-PL', { dateStyle: 'medium', timeStyle: 'short' }) : '';
    return b.songs.length ? `${b.songs.length} pieśni${d ? ' · ' + d : ''}` : b.version ? 'jeszcze pusty' : 'jeszcze niepobrany';
  }
  async function request(path, opt, ms) {
    const ctrl = new AbortController(); const to = setTimeout(() => ctrl.abort(), ms || 20000);
    try {
      const r = await fetch(serverBase() + path, Object.assign({ cache: 'no-store', signal: ctrl.signal }, opt));
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status, unknown: !!j.unknown });
      return j;
    } finally { clearTimeout(to); }
  }
  const post = (path, body) => request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...authHeaders() }, body: JSON.stringify(body) });
  const problem = e => (e.name === 'AbortError' ? 'serwer nie odpowiada' : e instanceof TypeError ? 'brak internetu' : e.message);

  // ---------- Statystyki (tylko za zgodą) ----------
  let usage = store.get('usage', {}); // dzień -> { open, min, songs, feat }
  let usageTimer = null;
  function record(kind, key, n) {
    if (consent !== true) return;
    const d = new Date(), day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const t = usage[day] ||= { open: 0, min: 0, songs: {}, feat: {} };
    if (key) t[kind][key] = (t[kind][key] || 0) + 1; else t[kind] += n || 1;
    clearTimeout(usageTimer); usageTimer = setTimeout(() => store.set('usage', usage), 1000);
  }
  function hardware() {
    const n = native.json('deviceInfo'); if (n) return n;
    const ua = navigator.userAgent, small = Math.min(screen.width, screen.height);
    const system = isIOS ? (small >= 700 ? 'iPadOS' : 'iOS') : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'inny';
    const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox|FxiOS/.test(ua) ? 'Firefox' : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'inna';
    const kind = navigator.maxTouchPoints > 0 && /iOS|iPadOS|Android/.test(system) ? (small >= 600 ? 'tablet' : 'phone') : 'desktop';
    return { model: isIOS ? (small >= 700 ? 'iPad' : 'iPhone') : (/Android[^;]*;\s*([^;)]+)/.exec(ua) || [])[1] || system, system, browser, kind };
  }

  // ---------- Zgłoszenie do serwera ----------
  let syncing = null, syncError = '', lastSync = 0;
  const appVersion = () => (native.json('appInfo') || {}).version || WEB_VERSION || 'web';
  function setPerm(j) {
    const before = JSON.stringify(perm);
    perm = { state: j.state, books: j.books || {} }; store.set('perm', perm);
    if (perm.state === 'wipe') { wipe(); return true; }
    if (JSON.stringify(perm) === before) return false;
    for (const b of BOOKS) if (!allowed(b.id)) { remote[b.id] = null; store.del('book.' + b.id); dropNotes(); } // bez zgody pieśni znikają z urządzenia
    loadSongs();
    if (view.name === 'song' && !byId[view.id]) { stopAutoscroll(); stack.length = 0; view = { name: 'list' }; }
    if (perm.state !== 'ok' && Session.active) Session.stop(true);
    if (Session.current && !byId[Session.current.id]) Session.current = null;
    Session.queue = Session.queue.filter(q => byId[q.id]); Session.sendCatalog(); Session.sendState();
    return true;
  }
  async function dropNotes() {
    try { const c = await caches.open(NOTES_CACHE); for (const k of await c.keys()) if (!linkSongs.some(s => k.url.includes('/notes/' + s.id + '/'))) await c.delete(k); } catch (e) { /* brak pamięci podręcznej */ }
  }
  /** Administrator wyłączył aplikację: usuń z niej wszystko oprócz identyfikatora i zaproponuj odinstalowanie. */
  function wipe() {
    if (store.get('wiped', false)) return;
    Session.stop(true);
    const keep = dev;
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('kol.')) localStorage.removeItem(k); } catch (e) { /* */ }
    dev = keep; store.set('dev', dev); store.set('perm', perm); store.set('wiped', true); store.set('consent', false);
    consent = false; userSongs = {}; favs = new Set(); recent = []; printList = []; songPrefs = {}; usage = {};
    for (const b of BOOKS) remote[b.id] = null;
    caches?.keys?.().then(ks => ks.forEach(k => { if (k.startsWith('koledujmy-nuty')) caches.delete(k); })).catch(() => {});
    stack.length = 0; view = { name: 'list' }; loadSongs();
    if (native.has) setTimeout(() => native.call('requestUninstall'), 1200);
  }
  function syncDevice(manual) { return syncing ||= doSync(manual).finally(() => { syncing = null; }); }
  async function doSync(manual) {
    let changed = false; syncError = '';
    try {
      const info = { version: appVersion(), platform: native.has ? 'android' : 'web' };
      if (!dev) {
        const j = await post('/api/device/register', info);
        dev = { id: j.id, key: j.key }; store.set('dev', dev); changed = setPerm(j) || true;
      }
      const sent = consent === true ? JSON.parse(JSON.stringify(usage)) : null, had = sent && Object.keys(sent).length;
      if (had && !store.get('batch', '')) store.set('batch', randomId(12));
      const j = await post('/api/device/sync', { ...info, consent, ...(consent === true ? { hw: hardware(), days: had ? sent : {}, batch: had ? store.get('batch', '') : '' } : {}) });
      lastSync = Date.now();
      if (had) { // odejmij to, co wysłane; w międzyczasie mogło coś dojść
        for (const [day, x] of Object.entries(sent)) {
          const t = usage[day]; if (!t) continue;
          t.open -= x.open; t.min -= x.min;
          for (const k of ['songs', 'feat']) for (const [id, n] of Object.entries(x[k])) if ((t[k][id] -= n) <= 0) delete t[k][id];
          if (t.open <= 0 && t.min <= 0 && !Object.keys(t.songs).length && !Object.keys(t.feat).length) delete usage[day];
        }
        store.set('usage', usage); store.del('batch');
      }
      if (perm && perm.state === 'wipe' && j.state !== 'wipe') store.del('wiped');
      changed = setPerm(j) || changed;
    } catch (e) {
      if (e.unknown && dev) { dev = null; store.del('dev'); syncing = null; return doSync(manual); } // serwer nie zna urządzenia: zgłoś się od nowa
      syncError = problem(e);
    }
    if (perm && perm.state === 'ok' && BOOKS.some(b => allowed(b.id) && !bookBase(b.id).version)) await checkSongs(false);
    if (changed || gate() || $('#gate')) keepScroll(render);
    return !syncError;
  }

  // ---------- Ekrany, które muszą być przed śpiewnikiem ----------
  function gate() {
    if (!dev || !perm) return 'start';
    if (perm.state !== 'ok') return perm.state;
    if (consent === null) return 'consent';
    return '';
  }
  const STATS_TEXT = `<ul class="plain"><li>które pieśni i funkcje są najpopularniejsze — pomagają w rozwoju śpiewnika</li><li>rodzaj urządzenia i wersja aplikacji — ułatwiają naprawianie problemów</li><li>przybliżona lokalizacja (kraj/miasto) na podstawie połączenia z internetem — bez dostępu do GPS</li></ul>`;
  const idHtml = () => (dev ? `<div class="devid"><div><small>Identyfikator urządzenia</small><b>${dev.id.slice(0, 4)}-${dev.id.slice(4)}</b></div><button class="btn sm sec2" data-shareid>${icon('share', 'width="16" height="16"')} Udostępnij</button></div>` : '');
  function shareId() {
    const text = `Śpiewajmy, identyfikator mojego urządzenia: ${dev.id.slice(0, 4)}-${dev.id.slice(4)}`;
    if (native.has) native.call('shareText', text);
    else if (navigator.share) navigator.share({ text }).catch(() => {});
    else copyText(text);
  }
  function renderGate(g) {
    const T = {
      start: ['Witaj w Śpiewajmy', syncError ? `<p>Przy pierwszym uruchomieniu potrzebny jest internet: aplikacja zgłasza się do serwera po śpiewniki. Teraz to się nie udało (${esc(syncError)}).</p>` : '<p>Łączę się z serwerem i przygotowuję śpiewniki…</p>'],
      wait: ['Czekamy na zgodę', '<p>To urządzenie jest zgłoszone. Śpiewniki pojawią się, gdy administrator je zatwierdzi. Możesz wysłać mu identyfikator.</p>'],
      off: ['Dostęp jest wyłączony', '<p>Administrator wyłączył śpiewniki na tym urządzeniu. Jeśli to pomyłka, wyślij mu identyfikator.</p>'],
      wipe: ['Aplikacja została wyłączona', `<p>Administrator zakończył jej działanie na tym urządzeniu. Pieśni i ustawienia zostały usunięte.</p>${native.has ? '<div class="btns"><button class="btn" id="g-uninstall">Odinstaluj aplikację</button></div>' : '<p>Możesz usunąć ikonę z ekranu początkowego.</p>'}`],
      consent: ['Pomóż rozwijać śpiewnik', `<p>Anonimowe statystyki pomagają ulepszać Śpiewajmy. Zobaczy je tylko administrator:</p>${STATS_TEXT}<p>Aplikacja działa tak samo niezależnie od Twojej decyzji. Możesz ją zmienić w Ustawieniach.</p>
        <div class="btns two"><button class="btn sec2" data-consent="0">Nie teraz</button><button class="btn sec2" data-consent="1">Zgadzam się</button></div>`],
    }[g];
    return `<main id="gate"><div class="wrap gate"><p class="brand big">Śpiewajmy</p><h1>${T[0]}</h1>${T[1]}
      ${g === 'consent' || (g === 'start' && !syncError) ? '' : `<div class="btns"><button class="btn${g === 'start' ? '' : ' sec2'}" id="g-retry">Sprawdź ponownie</button></div>`}${g === 'start' ? '' : idHtml()}</div></main>`;
  }
  function setConsent(on) { consent = on; store.set('consent', on); if (on) record('open'); syncDevice(); }
  function bindGate() {
    $('#g-retry')?.addEventListener('click', async e => { e.currentTarget.disabled = true; const ok = await syncDevice(true); keepScroll(render); if (!ok) toast('Nie udało się: ' + syncError); });
    $('#g-uninstall')?.addEventListener('click', () => native.call('requestUninstall'));
    $$('[data-consent]').forEach(b => b.onclick = () => { setConsent(b.dataset.consent === '1'); render(); window.scrollTo(0, 0); afterGate(); });
    $$('[data-shareid]').forEach(b => b.onclick = shareId);
  }

  async function fetchBook(id, ms) {
    const data = await request(`/songs/${channel()}/${id}.json?t=${Date.now()}`, { headers: authHeaders() }, ms);
    if (!data || !Array.isArray(data.songs) || (data.format || 1) > SONGS_FORMAT) throw new Error('ten śpiewnik wymaga nowszej wersji aplikacji');
    return data;
  }
  function saveBook(id, data) { remote[id] = { version: data.version, songs: data.songs }; store.set('book.' + id, remote[id]); }
  let songsChecking = false;
  // Pobieramy też dozwolone, ale wyłączone śpiewniki, żeby odsyłacz z Brewiarza+ działał bez internetu
  async function checkSongs(manual) {
    if (songsChecking || !dev) return;
    songsChecking = true;
    const ids = BOOKS.filter(b => allowed(b.id)).map(b => b.id);
    let changed = 0, failed = '';
    try {
      const first = !ids.some(id => bookBase(id).version);
      const res = await Promise.allSettled(ids.map(id => fetchBook(id)));
      res.forEach((r, i) => {
        if (r.status === 'fulfilled') { if (r.value.version > bookBase(ids[i]).version) { saveBook(ids[i], r.value); changed++; } }
        else failed = problem(r.reason);
      });
      if (!failed) store.set('lastSongsCheck', Date.now());
      if (changed) { loadSongs(); Session.sendCatalog(); if (['list', 'settings'].includes(view.name)) keepScroll(render); }
      if (failed) { if (manual || first) toast('Nie udało się pobrać pieśni: ' + failed); }
      else if (changed && !first) toast('Zaktualizowano pieśni');
      else if (manual) toast('Masz najnowsze pieśni');
    } finally { songsChecking = false; }
  }

  // ---------- Odsyłacze z innych aplikacji (np. Brewiarz+) ----------
  // spiewajmy://otworz?ref=Ps%2023 · ?nr=117 · ?piesn=neo/117-oto-pan-jest-mym-pasterzem
  // W przeglądarce te same parametry po #: https://…/app/#ref=Ps%2023
  // Wyłączony śpiewnik otwiera się wyjątkowo, jeśli urządzenie ma na niego zgodę; zakładka się nie włącza.
  let waitingLink = '';
  async function openLink(link) {
    const m = /[?#](.*)$/.exec(String(link || '')); if (!m) return false;
    const q = new URLSearchParams(m[1]);
    const id = (q.get('piesn') || '').trim(), nr = parseInt(q.get('nr'), 10) || 0, ref = (q.get('ref') || '').trim().slice(0, 60);
    if (!id && !nr && !ref) return false;
    if (gate()) { waitingLink = link; return true; } // najpierw zgłoszenie do serwera i pytanie o statystyki
    const need = id ? { neo: 'neo', ogn: 'ognisko' }[id.split('/')[0]] || 'koledy' : 'neo';
    closeSheet(); stopAutoscroll();
    if (!bookOn(need) && !byId[id]) {
      if (!allowed(need)) { stack.length = 0; view = { name: 'list' }; render(); toast(`Śpiewnik „${bookInfo(need).name}” jest niedostępny na tym urządzeniu`); return true; }
      if (!bookBase(need).version) {
        toast('Pobieram śpiewnik…');
        try { saveBook(need, await fetchBook(need)); } catch (e) { toast('Nie udało się pobrać śpiewnika: ' + problem(e)); return true; }
      }
      linkBooks.add(need); loadSongs();
    }
    const hits = id ? linkSongs.filter(s => s.id === id) : nr ? linkSongs.filter(s => s.id.startsWith('neo/') && s.song.number === nr) : linkSongs.filter(s => Kol.matchesRef(s.song.ref, ref));
    stack.length = 0; view = { name: 'list' }; listQuery = ''; listRef = '';
    record('feat', 'odsylacz');
    if (hits.length === 1) { render(); openSong(hits[0].id); }
    else { listRef = hits.length ? ref : ''; render(); window.scrollTo(0, 0); if (!hits.length) toast('Nie ma śpiewu do: ' + (ref || nr || id)); }
    return true;
  }
  nativeHandlers.link = l => openLink(typeof l === 'string' ? l : l && l.url);
  window.addEventListener('hashchange', () => { const h = location.hash; if (/^#(ref|nr|piesn)=/.test(h)) { history.replaceState(null, '', location.pathname); openLink(h); } });
  function afterGate() { if (!gate() && waitingLink) { const l = waitingLink; waitingLink = ''; openLink(l); } }

  // ---------- Ustawienia ----------
  let updateInfo = null; let updateState = '';
  function renderSettings() {
    const info = native.json('appInfo') || { version: 'przeglądarka', code: 0, channel: '' };
    const seg = (key, opts) => `<div class="seg-ctl">${opts.map(([v, n]) => `<button data-set="${key}" data-val="${v}" class="${String(settings[key]) === String(v) ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    const sw = key => `<button class="switch${settings[key] ? ' on' : ''}" data-toggle="${key}"></button>`;
    return `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button><h1>Ustawienia</h1></div>
      <main><div class="wrap">
      <div class="card"><h2>Wygląd</h2>
        <div class="setrow"><div>Motyw</div>${seg('theme', [['auto', 'Auto'], ['light', 'Jasny'], ['dark', 'Ciemny']])}</div>
        <div class="setrow"><div>Wielkość tekstu</div><div class="grp"><button class="ib" data-fsset="-1">${icon('minus')}</button><span class="v">${settings.fontSize}</span><button class="ib" data-fsset="1">${icon('plus')}</button></div></div>
        <div class="setrow"><div>Nie wygaszaj ekranu<div class="d">podczas śpiewania i sesji</div></div>${sw('keepScreenOn')}</div></div>
      <div class="card"><h2>Akordy</h2>
        <div class="setrow"><div>Zapis akordów<div class="d">polski: a, H, B · międzynarodowy: Am, B, Bb</div></div>${seg('notation', [['pl', 'Polski'], ['int', 'Międzynar.']])}</div>
        <div class="setrow"><div>Domyślnie</div>${seg('chords', [['show', 'Akordy'], ['easy', 'Łatwe'], ['hide', 'Bez']])}</div>
        <div class="setrow"><div>Diagramy chwytów<div class="d">ukulele w stroju G C E A</div></div>${seg('instrument', [['guitar', 'Gitara'], ['ukulele', 'Ukulele']])}</div>
        <div class="setrow"><div>Powtarzaj chwyty w kolejnych zwrotkach<div class="d">szare chwyty z pierwszej zwrotki i refrenu – także nad tekstem (według sylab)</div></div>${sw('repeatChords')}</div>
        <div class="setrow"><div>Prostsze akordy, gdy są<div class="d">niektóre pieśni mają drugą wersję z mniejszą liczbą akordów (${songs.filter(simpleVariant).length}); przełącznik jest też nad tekstem pieśni</div></div>${sw('simpleChords')}</div>
        ${native.has ? `<div class="setrow"><div>Klawisze głośności przewijają<div class="d">bez autoprzewijania: strona w dół/górę; z nim: prędkość</div></div>${sw('volumeKeys')}</div>` : ''}</div>
      <div class="card"><h2>Nuty</h2>
        <div class="setrow"><div>Tryb z nutami<div class="d">pokazuj nuty zamiast tekstu z akordami, gdy pieśń je ma (${notesInfo()}); przycisk ♪ przy pieśni przełącza widok</div></div>${sw('notesMode')}</div>
        <div class="setrow"><div>Nuty bez internetu<div class="d">otwarte nuty zapisują się same; możesz też pobrać wszystkie naraz (kilka MB)</div></div></div>
        <div class="btns"><button class="btn sec2 sm" id="s-notesdl">Pobierz wszystkie nuty</button><span id="notesdl" class="d"></span></div></div>
      <div class="card"><h2>Wspólne śpiewanie</h2>
        <label class="f">Twoje imię (widzą je goście)</label><input type="text" id="set-host" value="${esc(settings.hostName)}"></div>
      ${native.has ? `<div class="card"><h2>Aktualizacje</h2>
        <div class="setrow"><div>Wersja<div class="d">${esc(info.version)}${info.channel === 'test' ? ' (testowa)' : ''}</div></div></div>
        <div class="setrow"><div>Kanał<div class="d">testowe = każda zmiana, stabilne = wydania</div></div>${seg('channel', [['stable', 'Stabilne'], ['test', 'Testowe']])}</div>
        <div id="upd">${updateHtml()}</div></div>` : ''}
      <div class="card" id="books"><h2>Śpiewniki</h2>
        ${BOOKS.map(b => `<div class="setrow"><div>${esc(b.full)}<div class="d">${bookInfoText(b.id)}</div></div>${allowed(b.id) ? `<button class="switch${settings.books.includes(b.id) ? ' on' : ''}" data-bookon="${b.id}" aria-label="${esc(b.full)}"></button>` : ''}</div>`).join('')}
        <div class="setrow"><div>Aktualizuj pieśni automatycznie<div class="d">nowe i poprawione pieśni bez instalowania nowej wersji aplikacji</div></div>${sw('autoSongs')}</div>
        <div class="btns"><button class="btn sec2 sm" id="s-songs">Sprawdź nowe pieśni</button></div></div>
      <div class="card"><div class="setrow"><div>Statystyki używania<div class="d">pomagają rozwijać śpiewnik</div></div><button class="switch${consent === true ? ' on' : ''}" id="s-consent" aria-label="Statystyki używania"></button></div>
        <details><summary>Co zbieramy</summary>${STATS_TEXT}</details>
        <details class="dev-details"><summary class="d">To urządzenie</summary>${idHtml()}</details></div>
      </div></main>`;
  }
  function updateHtml() {
    if (!native.has) return `<p>Aplikacja internetowa${WEB_VERSION ? ' ' + esc(WEB_VERSION) : ''} – aktualizuje się sama przy uruchomieniu z internetem.</p>${'serviceWorker' in navigator ? '<div class="btns"><button class="btn sec2" id="u-web">Sprawdź teraz</button></div>' : ''}`;
    if (updateState === 'checking') return '<p>Sprawdzam…</p>';
    if (updateState === 'downloading') return `<p>Pobieram… <b id="updp">${updateInfo && updateInfo.p ? Math.round(updateInfo.p * 100) + '%' : ''}</b></p>`;
    if (updateState === 'ready') return '<div class="btns"><button class="btn" id="u-install">Zainstaluj</button></div>';
    if (updateInfo && updateInfo.available) return `<p>Dostępna wersja <b>${esc(updateInfo.version)}</b>${updateInfo.prerelease ? ' (testowa)' : ''}</p>${updateInfo.notes ? `<div class="pre">${esc(updateInfo.notes)}</div>` : ''}<div class="btns"><button class="btn" id="u-download">Pobierz i zainstaluj</button></div>`;
    if (updateInfo && updateInfo.error) return `<p class="err">${esc(updateInfo.error)}</p><div class="btns"><button class="btn sec2" id="u-check">Sprawdź ponownie</button></div>`;
    return `<p>${updateInfo && updateInfo.checked ? 'Masz najnowszą wersję.' : ''}</p><div class="btns"><button class="btn sec2" id="u-check">Sprawdź aktualizacje</button></div>`;
  }
  function refreshUpd() { const u = $('#upd'); if (u) { u.innerHTML = updateHtml(); bindUpdate(); } renderBanner(); }
  function checkUpdate(silent) {
    if (!native.has) return;
    updateState = 'checking'; if (!silent) refreshUpd();
    native.call('checkUpdate', settings.channel === 'test');
  }
  nativeHandlers.update = d => {
    updateState = ''; updateInfo = Object.assign({ checked: true }, d || {});
    store.set('lastUpdateCheck', Date.now());
    refreshUpd();
  };
  nativeHandlers.updateProgress = d => { updateState = 'downloading'; updateInfo = Object.assign(updateInfo || {}, { p: d.p }); const el = $('#updp'); if (el) el.textContent = Math.round(d.p * 100) + '%'; else refreshUpd(); };
  nativeHandlers.updateReady = () => { updateState = 'ready'; refreshUpd(); native.call('installUpdate'); };
  nativeHandlers.updateError = d => { updateState = ''; updateInfo = { error: d && d.error || 'Błąd aktualizacji' }; refreshUpd(); };
  function bindUpdate() {
    $('#u-web')?.addEventListener('click', async () => {
      try { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.update(); toast(r && (r.installing || r.waiting) ? 'Pobieram nową wersję…' : 'Masz najnowszą wersję'); } catch (e) { toast('Brak połączenia'); }
    });
    $('#u-check')?.addEventListener('click', () => checkUpdate(false));
    $('#u-download')?.addEventListener('click', () => { updateState = 'downloading'; refreshUpd(); native.call('downloadUpdate'); });
    $('#u-install')?.addEventListener('click', () => native.call('installUpdate'));
  }
  function renderBanner() {
    const b = $('#banner');
    if (!native.has && webUpdate && view.name !== 'song') {
      b.innerHTML = '<div class="banner"><div style="flex:1">Jest nowa wersja aplikacji</div><button class="btn sm" id="b-reload">Odśwież</button></div>';
      $('#b-reload').onclick = () => location.reload();
    } else if (!native.has && isIOS && !standalone && view.name === 'list' && !store.get('iosHintClosed', false)) {
      b.innerHTML = `<div class="banner"><div style="flex:1">Zainstaluj śpiewnik: w Safari stuknij <b>Udostępnij</b> ${icon('share', 'width="16" height="16" style="vertical-align:-3px"')} (w iOS 26 pod przyciskiem <b>•••</b>) i wybierz <b>Do ekranu początkowego</b>. Będzie działał bez internetu.</div><button class="ib" id="b-close" aria-label="Zamknij">${icon('close')}</button></div>`;
      $('#b-close').onclick = () => { store.set('iosHintClosed', true); renderBanner(); };
    } else if (updateInfo && updateInfo.available && view.name === 'list' && updateState !== 'downloading') {
      b.innerHTML = `<div class="banner"><div style="flex:1">Nowa wersja ${esc(updateInfo.version)}</div><button class="btn sm" id="b-upd">Aktualizuj</button></div>`;
      $('#b-upd').onclick = () => { go('settings'); updateState = 'downloading'; refreshUpd(); native.call('downloadUpdate'); };
    } else b.innerHTML = '';
  }

  // ---------- Obsługa zdarzeń ----------
  function bind() {
    $$('[data-shareid]').forEach(b => b.onclick = shareId);
    $$('[data-back]').forEach(b => b.onclick = () => { if (!back()) native.call('exitApp'); });
    $$('[data-go]').forEach(b => b.onclick = () => { view.scroll = window.scrollY; go(b.dataset.go); });
    $$('[data-open]').forEach(b => b.onclick = () => openSong(b.dataset.open));
    $$('[data-edit]').forEach(b => b.onclick = () => go('add', { editId: b.dataset.edit }));
    $$('[data-fav]').forEach(b => b.onclick = e => {
      e.stopPropagation(); toggleFav(b.dataset.fav);
      const on = favs.has(b.dataset.fav); b.classList.toggle('on', on);
      b.innerHTML = icon('star', on ? '' : 'fill="none" stroke="currentColor" stroke-width="1.6"');
      if (view.name === 'list' && listFilter === 'fav') refreshList();
    });
    if (view.name === 'list') {
      const q = $('#q');
      q.oninput = () => { listQuery = q.value; if (listRef) { listRef = ''; $('.refbar')?.remove(); $('.chips').classList.remove('hidden'); } refreshList(); bindListItems(); };
      $$('[data-book]').forEach(b => b.onclick = () => { setBook(b.dataset.book); listRef = ''; render(); window.scrollTo(0, 0); });
      $('#ref-off')?.addEventListener('click', () => { listRef = ''; setBook(bookOn('neo') ? 'neo' : book); render(); });
      $$('[data-filter]').forEach(b => b.onclick = () => { setFilter(b.dataset.filter); $$('[data-filter]').forEach(x => x.classList.toggle('on', x === b)); refreshList(); bindListItems(); });
      bindListItems();
    }
    if (view.name === 'song') bindSong();
    if (view.name === 'session') bindSession();
    if (view.name === 'add') bindAdd();
    if (view.name === 'settings') bindSettings();
    if (view.name === 'print') bindPrint();
    if (view.name === 'tuner') { record('feat', 'stroik'); } if (view.name === 'tuner') KolTuner.mount($('#tuner'), {
      notation: settings.notation, load: () => store.get('tuner', null), save: v => store.set('tuner', v),
      openSettings: native.has ? () => native.call('openAppSettings') : null,
    });
  }
  function bindListItems() {
    $('#clear-recent')?.addEventListener('click', () => confirmSheet('Wyczyścić historię ostatnio wyświetlanych?', () => { recent = []; store.set('recent', recent); refreshList(); bindListItems(); }));
    $$('#list [data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
    $$('#list [data-open]').forEach(b => b.onclick = () => openSong(b.dataset.open));
    $$('#list [data-fav]').forEach(b => b.onclick = e => {
      e.stopPropagation(); toggleFav(b.dataset.fav); const on = favs.has(b.dataset.fav); b.classList.toggle('on', on);
      b.innerHTML = icon('star', on ? '' : 'fill="none" stroke="currentColor" stroke-width="1.6"');
      if (listFilter === 'fav') { refreshList(); bindListItems(); }
    });
  }
  function openSong(id) {
    view.scroll = window.scrollY;
    if (Session.active && settings.followMe) Session.show(id);
    go('song', { id });
  }
  function bindSong() {
    const id = view.id;
    if ($('#l-open')) { $('#l-open').onclick = () => openUrl(byId[id].song.link); $('#l-add').onclick = () => go('add', { editId: id }); return; }
    const setTranspose = t => {
      record('feat', 'transpozycja');
      setPref(id, 't', t);
      if (Session.active && Session.current && Session.current.id === id) { Session.current.t = t; Session.sendState(); }
      keepScroll(render);
    };
    const fluteOn = () => settings.flute && !!$('#abcout');
    const fluteStep = d => { if (!window.ABCJS) return; const s = byId[id], m = KolMelody.MAX_SHIFT; setPref(id, 'f', Math.max(-m, Math.min(m, fluteShift(s) + d))); renderAbc(s); };
    $$('[data-names]').forEach(b => b.onclick = () => { settings.noteNames = b.dataset.names; saveSettings(); if (settings.noteNames !== 'off') record('feat', 'litery'); keepScroll(render); });
    $('#flute')?.addEventListener('click', () => { settings.flute = !settings.flute; saveSettings(); if (settings.flute) record('feat', 'flet'); keepScroll(render); });
    $('#noteshelp')?.addEventListener('click', notesHelp);
    $$('[data-tr]').forEach(b => b.onclick = () => fluteOn() ? fluteStep(parseInt(b.dataset.tr, 10)) : setTranspose(((prefs(id).t + parseInt(b.dataset.tr, 10)) + 18) % 12 - 6));
    $('#tonotes')?.addEventListener('click', e => { const t = parseInt(e.currentTarget.dataset.t, 10); setTranspose(t); toast(t ? 'Akordy w tonacji nut' : 'Akordy w tonacji śpiewnika'); });
    $('#mode')?.addEventListener('click', () => {
      const order = ['show', 'easy', 'hide']; const cur = prefs(id).c || settings.chords;
      const next = order[(order.indexOf(cur) + 1) % 3]; setPref(id, 'c', next);
      if (Session.active && Session.current && Session.current.id === id) { Session.current.mode = next; Session.sendState(); }
      keepScroll(render); toast({ show: 'Akordy oryginalne', easy: 'Łatwe chwyty (z kapodastrem)', hide: 'Bez akordów' }[next]);
    });
    $$('[data-var]').forEach(b => b.onclick = () => {
      const on = b.dataset.var === '1';
      setPref(id, 'v', on === variantDefault(byId[id]) ? null : on);
      if (Session.active && Session.current && Session.current.id === id) { Session.current.v = on; Session.sendState(); }
      keepScroll(render);
    });
    $('#pchords')?.addEventListener('click', () => { panel = panel === 'chords' ? '' : 'chords'; store.set('panel', panel); keepScroll(render); });
    $('#strumhelp')?.addEventListener('click', () => sheet(`<h2>Jak czytać bicie</h2>
      <p><b>↓</b> – uderzenie w dół (od najgrubszej struny), <b>↑</b> – w górę (ruch powrotny, lżej), <b>·</b> – ręka przechodzi w powietrzu bez uderzenia, <b>✕</b> – stłumienie strun wnętrzem dłoni.</p>
      <p>Cyfry pod strzałkami to liczenie taktu: grube cyfry (1, 2, 3…) wypadają na kolejne miary, „i” pomiędzy nimi. W metrum 6/8 liczymy wszystkie ósemki: 1 2 3 4 5 6.</p>
      <p>Ręka cały czas porusza się równo w dół i w górę jak wahadło – przy pauzach też, tylko nie dotyka strun. Pierwsze uderzenie taktu zagraj nieco mocniej.</p>
      <p style="color:var(--fg2);font-size:13px">To propozycja – przy śpiewie w grupie najważniejsze jest równe tempo. Gdy bicie sprawia trudność, uderzaj po prostu raz w dół na każdą miarę.</p>`));
    $('#instr')?.addEventListener('click', () => { settings.instrument = settings.instrument === 'ukulele' ? 'guitar' : 'ukulele'; saveSettings(); keepScroll(render); toast(settings.instrument === 'ukulele' ? 'Chwyty na ukulele' : 'Chwyty na gitarę'); });
    $$('[data-fs]').forEach(b => b.onclick = () => {
      const d = parseInt(b.dataset.fs, 10);
      if ($('#notes')) {
        settings.notesZoom = Math.max($('#abcout') ? 50 : 100, Math.min(300, settings.notesZoom + d * ($('#abcout') ? 10 : 25))); saveSettings();
        if ($('#abcout')) renderAbc(byId[id]); else $('#notes').style.setProperty('--nz', settings.notesZoom + '%');
        return;
      }
      changeFontSize(d);
    });
    $('#pnotes')?.addEventListener('click', () => { const s = byId[id]; const on = !notesOn(s); if (on) record('feat', 'nuty'); setPref(id, 'n', on === !!settings.notesMode ? null : on); render(); window.scrollTo(0, 0); });
    if ($('#abcout')) renderAbc(byId[id]); else if ($('#notes')) loadNotes(byId[id]);
    $('#nswap')?.addEventListener('click', () => { scanOf = scanOf === id ? null : id; render(); });
    $('#auto').onclick = () => { if (auto.on) { stopAutoscroll(); updateAutoBtn(); } else { record('feat', 'przewijanie'); startAutoscroll(); } };
    $('#songmenu').onclick = songMenu;
    $('#cast')?.addEventListener('click', () => { Session.show(id, prefs(id).t); $('#cast').classList.add('on'); toast('Goście widzą tę pieśń'); });
    $$('[data-diag]').forEach(b => b.onclick = () => showDiagrams(b.dataset.diag));
    $$('#songtext .cn').forEach(b => b.onclick = () => showDiagrams(b.dataset.ch));
    const sp = $('#speed');
    if (sp) sp.oninput = () => setSpeed(parseInt(sp.value, 10), false);
    $$('[data-sp]').forEach(b => b.onclick = () => changeSpeed(parseInt(b.dataset.sp, 10)));
  }
  function bindSession() {
    $('#s-lan')?.addEventListener('click', () => Session.start('lan'));
    $('#s-global')?.addEventListener('click', () => Session.start('global'));
    $('#s-new')?.addEventListener('click', () => Session.newRoom());
    $('#s-stop')?.addEventListener('click', () => { Session.stop(); });
    $('#s-copy')?.addEventListener('click', () => copyText(Session.joinUrls[0] || ''));
    $('#s-tv')?.addEventListener('click', () => { const u = Session.joinUrls[0] || ''; copyText(u + (u.includes('?') ? '&' : '?') + 'tv=1'); });
    $('#s-follow')?.addEventListener('click', e => { settings.followMe = !settings.followMe; saveSettings(); e.currentTarget.classList.toggle('on', settings.followMe); });
    $$('[data-sbook]').forEach(b => b.onclick = () => {
      const cur = Session.books(), id = b.dataset.sbook, next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
      if (!next.length) { toast('Zostaw co najmniej jeden śpiewnik'); return; }
      settings.sessionBooks = next; saveSettings(); Session.sendCatalog(); Session.sendState(); keepScroll(render);
    });
    $('#s-allow')?.addEventListener('click', e => { Session.allow = !Session.allow; e.currentTarget.classList.toggle('on', Session.allow); Session.sendState(); });
    $$('[data-sing]').forEach(b => b.onclick = () => { const id = b.dataset.sing; Session.show(id); view.scroll = window.scrollY; go('song', { id }); });
    $$('[data-unq]').forEach(b => b.onclick = () => { Session.queue = Session.queue.filter(q => q.id !== b.dataset.unq); Session.sendState(); keepScroll(render); });
  }
  function bindAdd() {
    $('#a-copy')?.addEventListener('click', () => copyText(Kol.AI_PROMPT));
    $('#a-show')?.addEventListener('click', () => $('#a-prompt').classList.toggle('hidden'));
    $('#a-claude')?.addEventListener('click', () => { copyText(Kol.AI_PROMPT); openUrl('https://claude.ai/new'); });
    const ta = $('#a-text'); let t = null;
    ta.oninput = () => { clearTimeout(t); t = setTimeout(updatePreview, 250); };
    $('#a-paste').onclick = () => {
      const v = native.call('paste');
      if (typeof v === 'string') { ta.value = v; convertPlain(false); updatePreview(); }
      else if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(x => { ta.value = x; convertPlain(false); updatePreview(); }, () => toast('Wklej długim przytrzymaniem pola'));
    };
    $('#a-file').onclick = pickFile;
    ta.addEventListener('paste', () => setTimeout(() => convertPlain(false), 0));
    $('#a-photo').onclick = photoMenu;
    $('#w-photo')?.addEventListener('click', photoMenu);
    $('#w-paste')?.addEventListener('click', () => { $('#a-paste').click(); $('#a-text').scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    $('#w-ai')?.addEventListener('click', () => { view.aiOpen = !view.aiOpen; $('#a-ai').classList.toggle('hidden', !view.aiOpen); });
    $$('[data-abook]').forEach(b => b.onclick = () => { view.abook = b.dataset.abook; $$('[data-abook]').forEach(x => x.classList.toggle('on', x === b)); });
    $('#a-propose').onclick = propose;
    $('#a-save').onclick = saveDraft;
    $('#a-del')?.addEventListener('click', () => {
      if (!confirmSheet('Usunąć tę pieśń?', () => {
        delete userSongs[view.editId]; store.set('userSongs', userSongs); favs.delete(view.editId); store.set('favs', Array.from(favs)); loadSongs(); Session.sendCatalog();
        view.draft = undefined; stack.length = 0; view = { name: 'list' }; render(); toast('Usunięto');
      })) { /* */ }
    });
    $('#a-export')?.addEventListener('click', exportMine);
    $('#a-import')?.addEventListener('click', pickFile);
    updatePreview();
  }
  // Zwykły tekst (akordy nad wierszami / obok) → format śpiewnika
  function convertPlain(fromPhoto) {
    const ta = $('#a-text'); if (!ta) return;
    const conv = Kol.fromPlainText(ta.value);
    if (!conv) return;
    ta.value = conv; updatePreview();
    toast(fromPhoto ? 'Rozpoznano tekst – sprawdź akordy i tytuł' : 'Rozpoznano układ pieśni – sprawdź podgląd');
  }
  function photoMenu() {
    if (native.has) {
      sheet(`<h2>Pieśń ze zdjęcia</h2><p class="d">Tekst rozpoznaje telefon (bez wysyłania zdjęcia). Najlepiej działa ostre zdjęcie lub zrzut ekranu, prosto, z całą stroną w kadrze.</p>
        <div class="btns" style="flex-direction:column;align-items:stretch"><button class="btn" id="o-cam">Zrób zdjęcie</button><button class="btn sec2" id="o-gal">Wybierz zdjęcie lub zrzut ekranu</button></div>`, el => {
        el.querySelector('#o-cam').onclick = () => { closeSheet(); native.call('ocrImage', 'camera'); };
        el.querySelector('#o-gal').onclick = () => { closeSheet(); native.call('ocrImage', 'gallery'); };
      });
      return;
    }
    // Przeglądarka: rozpoznawanie tekstu w przeglądarce (Tesseract, pobierany przy pierwszym użyciu)
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
    inp.onchange = () => { const f = inp.files[0]; if (f) webOcr(f); };
    inp.click();
  }
  nativeHandlers.ocr = d => {
    if (!d || d.cancel) return;
    if (d.error) { toast(d.error); return; }
    ocrResult(d.lines || []);
  };
  function ocrResult(lines) {
    if (!lines.length) { toast('Nie znaleziono tekstu na zdjęciu'); return; }
    const text = Kol.ocrToText(lines);
    if (view.name !== 'add') go('add');
    const ta = $('#a-text'); if (!ta) return;
    ta.value = text;
    if (!Kol.fromPlainText(text)) { ta.value = '{title: Nowa pieśń}\n\n' + text; updatePreview(); toast('Rozpoznano tekst – sprawdź go'); }
    else convertPlain(true);
  }
  let tesseract = null;
  function webOcr(file) {
    toast('Rozpoznaję tekst… (za pierwszym razem pobieram ok. 5 MB)');
    const load = tesseract || (tesseract = new Promise((ok, no) => {
      const sc = document.createElement('script'); sc.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      sc.onload = () => ok(window.Tesseract); sc.onerror = () => { tesseract = null; no(new Error('Brak połączenia')); };
      document.head.appendChild(sc);
    }));
    load.then(T => T.recognize(file, 'pol')).then(r => {
      const lines = (r.data.lines || []).map(l => ({ els: (l.words || []).map(w => ({ t: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1 })) }));
      ocrResult(lines);
    }).catch(e => toast('Nie udało się rozpoznać tekstu: ' + e.message));
  }
  // Propozycja pieśni / poprawki dla wszystkich (do administratora na serwerze)
  function propose() {
    const ta = $('#a-text');
    const cho = withBook(extractCode(ta.value));
    if (cho.trim().length < 20) { toast('Najpierw wpisz tekst pieśni'); return; }
    const author = $('#a-author').value.trim(), note = $('#a-note').value.trim();
    store.set('proposeAuthor', author);
    const editing = view.editId ? byId[view.editId] : null;
    const baseId = editing && editing.src !== 'u' ? view.editId : '';
    const btn = $('#a-propose'); btn.disabled = true;
    fetch(settings.serverUrl.replace(/\/+$/, '') + '/api/propose', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cho, baseId, author, note, app: (native.json('appInfo') || {}).version || WEB_VERSION || 'web' }),
    }).then(r => r.json().then(j => ({ ok: r.ok, j }))).then(({ ok, j }) => {
      btn.disabled = false;
      if (!ok) { toast(j.error || 'Nie udało się wysłać'); return; }
      $('#a-note').value = '';
      toast('Dziękujemy! Propozycja czeka na zatwierdzenie');
    }).catch(() => { btn.disabled = false; toast('Brak połączenia z serwerem'); });
  }
  function confirmSheet(text, yes) {
    sheet(`<h2>${esc(text)}</h2><div class="btns"><button class="btn" id="c-yes">Tak</button><button class="btn sec2" id="c-no">Anuluj</button></div>`, el => {
      el.querySelector('#c-yes').onclick = () => { closeSheet(); yes(); };
      el.querySelector('#c-no').onclick = closeSheet;
    });
    return true;
  }
  function bindSettings() {
    $('#s-notesdl')?.addEventListener('click', () => { if (!('caches' in window)) { toast('Ta przeglądarka nie zapisuje nut'); return; } downloadAllNotes(); });
    $$('[data-set]').forEach(b => b.onclick = () => {
      settings[b.dataset.set] = b.dataset.val; saveSettings(); applyTheme();
      if (b.dataset.set === 'notation') Session.sendState();
      if (b.dataset.set === 'channel') { updateInfo = null; checkUpdate(false); for (const x of BOOKS) { remote[x.id] = null; store.del('book.' + x.id); } loadSongs(); checkSongs(false); }
      keepScroll(render);
    });
    $$('[data-toggle]').forEach(b => b.onclick = () => { settings[b.dataset.toggle] = !settings[b.dataset.toggle]; saveSettings(); b.classList.toggle('on', settings[b.dataset.toggle]); });
    $$('[data-fsset]').forEach(b => b.onclick = () => { settings.fontSize = Math.max(12, Math.min(40, settings.fontSize + parseInt(b.dataset.fsset, 10))); saveSettings(); applyTheme(); keepScroll(render); });
    $('#s-songs')?.addEventListener('click', () => checkSongs(true));
    $('#s-consent')?.addEventListener('click', () => { setConsent(consent !== true); keepScroll(render); toast(consent ? 'Statystyki włączone' : 'Statystyki wyłączone, dane zostaną usunięte'); });
    $$('[data-bookon]').forEach(b => b.onclick = () => {
      const id = b.dataset.bookon, on = settings.books.includes(id);
      if (on && booksNow().length < 2) { toast('Zostaw co najmniej jeden śpiewnik'); return; }
      settings.books = on ? settings.books.filter(x => x !== id) : [...settings.books, id];
      saveSettings(); loadSongs(); Session.sendCatalog(); keepScroll(render);
    });
    $('#set-host').onchange = e => { settings.hostName = e.target.value.trim() || 'Prowadzący'; saveSettings(); Session.sendState(); };
    bindUpdate();
  }

  // ---------- Śpiewnik do druku (PDF) ----------
  function renderPrint() {
    printList = printList.filter(id => byId[id]);
    const o = printOpts;
    const pseg = (key, opts) => `<div class="seg-ctl">${opts.map(([v, n]) => `<button data-pset="${key}" data-val="${v}" class="${o[key] === v ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    const psw = key => `<button class="switch${o[key] ? ' on' : ''}" data-ptoggle="${key}"></button>`;
    const rows = printList.map((id, i) => `<li class="pitem"><span class="pn">${i + 1}.</span><span class="pt">${esc(byId[id].song.title)}${prefs(id).t ? ` <small>(transp. ${prefs(id).t > 0 ? '+' : ''}${prefs(id).t})</small>` : ''}</span>
      <button class="ib" data-pmove="${i}:-1" aria-label="W górę"${i ? '' : ' disabled'}>${icon('up')}</button><button class="ib" data-pmove="${i}:1" aria-label="W dół"${i < printList.length - 1 ? '' : ' disabled'}>${icon('down')}</button><button class="ib" data-prm="${i}" aria-label="Usuń">${icon('close')}</button></li>`).join('');
    return `<div class="top"><button class="ib" data-back aria-label="Wstecz">${icon('back')}</button><h1>Śpiewnik do druku<small>PDF albo prosto na drukarkę</small></h1></div>
      <main><div class="wrap">
      <div class="card"><h2>Pieśni (${printList.length})</h2>
        ${printList.length ? `<ul class="list plist">${rows}</ul>` : '<p class="d">Stuknij „Dodaj pieśni” albo dodaj pieśń z menu ⋮ przy jej tekście.</p>'}
        <div class="btns"><button class="btn" id="p-add">${icon('plus', 'width="18" height="18"')} Dodaj pieśni</button>
        ${favs.size ? `<button class="btn sec2" id="p-favs">Dodaj ulubione</button>` : ''}
        ${printList.length > 1 ? '<button class="btn sec2" id="p-sort">Alfabetycznie</button>' : ''}
        ${printList.length ? '<button class="btn sec2" id="p-clear">Wyczyść</button>' : ''}</div></div>
      <div class="card"><h2>Układ</h2>
        <div class="setrow"><div>Format strony<div class="d">A5 to połowa kartki A4 – wygodny zeszyt; tekst dobrany tak, by był czytelny</div></div>${pseg('format', [['a5', 'A5'], ['a4', 'A4']])}</div>
        <div class="setrow"><div>Spis treści</div>${psw('toc')}</div>
        <div class="setrow"><div>Akordy<div class="d">w stroju i wersji ustawionej przy pieśni</div></div>${psw('chords')}</div>
        <div class="setrow"><div>Nuty<div class="d">nad tekstem, w pieśniach, które je mają${printList.length ? ` (${printList.filter(id => hasNotes(byId[id])).length} z ${printList.length})` : ''}; wielkość jak w śpiewniku, a na A4 większe niż na A5</div></div>${psw('notes')}</div>
        ${o.notes ? `<div class="setrow"><div>Zapis nut<div class="d">litery: c, d, e…</div></div>${pseg('names', [['off', 'Nuty'], ['under', 'Nuty i litery'], ['only', 'Litery']])}</div>
        <div class="setrow"><div>Na flet prosty<div class="d">łatwa tonacja i skala fletu sopranowego; akordy w tekście też w tej tonacji</div></div>${psw('flute')}</div>${o.flute ? `<div class="setrow"><div>Chwyty fletu<div class="d">rysunki</div></div>${pseg('fingers', [['off', 'Bez'], ['set', 'Zestaw'], ['under', 'Pod nutami']])}</div>
        <div class="setrow"><div>System fletu<div class="d">różnią się chwytami f, fis i gis</div></div><div class="seg-ctl">${Object.entries(fluteSystems).map(([v, n]) => `<button data-fsys="${v}" class="${settings.fluteSystem === v ? 'on' : ''}">${n}</button>`).join('')}</div></div>` : ''}` : ''}
        <div class="setrow"><div>Każda pieśń od nowej strony<div class="d">wyłączone: krótkie pieśni dzielą stronę</div></div>${psw('newPage')}</div>
        <div class="setrow"><div style="flex:1">Tytuł na pierwszej stronie<input id="p-title" type="text" value="${esc(o.title)}" placeholder="np. Kolędy – Wigilia 2026" style="margin-top:6px;width:100%"></div></div>
        <p class="d" style="margin:8px 0 0">Każda pieśń mieści się na jednej stronie: dłuższe dostają mniejszą czcionkę albo dwa łamy, ale nie mniejszą niż czytelna. Tylko bardzo długie, zwłaszcza z nutami, przechodzą na kolejną stronę.</p></div>
      <div class="btns" style="margin:4px 0 24px"><button class="btn" id="p-go"${printList.length ? '' : ' disabled'}>${icon('print', 'width="18" height="18"')} Utwórz PDF / drukuj</button></div>
      </div></main>`;
  }
  function bindPrint() {
    const re = () => keepScroll(render);
    $$('[data-pset]').forEach(b => b.onclick = () => { printOpts[b.dataset.pset] = b.dataset.val; savePrint(); re(); });
    $$('[data-ptoggle]').forEach(b => b.onclick = () => { printOpts[b.dataset.ptoggle] = !printOpts[b.dataset.ptoggle]; savePrint(); b.classList.toggle('on', printOpts[b.dataset.ptoggle]); if (['notes', 'flute'].includes(b.dataset.ptoggle)) re(); });
    $$('[data-fsys]').forEach(b => b.onclick = () => { settings.fluteSystem = b.dataset.fsys; saveSettings(); re(); });
    $$('[data-pmove]').forEach(b => b.onclick = () => { const [i, d] = b.dataset.pmove.split(':').map(Number); const j = i + d; if (j < 0 || j >= printList.length) return; [printList[i], printList[j]] = [printList[j], printList[i]]; savePrint(); re(); });
    $$('[data-prm]').forEach(b => b.onclick = () => { printList.splice(+b.dataset.prm, 1); savePrint(); re(); });
    $('#p-add').onclick = pickSongs;
    $('#p-favs')?.addEventListener('click', () => { const before = printList.length; songs.forEach(s => { if (favs.has(s.id) && !printList.includes(s.id)) printList.push(s.id); }); savePrint(); re(); toast(`Dodano ${printList.length - before}`); });
    $('#p-sort')?.addEventListener('click', () => { printList.sort((a, b) => byId[a].song.title.localeCompare(byId[b].song.title, 'pl')); savePrint(); re(); });
    $('#p-clear')?.addEventListener('click', () => confirmSheet('Usunąć wszystkie pieśni z wydruku?', () => { printList = []; savePrint(); re(); }));
    $('#p-title').onchange = e => { printOpts.title = e.target.value.trim(); savePrint(); };
    $('#p-go').onclick = makePrint;
  }
  function savePrint() { store.set('printList', printList); store.set('printOpts', printOpts); }
  function pickSongs() {
    sheet(`<h2>Dodaj pieśni</h2>
      <div class="search" style="margin-top:0">${icon('search', 'width="20" height="20" style="opacity:.6"')}<input id="pk-q" type="search" placeholder="Szukaj…" autocomplete="off"></div>
      <ul class="list pklist" id="pk-list"></ul>
      <div class="btns" style="position:sticky;bottom:0;background:var(--card);padding-top:8px"><button class="btn" id="pk-done">Gotowe</button></div>`, el => {
      const list = el.querySelector('#pk-list'), q = el.querySelector('#pk-q');
      const draw = () => {
        const own = Kol.searchSongs(bookSongs(), q.value), rest = q.value.trim() ? Kol.searchSongs(songs.filter(s => !s.books.includes(book)), q.value) : [];
        list.innerHTML = [...own, ...rest].map(s =>
          `<li class="pkrow${printList.includes(s.id) ? ' on' : ''}" data-pk="${esc(s.id)}"><span class="ck"></span><span class="pt">${esc(s.song.title)}</span></li>`).join('');
      };
      list.onclick = e => {
        const li = e.target.closest('[data-pk]'); if (!li) return;
        const id = li.dataset.pk, i = printList.indexOf(id);
        if (i >= 0) printList.splice(i, 1); else printList.push(id);
        li.classList.toggle('on', i < 0); savePrint();
      };
      q.oninput = draw; draw();
      el.querySelector('#pk-done').onclick = () => { closeSheet(); keepScroll(render); };
    });
  }
  const printShift = s => (printOpts.notes && printOpts.flute && songFor(s).abc && window.ABCJS ? fluteShift(s) : prefs(s.id).t || 0);
  // Nuty do druku: zapis ABC albo skany wczytane do dokumentu (drukowany dokument nie ma dostępu do serwera)
  async function printNotes(s) {
    const song = songFor(s);
    if (song.abc) { await loadAbcjs(); const t = printShift(s); return { abc: plainAbc(s), transpose: t, notation: settings.notation, names: printOpts.names === 'off' ? '' : printOpts.names, fingers: printOpts.flute && printOpts.fingers !== 'off' ? printOpts.fingers : '', system: settings.fluteSystem, chord: chordNamer(s, t), rename: root => nameAbcChords(root, s, t) }; }
    const scans = [];
    for (let i = 1; i <= s.notes.n; i++) {
      const url = await noteObjectUrl(noteUrl(s, i));
      const blob = await (await fetch(url)).blob(); URL.revokeObjectURL(url);
      const src = await new Promise((res, rej) => { const f = new FileReader(); f.onload = () => res(f.result); f.onerror = rej; f.readAsDataURL(blob); });
      const img = new Image(); img.src = src; await img.decode();
      scans.push({ src, w: img.naturalWidth, h: img.naturalHeight });
    }
    return { scans };
  }
  let printing = false;
  async function makePrint() {
    if (!window.KolPrint || !printList.length || printing) return;
    printing = true;
    const notes = {}, failed = [];
    if (printOpts.notes) {
      toast('Przygotowuję nuty…');
      for (const id of printList) if (hasNotes(byId[id])) try { notes[id] = await printNotes(byId[id]); } catch (e) { console.warn('nuty', id, e); failed.push(byId[id].song.title); }
    }
    printing = false;
    if (!failed.length) return printPages(notes);
    confirmSheet(`Nie udało się wczytać nut: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? ` i jeszcze ${failed.length - 3}` : ''}. Sprawdź internet. Drukować te pieśni bez nut?`, () => printPages(notes));
  }
  function printPages(notes) {
    record('feat', 'druk'); toast('Przygotowuję strony…');
    setTimeout(() => {
      const o = printOpts;
      const items = printList.map(id => {
        const s = byId[id], p = prefs(id);
        const nt = notes[id], flute = !!(nt && nt.abc && o.flute), t = flute ? octaveless(nt.transpose) : p.t; // z fletem tekst ma te same akordy co nuty
        const r = Kol.renderSong(songFor(s), { transpose: t, notation: settings.notation, chords: o.chords ? 'show' : 'hide', repeatChords: false });
        const meta = [];
        if (flute) meta.push(`flet prosty${nt.transpose ? `, tonacja ${signed(nt.transpose)}` : ''}${o.chords && s.song.capo ? ', gitara bez kapodastra' : ''}`);
        else if (nt && nt.scans && (o.flute || o.names !== 'off')) meta.push('tylko skan nut: bez liter i dopasowania do fletu');
        if (!flute && o.chords && s.song.capo) meta.push(`Kapodaster: ${s.song.capo}. próg`);
        if (!flute && o.chords && p.t) meta.push(`transpozycja ${p.t > 0 ? '+' : ''}${p.t}`);
        if (o.chords && nt && nt.scans && (((notesShift(s) || 0) - p.t) % 12)) meta.push('nuty w innej tonacji niż akordy');
        return { id, notes: nt, title: s.song.title, meta: meta.join(' · '), html: r.html };
      });
      let res;
      try { res = KolPrint.layout(items, { format: o.format, toc: o.toc, title: o.title, newPage: o.newPage, chords: o.chords }); }
      catch (e) { console.error(e); toast('Nie udało się przygotować wydruku'); return; }
      const name = (o.title || 'Śpiewnik Śpiewajmy').replace(/[\\/:*?"<>|]+/g, ' ');
      if (native.has) {
        native.call('printHtml', name, KolPrint.documentHtml(res, name), res.fmt);
        toast(`${res.pages} ${res.pages === 1 ? 'strona' : res.pages % 10 >= 2 && res.pages % 10 <= 4 && (res.pages % 100 < 10 || res.pages % 100 >= 20) ? 'strony' : 'stron'} – wybierz „Zapisz jako PDF” albo drukarkę`);
        return;
      }
      // Przeglądarka: strony w dokumencie, systemowe okno drukowania (tam też „Zapisz jako PDF”)
      $('#kp-print')?.remove(); $('#kp-print-css')?.remove();
      const st = document.createElement('style'); st.id = 'kp-print-css';
      st.textContent = res.css + '@media screen{#kp-print{display:none}}@media print{body>*:not(#kp-print){display:none!important}body{background:#fff!important;padding:0!important}body::before{display:none!important}}';
      document.head.appendChild(st);
      const box = document.createElement('div'); box.id = 'kp-print'; box.innerHTML = res.body;
      document.body.appendChild(box);
      const prevTitle = document.title; document.title = name;
      const done = () => { document.title = prevTitle; box.remove(); st.remove(); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      Promise.all([...box.querySelectorAll('img')].map(i => i.decode().catch(() => {}))).then(() => setTimeout(() => window.print(), 50));
    }, 30);
  }

  // ---------- Wersja internetowa: praca bez internetu i aktualizacje ----------
  var webUpdate = false; // eslint-disable-line no-var
  if (!native.has && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    let controlled = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('sw', e));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!controlled) { controlled = true; return; } // pierwsza instalacja
      if (view.name === 'list' && !Session.active) location.reload();
      else { webUpdate = true; renderBanner(); }
    });
    navigator.storage?.persist?.().catch(() => {});
  }

  // ---------- Start ----------
  render();
  const firstLink = native.has ? native.call('takeLink') : location.hash;
  if (firstLink) { if (!native.has && /^#(ref|nr|piesn)=/.test(location.hash)) history.replaceState(null, '', location.pathname); openLink(firstLink); }
  record('open');
  // Zgody sprawdzamy przy każdym uruchomieniu i po powrocie do aplikacji, żeby zmiana administratora zadziałała od razu, gdy jest internet
  syncDevice().then(() => { afterGate(); if (!gate() && settings.autoSongs && Date.now() - store.get('lastSongsCheck', 0) > 3 * 3600 * 1000) checkSongs(false); });
  let left = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') { left = Date.now(); store.set('usage', usage); return; }
    if (left && Date.now() - left > 30 * 60000) record('open');
    if (Date.now() - lastSync > 10 * 60000) syncDevice().then(afterGate);
  });
  setInterval(() => { if (document.visibilityState === 'visible') { record('min', '', 1); if (Date.now() - lastSync > 30 * 60000) syncDevice(); } }, 60000);
  if (native.has) {
    const last = store.get('lastUpdateCheck', 0);
    if (Date.now() - last > 6 * 3600 * 1000) setTimeout(() => checkUpdate(true), 1500);
  }
  window.KolApp = { Session, go, settings, songs: () => songs, openLink, checkSongs, syncDevice }; // do testów
})();
