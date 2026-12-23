/* Śpiewajmy – strona gościa (telefon w przeglądarce albo ekran/TV). */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = Kol.esc;
  const params = new URLSearchParams(location.search);
  const room = (params.get('r') || 'lan').toUpperCase() === 'LAN' ? 'lan' : (params.get('r') || 'lan').toUpperCase();

  const store = {
    get(k, d) { try { const v = localStorage.getItem('kolg.' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem('kolg.' + k, JSON.stringify(v)); } catch (e) { /* tryb prywatny */ } },
  };
  let gid = store.get('gid', null);
  if (!gid) { gid = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); store.set('gid', gid); }
  const opts = Object.assign({ name: '', chords: false, notation: null, fontSize: 19, follow: true, theme: 'dark' }, store.get('opts', {}));
  const saveOpts = () => store.set('opts', opts);
  let tv = params.get('tv') === '1';

  let catalog = []; let byId = {};
  let state = null;
  let tab = 'now';
  let ws = null; let status = 'connecting'; let retry = 0; let hostOnline = true; let lastErr = '';

  function applyTheme() {
    document.documentElement.dataset.theme = opts.theme;
    document.documentElement.style.setProperty('--fs', opts.fontSize + 'px');
    document.body.classList.toggle('tv', tv);
  }

  const P = {
    now: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
    list: 'M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z',
    queue: 'M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z',
    settings: 'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.488.488 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54a.484.484 0 0 0-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
    search: 'M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
    tv: 'M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h5v2h8v-2h5c1.1 0 1.99-.9 1.99-2L23 5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z',
  };
  const icon = n => `<svg viewBox="0 0 24 24" fill="currentColor"><path d="${P[n]}"/></svg>`;

  function toast(msg) {
    let t = $('#toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; t.className = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), 2600);
  }

  // ---------- Połączenie ----------
  function wsUrl() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${location.host}/ws?role=guest&room=${encodeURIComponent(room)}&gid=${encodeURIComponent(gid)}&name=${encodeURIComponent(opts.name || '')}`;
  }
  function connect() {
    status = 'connecting'; renderTop();
    try { ws = new WebSocket(wsUrl()); } catch (e) { status = 'error'; scheduleReconnect(); return; }
    const me = ws;
    ws.onopen = () => { status = 'on'; retry = 0; renderTop(); };
    ws.onmessage = e => { let m; try { m = JSON.parse(e.data); } catch (x) { return; } onMessage(m); };
    ws.onclose = () => { if (ws !== me) return; ws = null; status = 'error'; renderTop(); scheduleReconnect(); };
  }
  function scheduleReconnect() { retry = Math.min(retry + 1, 8); setTimeout(connect, 800 * retry); }
  function send(msg) { if (ws && ws.readyState === 1) { ws.send(JSON.stringify(Object.assign({ name: opts.name || '' }, msg))); return true; } toast('Brak połączenia – spróbuj za chwilę'); return false; }

  function onMessage(m) {
    if (m.t === 'catalog') {
      catalog = (m.songs || []).map(x => ({ id: x.id, cho: x.cho, stub: !!x.stub, song: Kol.parseSong(x.cho) }));
      catalog.sort((a, b) => a.song.title.localeCompare(b.song.title, 'pl'));
      byId = {}; catalog.forEach(s => { byId[s.id] = s; });
      catalog.forEach(s => { s.search = Kol.searchIndex(s.song); });
      render();
    } else if (m.t === 'state') {
      const prev = state;
      state = m; hostOnline = true;
      if (!opts.notation && m.notation) opts.notation = m.notation;
      const changedSong = !prev || !prev.current || !m.current || prev.current.id !== m.current.id || prev.current.t !== m.current.t || prev.current.mode !== m.current.mode || prev.current.rep !== m.current.rep || prev.current.v !== m.current.v;
      if (changedSong && tab === 'now') { render(); window.scrollTo(0, 0); }
      else if (tab === 'queue' || tv) { if (changedSong || tab === 'queue') render(); else renderTvFoot(); }
      else renderBadges();
      if (m.current && opts.follow && tab === 'now') followLine(m.current.li);
    } else if (m.t === 'host') {
      hostOnline = !!m.online; renderTop();
    } else if (m.t === 'notice') {
      toast(m.msg);
    } else if (m.t === 'error') {
      lastErr = m.msg || 'Błąd'; status = 'fatal'; render();
      if (m.fatal && ws) { const w = ws; ws = null; w.close(); setTimeout(connect, 5000); }
    } else if (m.t === 'end') {
      state = null; render();
    }
  }

  function followLine(li) {
    if (li === undefined || li === null) return;
    const el = $(`#songtext .ln[data-li="${li}"]`);
    if (!el) return;
    $$('#songtext .ln.cur').forEach(x => x.classList.remove('cur'));
    if (tv) el.classList.add('cur');
    if (tv || opts.follow) {
      const top = el.getBoundingClientRect().top + window.scrollY - (tv ? window.innerHeight * 0.12 : ($('#gtop')?.offsetHeight || 56) + 12);
      window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    }
  }

  // ---------- Widoki ----------
  function renderTop() {
    const el = $('#gtop'); if (!el) return;
    const map = { on: hostOnline ? ['on', 'połączono'] : ['warn', 'prowadzący offline'], connecting: ['warn', 'łączenie…'], error: ['warn', 'brak połączenia'], fatal: ['', 'błąd'] };
    const [cls, txt] = map[status] || map.error;
    const st = $('#gstatus'); if (st) st.innerHTML = `<span class="dot ${cls}"></span>${txt}${state && state.guests ? ' · ' + state.guests + ' os.' : ''}`;
  }
  function renderBadges() {
    const b = $('#qbadge'); if (!b) return;
    const n = state && state.queue ? state.queue.length : 0;
    b.textContent = n; b.classList.toggle('hidden', !n);
  }

  // Pieśń na żywo: tekst z katalogu albo przysłany razem ze stanem (zamknięty lub niewybrany śpiewnik)
  let live = { cho: '', song: null };
  function liveSong() {
    const c = state && state.current; if (!c) return null;
    if (c.cho) { if (live.cho !== c.cho) live = { cho: c.cho, song: Kol.parseSong(c.cho) }; return { id: c.id, song: live.song }; }
    const s = byId[c.id]; return s && !s.stub ? s : null;
  }
  function nowHtml() {
    if (status === 'fatal') return `<div class="wait"><b>${esc(lastErr)}</b>Sprawdź link lub kod sesji.</div>`;
    const s = liveSong();
    if (!s) {
      return `<div class="wait"><b>${state ? 'Za chwilę zaczynamy' : 'Łączenie z sesją…'}</b>${state ? 'Prowadzący jeszcze nie wybrał pieśni. Możesz zaproponować swoją w zakładce „Pieśni”.' : ''}</div>`;
    }
    const mode = opts.chords ? (state.current.mode === 'hide' ? 'show' : state.current.mode || 'show') : 'hide';
    const r = Kol.renderSong(state.current.v && Kol.applyVariant ? Kol.applyVariant(s.song, 0) : s.song, { transpose: state.current.t || 0, notation: opts.notation || 'pl', chords: mode, repeatChords: state.current.rep !== false });
    const capo = opts.chords && mode === 'easy' && r.capo ? `<span class="capo">Kapodaster: ${r.capo}. próg</span>` : (opts.chords && s.song.capo && mode !== 'easy' ? `<span class="capo">Kapodaster: ${s.song.capo}. próg</span>` : '');
    return `<div class="song${mode === 'hide' ? ' no-chords' : ''}${tv ? ' tvcols' : ''}" id="songtext">
      <h2 style="font-family:'Noto Serif',Georgia,serif;margin:10px 0 2px;font-size:1.25em">${esc(s.song.title)}</h2>
      <div class="meta">${esc(s.song.subtitle || '')} ${capo}</div>${r.html}</div>`;
  }

  function listHtml(q) {
    const list = Kol.searchSongs(catalog, q);
    const queued = new Set((state && state.queue || []).map(x => x.id));
    return list.map(s => `<li class="item"><div class="main" data-prev="${esc(s.id)}"><div class="t">${esc(s.song.title)}</div><div class="s">${esc(s.song.subtitle || Kol.firstLyrics(s.song, 1))}</div></div>
      ${queued.has(s.id) ? '<span class="tag">w kolejce</span>' : ''}</li>`).join('') || '<div class="empty">Nic nie znaleziono.</div>';
  }

  function queueHtml() {
    const q = state && state.queue || [];
    if (!q.length) return `<div class="wait"><b>Brak propozycji</b>${state && state.allow === false ? 'Prowadzący wyłączył proponowanie.' : 'Zaproponuj pieśń w zakładce „Pieśni”.'}</div>`;
    return `<div class="card"><h2>Co śpiewamy dalej?</h2><p>Głosuj na pieśni, które chcesz zaśpiewać. Prowadzący wybiera, uwzględniając głosy.</p></div><ul class="queue">${q.map(x => {
      const s = byId[x.id]; if (!s) return '';
      const mine = (x.voters || []).includes(gid);
      return `<li><div class="votes">${x.votes}<small>głosy</small></div><div class="main"><div class="t">${esc(s.song.title)}</div><div class="s" style="font-size:13px;color:var(--fg2)">${esc((x.names || []).join(', '))}</div></div>
        <button class="vote${mine ? ' on' : ''}" data-vote="${esc(x.id)}">${mine ? '✓ Mój głos' : '+1'}</button></li>`;
    }).join('')}</ul>`;
  }

  let listQuery = '';
  function render() {
    applyTheme();
    const n = state && state.queue ? state.queue.length : 0;
    const title = tv && state && state.current && byId[state.current.id] ? '' : 'Śpiewajmy';
    let body;
    if (tab === 'now' || tv) body = nowHtml();
    else if (tab === 'list') body = `<div class="search">${icon('search')}<input id="gq" type="search" placeholder="Szukaj pieśni…" value="${esc(listQuery)}"></div><ul class="list" id="glist">${listHtml(listQuery)}</ul>`;
    else body = queueHtml();
    $('#g').innerHTML = `
      ${tv ? '' : `<div class="top" id="gtop"><h1><span class="brand">${title}</span><small id="gstatus"></small></h1>
        <button class="ib" id="gset" aria-label="Ustawienia">${icon('settings')}</button></div>`}
      <main><div class="wrap">${body}</div></main>
      ${tv ? '<div class="tvfoot" id="tvfoot"></div>' : `<nav class="tabs">
        <button data-tab="now" class="${tab === 'now' ? 'on' : ''}">${icon('now')}Teraz</button>
        <button data-tab="list" class="${tab === 'list' ? 'on' : ''}">${icon('list')}Pieśni</button>
        <button data-tab="queue" class="${tab === 'queue' ? 'on' : ''}">${icon('queue')}Kolejka<span class="badge${n ? '' : ' hidden'}" id="qbadge">${n}</span></button></nav>`}`;
    renderTop();
    bind();
    if (tv) { renderTvFoot(); fitTv(); }
    if ((tab === 'now' || tv) && state && state.current) requestAnimationFrame(() => followLine(state.current.li));
  }

  function renderTvFoot() {
    const f = $('#tvfoot'); if (!f) return;
    const q = state && state.queue || [];
    const next = q[0] && byId[q[0].id];
    const join = state && state.join || location.href.replace(/[?&]tv=1/, '');
    let qr = '';
    try { const c = qrcode(0, 'M'); c.addData(join); c.make(); qr = c.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch (e) { /* */ }
    f.innerHTML = `${next ? `<div class="tvnext"><small>Następna propozycja (${q[0].votes})</small>${esc(next.song.title)}</div>` : ''}
      <div><div class="qr">${qr}</div><div class="tvjoin">Dołącz i głosuj</div></div>`;
  }

  // W trybie ekranu dobieramy wielkość tekstu do szerokości ekranu
  function fitTv() {
    const el = $('#songtext'); if (!el) return;
    let fs = Math.max(22, Math.min(64, Math.round(window.innerWidth / 30)));
    document.body.style.setProperty('--tvfs', fs + 'px');
    // zmniejsz, jeśli najdłuższy wiersz się nie mieści
    for (let i = 0; i < 12; i++) {
      const tooWide = $$('#songtext .ln').some(l => l.scrollWidth > el.clientWidth + 2);
      if (!tooWide) break;
      fs = Math.round(fs * 0.92); document.body.style.setProperty('--tvfs', fs + 'px');
    }
  }
  window.addEventListener('resize', () => { if (tv) fitTv(); });

  function preview(id) {
    const s = byId[id]; if (!s) return;
    const q = state && state.queue || [];
    const inQ = q.find(x => x.id === id);
    const mine = inQ && (inQ.voters || []).includes(gid);
    const r = s.stub ? { html: '<p class="d">Tekst zobaczysz, gdy prowadzący zacznie tę pieśń.</p>' } : Kol.renderSong(s.song, { transpose: 0, notation: opts.notation || 'pl', chords: opts.chords ? 'show' : 'hide' });
    const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sheet';
    bg.innerHTML = `<div class="sheet"><div style="display:flex;align-items:center;gap:8px"><h2 style="flex:1;margin:0">${esc(s.song.title)}</h2><button class="ib" id="pclose">${icon('close')}</button></div>
      <div class="btns" style="margin:8px 0 12px">${state && state.allow === false && !inQ ? '<span class="status">Prowadzący wyłączył proponowanie</span>' :
        (mine ? '<button class="btn sec2" disabled>✓ Zaproponowane</button>' : `<button class="btn" id="ppropose">${inQ ? 'Dołącz głos (' + inQ.votes + ')' : 'Zaproponuj tę pieśń'}</button>`)}</div>
      <div class="song${opts.chords ? '' : ' no-chords'}" style="padding-bottom:20px">${r.html}</div></div>`;
    bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg);
    $('#pclose').onclick = () => bg.remove();
    $('#ppropose')?.addEventListener('click', () => {
      if (!opts.name) { askName(() => { if (send({ a: inQ ? 'vote' : 'propose', id })) { toast('Wysłano propozycję'); bg.remove(); } }); return; }
      if (send({ a: inQ ? 'vote' : 'propose', id })) { toast(inQ ? 'Dodano Twój głos' : 'Wysłano propozycję'); bg.remove(); }
    });
  }

  function askName(then) {
    const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sheet';
    bg.innerHTML = `<div class="sheet"><h2>Jak masz na imię?</h2><p style="color:var(--fg2)">Prowadzący zobaczy, kto proponuje pieśni.</p>
      <input type="text" id="nm" maxlength="30" value="${esc(opts.name)}" placeholder="Imię"><div class="btns"><button class="btn" id="nmok">OK</button><button class="btn sec2" id="nmskip">Bez imienia</button></div></div>`;
    document.body.appendChild(bg);
    const done = v => { opts.name = v; saveOpts(); bg.remove(); if (ws) { ws.close(); } if (then) setTimeout(then, 700); };
    $('#nmok').onclick = () => done(($('#nm').value || '').trim().slice(0, 30));
    $('#nmskip').onclick = () => done('Gość');
    $('#nm').focus();
  }

  function settingsSheet() {
    const bg = document.createElement('div'); bg.className = 'sheet-bg'; bg.id = 'sheet';
    const seg = (key, list) => `<div class="seg-ctl">${list.map(([v, n]) => `<button data-o="${key}" data-v="${v}" class="${String(opts[key]) === String(v) ? 'on' : ''}">${n}</button>`).join('')}</div>`;
    bg.innerHTML = `<div class="sheet"><h2>Ustawienia</h2>
      <div class="setrow"><div>Imię</div><input type="text" id="sname" value="${esc(opts.name)}" style="max-width:180px" maxlength="30"></div>
      <div class="setrow"><div>Pokazuj akordy</div>${seg('chords', [['false', 'Nie'], ['true', 'Tak']])}</div>
      <div class="setrow"><div>Zapis akordów</div>${seg('notation', [['pl', 'Polski'], ['int', 'Międzyn.']])}</div>
      <div class="setrow"><div>Przewijaj za prowadzącym</div>${seg('follow', [['true', 'Tak'], ['false', 'Nie']])}</div>
      <div class="setrow"><div>Motyw</div>${seg('theme', [['dark', 'Ciemny'], ['light', 'Jasny']])}</div>
      <div class="setrow"><div>Wielkość tekstu</div><div class="grp"><button class="ib" data-fs="-1">−</button><span class="v" id="fsv">${opts.fontSize}</span><button class="ib" data-fs="1">+</button></div></div>
      <div class="btns"><button class="btn" id="tvon">${icon('tv')} Tryb ekranu / TV</button><button class="btn sec2" id="sclose">Zamknij</button></div></div>`;
    bg.addEventListener('click', e => { if (e.target === bg) { bg.remove(); render(); } });
    document.body.appendChild(bg);
    $$('[data-o]', bg).forEach(b => b.onclick = () => {
      const v = b.dataset.v; opts[b.dataset.o] = v === 'true' ? true : v === 'false' ? false : v; saveOpts();
      $$(`[data-o="${b.dataset.o}"]`, bg).forEach(x => x.classList.toggle('on', x === b)); applyTheme();
    });
    $$('[data-fs]', bg).forEach(b => b.onclick = () => { opts.fontSize = Math.max(12, Math.min(44, opts.fontSize + parseInt(b.dataset.fs, 10))); saveOpts(); $('#fsv').textContent = opts.fontSize; applyTheme(); });
    $('#sname').onchange = e => { opts.name = e.target.value.trim().slice(0, 30); saveOpts(); if (ws) ws.close(); };
    $('#tvon').onclick = () => { bg.remove(); tv = true; enterFullscreen(); render(); };
    $('#sclose').onclick = () => { bg.remove(); render(); };
  }
  function enterFullscreen() { try { document.documentElement.requestFullscreen && document.documentElement.requestFullscreen(); } catch (e) { /* */ } }
  let wakeLock = null;
  async function keepAwake() { try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* wymaga https */ } }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') keepAwake(); });

  function bind() {
    $$('[data-tab]').forEach(b => b.onclick = () => { tab = b.dataset.tab; render(); window.scrollTo(0, 0); keepAwake(); });
    $('#gset')?.addEventListener('click', settingsSheet);
    const q = $('#gq');
    if (q) q.oninput = () => { listQuery = q.value; $('#glist').innerHTML = listHtml(listQuery); bindList(); };
    bindList();
    $$('[data-vote]').forEach(b => b.onclick = () => {
      const on = b.classList.contains('on');
      const doIt = () => send({ a: on ? 'unvote' : 'vote', id: b.dataset.vote });
      if (!opts.name && !on) askName(doIt); else doIt();
    });
    // W trybie TV: podwójne dotknięcie wychodzi
    if (tv) document.body.ondblclick = () => { tv = false; try { document.exitFullscreen && document.exitFullscreen(); } catch (e) { /* */ } render(); };
    else document.body.ondblclick = null;
  }
  function bindList() { $$('[data-prev]').forEach(b => b.onclick = () => preview(b.dataset.prev)); }

  applyTheme();
  render();
  connect();
  keepAwake();
  if (!opts.name && !tv) setTimeout(() => { if (!opts.name && !$('#sheet')) askName(); }, 1200);
})();
