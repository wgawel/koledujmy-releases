/* Kolędujmy – stroik: gitara, ukulele, skrzypce. Wykrywanie wysokości dźwięku metodą YIN,
   tryb automatyczny (najbliższa struna) i ręczny (wybrana struna + dźwięk wzorcowy). */
(function () {
  'use strict';

  // ---------- Instrumenty i stroje (numery MIDI, od najniższej struny) ----------
  const INSTR = {
    guitar: { name: 'Gitara', head: 'guitar', range: [60, 1100], tunings: [
      ['std', 'Standardowy', [40, 45, 50, 55, 59, 64]],
      ['dropd', 'Drop D', [38, 45, 50, 55, 59, 64]],
      ['half', 'Pół tonu niżej', [39, 44, 49, 54, 58, 63]],
      ['dadgad', 'DADGAD', [38, 45, 50, 55, 57, 62]],
      ['openg', 'Open G', [38, 43, 50, 55, 59, 62]],
    ] },
    ukulele: { name: 'Ukulele', head: 'ukulele', range: [120, 1100], tunings: [
      ['std', 'Standardowy (G C E A)', [67, 60, 64, 69]],
      ['lowg', 'Niskie G', [55, 60, 64, 69]],
      ['d', 'D (A D Fis H)', [69, 62, 66, 71]],
      ['bari', 'Barytonowe (D G H E)', [50, 55, 59, 64]],
    ] },
    violin: { name: 'Skrzypce', head: 'violin', range: [170, 1500], tunings: [
      ['std', 'Standardowy (G D A E)', [55, 62, 69, 76]],
    ] },
  };
  const NAMES = {
    pl: ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'B', 'H'],
    int: ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'],
  };
  const IN_TUNE = 5;     // centy uznawane za „nastrojone”
  const HOLD_MS = 600;   // jak długo trzeba trzymać czysty dźwięk

  let st = null;         // stan bieżącego widoku

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const freqOf = (midi, a4) => a4 * Math.pow(2, (midi - 69) / 12);
  const centsOf = (f, ref) => 1200 * Math.log2(f / ref);
  function noteName(midi, notation) { return (NAMES[notation] || NAMES.pl)[((midi % 12) + 12) % 12]; }
  function octave(midi) { return Math.floor(midi / 12) - 1; }

  // ---------- Detekcja wysokości (YIN) ----------
  function yin(buf, sr, fmin, fmax, work) {
    const W = Math.min(2048, Math.floor(buf.length / 2));
    const tmin = Math.max(2, Math.floor(sr / fmax));
    const tmax = Math.min(buf.length - W - 1, Math.ceil(sr / fmin));
    const d = work;
    d[0] = 1;
    let run = 0;
    for (let tau = 1; tau <= tmax; tau++) {
      let s = 0;
      for (let i = 0; i < W; i++) { const x = buf[i] - buf[i + tau]; s += x * x; }
      run += s;
      d[tau] = run ? s * tau / run : 1;
    }
    let tau = -1;
    for (let t = tmin; t <= tmax; t++) {
      if (d[t] < 0.12) { while (t + 1 <= tmax && d[t + 1] < d[t]) t++; tau = t; break; }
    }
    if (tau < 0) {
      let m = 1, mt = -1;
      for (let t = tmin; t <= tmax; t++) if (d[t] < m) { m = d[t]; mt = t; }
      if (m > 0.3 || mt < 0) return null;
      tau = mt;
    }
    const a = d[tau - 1], b = d[tau], c = tau + 1 <= tmax ? d[tau + 1] : b;
    const den = a + c - 2 * b;
    const shift = den ? Math.max(-1, Math.min(1, (a - c) / (2 * den))) : 0;
    return { f: sr / (tau + shift), clarity: 1 - b };
  }

  // ---------- Rysunek główki instrumentu (SVG) ----------
  function headSvg(kind, n) {
    const W = 300, H = 400;
    const nutY = 392;
    let body, pegFill, pegs = [], posts = [];
    const left = Math.ceil(n / 2);
    if (kind === 'guitar') {
      body = `<path d="M150 18 C120 18 104 40 86 52 C70 62 60 58 58 70 L60 300 C62 330 82 350 92 372 L96 400 L204 400 L208 372 C218 350 238 330 240 300 L242 70 C240 58 230 62 214 52 C196 40 180 18 150 18 Z" fill="url(#kt-wood)" stroke="#f3e6cf" stroke-width="4"/>
        <path d="M150 30 C124 30 110 50 92 62 C78 70 70 70 70 80 L72 296 C74 326 92 344 102 364" fill="none" stroke="#5a2a12" stroke-width="2" opacity=".6"/>
        <path d="M150 30 C176 30 190 50 208 62 C222 70 230 70 230 80 L228 296 C226 326 208 344 198 364" fill="none" stroke="#5a2a12" stroke-width="2" opacity=".6"/>
        <path d="M150 300 C136 300 128 330 128 400 L172 400 C172 330 164 300 150 300 Z" fill="#2a160c" opacity=".85"/>`;
      pegFill = 'url(#kt-metal)';
    } else if (kind === 'ukulele') {
      body = `<path d="M150 40 C110 40 76 56 74 90 L76 300 C78 330 96 350 104 372 L108 400 L192 400 L196 372 C204 350 222 330 224 300 L226 90 C224 56 190 40 150 40 Z" fill="url(#kt-wood2)" stroke="#f3e6cf" stroke-width="4"/>
        <ellipse cx="150" cy="120" rx="16" ry="34" fill="#3b1e0e" opacity=".35"/>`;
      pegFill = 'url(#kt-pearl)';
    } else {
      body = `<circle cx="150" cy="48" r="38" fill="url(#kt-wood3)" stroke="#2a140a" stroke-width="2"/>
        <path d="M150 48 m-26 0 a26 26 0 1 1 26 26 a18 18 0 1 1 -18 -18 a11 11 0 1 1 11 11" fill="none" stroke="#2a140a" stroke-width="3" opacity=".7"/>
        <path d="M112 78 C118 88 116 100 112 110 L108 330 C108 360 120 378 124 400 L176 400 C180 378 192 360 192 330 L188 110 C184 100 182 88 188 78 Z" fill="url(#kt-wood3)" stroke="#2a140a" stroke-width="2"/>
        <path d="M128 112 L126 340 C126 360 134 376 136 400 L164 400 C166 376 174 360 174 340 L172 112 Z" fill="#1c0e07"/>`;
      pegFill = 'url(#kt-ebony)';
    }
    // Rozmieszczenie kołków: lewa strona (od góry) = pierwsza połowa strun odwrotnie, prawa = druga połowa
    const rows = Math.max(left, n - left);
    const y0 = kind === 'violin' ? 150 : kind === 'ukulele' ? 140 : 110;
    const dy = kind === 'violin' ? 100 : kind === 'ukulele' ? 110 : 85;
    const order = [];
    for (let r = 0; r < rows; r++) {
      if (left - 1 - r >= 0) order.push({ i: left - 1 - r, side: 'l', row: r });
      if (left + r < n) order.push({ i: left + r, side: 'r', row: r });
    }
    for (const o of order) {
      const y = y0 + o.row * dy;
      const px = kind === 'violin' ? (o.side === 'l' ? 140 : 160) : (o.side === 'l' ? 104 : 196);
      posts[o.i] = { x: px, y, side: o.side, row: o.row };
    }
    // Siodełko: struny od najniższej z lewej
    const spread = kind === 'guitar' ? 86 : kind === 'ukulele' ? 60 : 30;
    const nut = i => 150 - spread / 2 + (n > 1 ? spread * i / (n - 1) : 0);
    let strings = '', knobs = '', postEls = '';
    for (let i = 0; i < n; i++) {
      const p = posts[i];
      const thick = kind === 'violin' ? 1.4 : (1 + (n - 1 - i) * (kind === 'guitar' ? 0.45 : 0.3));
      strings += `<line class="kt-str" data-s="${i}" x1="${p.x}" y1="${p.y}" x2="${nut(i)}" y2="${H}" stroke="#d9d4c8" stroke-width="${thick.toFixed(2)}"/>`;
      const kx = p.side === 'l' ? (kind === 'violin' ? 92 : 40) : (kind === 'violin' ? 208 : 260);
      const kw = kind === 'violin' ? 30 : 34, kh = kind === 'violin' ? 22 : 40;
      knobs += `<g class="kt-peg" data-s="${i}"><rect x="${p.side === 'l' ? kx : kx - 0}" y="${p.y - 5}" width="${Math.abs(p.x - kx)}" height="10" fill="url(#kt-shaft)" transform="${p.side === 'l' ? '' : `translate(${-(Math.abs(p.x - kx))} 0)`}"/>
        <ellipse class="kt-knob" cx="${kx}" cy="${p.y}" rx="${kw / 2 + 8}" ry="${kh / 2 + 4}" fill="${pegFill}" stroke="rgba(0,0,0,.35)"/>
        <path class="kt-arrow" d="M${kx - 14} ${p.y - kh / 2 - 12} A18 18 0 0 1 ${kx + 14} ${p.y - kh / 2 - 12}" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" marker-end="url(#kt-ah)"/></g>`;
      postEls += `<circle cx="${p.x}" cy="${p.y}" r="${kind === 'violin' ? 6 : 9}" fill="url(#kt-post)" stroke="rgba(0,0,0,.4)"/>`;
    }
    return { posts, svg: `<svg class="kt-head" viewBox="-70 0 ${W + 140} ${H}" aria-hidden="true">
      <defs>
        <linearGradient id="kt-wood" x1="0" x2="1"><stop offset="0" stop-color="#6b2f14"/><stop offset=".5" stop-color="#9a4a22"/><stop offset="1" stop-color="#6b2f14"/></linearGradient>
        <linearGradient id="kt-wood2" x1="0" x2="1"><stop offset="0" stop-color="#8a5a2b"/><stop offset=".5" stop-color="#c08a4a"/><stop offset="1" stop-color="#8a5a2b"/></linearGradient>
        <linearGradient id="kt-wood3" x1="0" x2="1"><stop offset="0" stop-color="#5e260f"/><stop offset=".5" stop-color="#a8501f"/><stop offset="1" stop-color="#5e260f"/></linearGradient>
        <radialGradient id="kt-metal" cx=".35" cy=".35" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="#b9bcc2"/><stop offset="1" stop-color="#4a4d55"/></radialGradient>
        <radialGradient id="kt-pearl" cx=".35" cy=".35" r=".8"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#e9e3d6"/><stop offset="1" stop-color="#a59d8c"/></radialGradient>
        <radialGradient id="kt-ebony" cx=".35" cy=".35" r=".8"><stop offset="0" stop-color="#5a5a5a"/><stop offset=".5" stop-color="#1e1e1e"/><stop offset="1" stop-color="#050505"/></radialGradient>
        <radialGradient id="kt-post" cx=".4" cy=".4" r=".7"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#8a8d93"/></radialGradient>
        <linearGradient id="kt-shaft" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e6e7ea"/><stop offset="1" stop-color="#7c7f86"/></linearGradient>
        <marker id="kt-ah" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#e5675f"/></marker>
      </defs>
      ${knobs}${body}${strings}${postEls}
    </svg>` };
  }

  // ---------- HTML widoku ----------
  function html(cfg) {
    const ins = INSTR[cfg.inst] || INSTR.guitar;
    const tun = ins.tunings.find(t => t[0] === cfg.tuning) || ins.tunings[0];
    const n = tun[2].length;
    const head = headSvg(ins.head, n);
    const btns = tun[2].map((m, i) => { const p = head.posts[i]; return `<button class="kt-sbtn" data-s="${i}" style="top:${(p.y / 400 * 100).toFixed(2)}%;${p.side === 'l' ? 'left' : 'right'}:0" aria-label="Struna ${n - i}: ${esc(noteName(m, cfg.notation))}">${esc(noteName(m, cfg.notation))}<sub>${octave(m)}</sub></button>`; }).join('');
    return `<div class="kt kt-${ins.head}">
      <div class="kt-bar">
        <div class="kt-sel">
          <div class="kt-seg">${Object.entries(INSTR).map(([k, v]) => `<button data-inst="${k}" class="${k === cfg.inst ? 'on' : ''}">${v.name}</button>`).join('')}</div>
          ${ins.tunings.length > 1 ? `<select class="kt-tuning" aria-label="Strój">${ins.tunings.map(t => `<option value="${t[0]}"${t === tun ? ' selected' : ''}>${esc(t[1])}</option>`).join('')}</select>` : `<div class="kt-tname">${esc(tun[1])}</div>`}
        </div>
        <label class="kt-auto"><span>AUTO</span><button class="switch kt-autosw${cfg.auto ? ' on' : ''}" role="switch" aria-checked="${cfg.auto}" aria-label="Automatyczne wykrywanie struny"></button></label>
      </div>
      <div class="kt-meter">
        <canvas class="kt-trace"></canvas>
        <div class="kt-bubble hidden"><span class="kt-cents"></span></div>
        <div class="kt-hint hidden"></div>
        <div class="kt-note"><span class="kt-nn"></span></div>
        <div class="kt-hz"></div>
        <div class="kt-mic hidden"><p class="kt-micmsg"></p><button class="btn kt-start">Włącz mikrofon</button></div>
      </div>
      <div class="kt-headarea"><div class="kt-headwrap">${head.svg}${btns}
        <div class="kt-done hidden"><button class="btn kt-again">Od nowa</button></div></div>
      </div>
      <div class="kt-foot"><button class="kt-a4m" aria-label="Obniż strój odniesienia">−</button><span class="kt-a4">A = ${cfg.a4} Hz</span><button class="kt-a4p" aria-label="Podwyższ strój odniesienia">+</button></div>
    </div>`;
  }

  // ---------- Montowanie i pętla ----------
  function mount(root, opts) {
    stop();
    const saved = Object.assign({ inst: 'guitar', tuning: 'std', auto: true, a4: 440 }, opts.load() || {});
    const cfg = { ...saved, notation: opts.notation || 'pl' };
    st = { root, opts, cfg, tuned: new Set(), target: 0, hist: [], fbuf: [], pend: [], lastSig: 0, inSince: 0, muteUntil: 0,
      cents: null, freq: null, raf: 0, timer: 0, ctx: null, stream: null, an: null, buf: null, work: null, alive: true };
    draw();
    start(true);
  }

  function tuning() { const ins = INSTR[st.cfg.inst] || INSTR.guitar; return (ins.tunings.find(t => t[0] === st.cfg.tuning) || ins.tunings[0]); }
  function save() { const { inst, tuning: t, auto, a4 } = st.cfg; st.opts.save({ inst, tuning: t, auto, a4 }); }

  function draw() {
    const root = st.root;
    root.innerHTML = html(st.cfg);
    const q = s => root.querySelector(s);
    st.el = { trace: q('.kt-trace'), bubble: q('.kt-bubble'), cents: q('.kt-cents'), hint: q('.kt-hint'), nn: q('.kt-nn'), note: q('.kt-note'),
      hz: q('.kt-hz'), mic: q('.kt-mic'), micmsg: q('.kt-micmsg'), done: q('.kt-done'), a4: q('.kt-a4'), head: q('.kt-head') };
    root.querySelectorAll('[data-inst]').forEach(b => b.onclick = () => {
      if (st.cfg.inst === b.dataset.inst) return;
      st.cfg.inst = b.dataset.inst; st.cfg.tuning = 'std'; resetStrings(); save(); draw(); resumeAfterRedraw();
    });
    const sel = q('.kt-tuning');
    if (sel) sel.onchange = () => { st.cfg.tuning = sel.value; resetStrings(); save(); draw(); resumeAfterRedraw(); };
    q('.kt-autosw').onclick = () => { st.cfg.auto = !st.cfg.auto; save(); updateStatic(); };
    root.querySelectorAll('.kt-sbtn').forEach(b => b.onclick = () => {
      const i = +b.dataset.s;
      // pierwsze stuknięcie tylko zaznacza strunę, kolejne odtwarza jej dźwięk
      const selected = !st.cfg.auto && st.target === i;
      if (!selected) { st.cfg.auto = false; st.target = i; st.inSince = 0; st.cents = null; save(); }
      else pluck(freqOf(tuning()[2][i], st.cfg.a4));
      updateStatic();
    });
    q('.kt-again').onclick = () => { resetStrings(); updateStatic(); };
    q('.kt-start').onclick = () => start(false);
    q('.kt-a4m').onclick = () => { st.cfg.a4 = Math.max(415, st.cfg.a4 - 1); save(); updateStatic(); };
    q('.kt-a4p').onclick = () => { st.cfg.a4 = Math.min(466, st.cfg.a4 + 1); save(); updateStatic(); };
    sizeCanvas();
    updateStatic();
  }
  function resumeAfterRedraw() { if (st.err) showMic(st.err); }
  function resetStrings() { st.tuned = new Set(); st.target = 0; st.inSince = 0; st.hist = []; st.fbuf = []; st.pend = []; st.cents = null; }

  function sizeCanvas() {
    const c = st.el.trace; if (!c) return;
    const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.max(1, Math.round(r.width * dpr)); c.height = Math.max(1, Math.round(r.height * dpr));
    st.dpr = dpr;
  }

  function updateStatic() {
    const t = tuning()[2];
    if (st.target >= t.length) st.target = 0;
    const root = st.root;
    root.querySelector('.kt-autosw').classList.toggle('on', st.cfg.auto);
    root.querySelector('.kt-autosw').setAttribute('aria-checked', st.cfg.auto);
    root.querySelectorAll('.kt-sbtn').forEach(b => {
      const i = +b.dataset.s;
      b.classList.toggle('on', i === st.target && (!st.cfg.auto || st.cents !== null));
      b.classList.toggle('ok', st.tuned.has(i));
    });
    root.querySelectorAll('.kt-peg').forEach(g => g.classList.toggle('on', +g.dataset.s === st.target && (!st.cfg.auto || st.cents !== null)));
    st.el.nn.innerHTML = `${esc(noteName(t[st.target], st.cfg.notation))}<sub>${octave(t[st.target])}</sub>`;
    st.el.a4.textContent = `A = ${st.cfg.a4} Hz`;
    const all = st.tuned.size === t.length;
    st.el.done.classList.toggle('hidden', !all);
    st.root.querySelector('.kt').classList.toggle('alldone', all);
  }

  // ---------- Mikrofon ----------
  async function start(silent) {
    if (!st) return;
    const s = st;
    s.err = null;
    hideMic();
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error('nomedia'), { name: 'NoMedia' });
      if (!s.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        s.ctx = new AC();
      }
      const resumed = s.ctx.resume ? s.ctx.resume() : Promise.resolve();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (s !== st || !s.alive) { stream.getTracks().forEach(t => t.stop()); return; }
      await resumed.catch(() => {});
      if (s.ctx.state !== 'running') { try { await s.ctx.resume(); } catch (e) { /* bez gestu */ } }
      if (s.ctx.state !== 'running') { stream.getTracks().forEach(t => t.stop()); throw Object.assign(new Error('suspended'), { name: 'Suspended' }); }
      s.stream = stream;
      const src = s.ctx.createMediaStreamSource(stream);
      const an = s.ctx.createAnalyser();
      an.fftSize = 4096;
      src.connect(an);
      s.src = src; s.an = an;
      s.buf = new Float32Array(an.fftSize);
      s.work = new Float32Array(an.fftSize);
      s.timer = setInterval(analyse, 45);
      s.raf = requestAnimationFrame(frame);
    } catch (e) {
      const msg = e.name === 'NotAllowedError' || e.name === 'SecurityError' ? 'Brak dostępu do mikrofonu. Zezwól na mikrofon dla Kolędujmy w ustawieniach telefonu lub przeglądarki.'
        : e.name === 'NotFoundError' ? 'Nie znaleziono mikrofonu.'
        : e.name === 'NoMedia' ? 'Ta przeglądarka nie daje dostępu do mikrofonu.'
        : 'Stroik słucha przez mikrofon. Stuknij, aby zacząć.';
      st.err = msg;
      showMic(msg, e.name === 'NotAllowedError' && st.opts.openSettings);
    }
  }
  function showMic(msg, settingsBtn) {
    st.el.mic.classList.remove('hidden');
    st.el.micmsg.textContent = msg;
    const b = st.root.querySelector('.kt-start');
    if (settingsBtn) { b.textContent = 'Otwórz ustawienia'; b.onclick = () => st.opts.openSettings(); }
    else { b.textContent = 'Włącz mikrofon'; b.onclick = () => start(false); }
  }
  function hideMic() { st.el.mic.classList.add('hidden'); }

  function stopAudio() {
    if (!st) return;
    clearInterval(st.timer); cancelAnimationFrame(st.raf);
    st.timer = 0; st.raf = 0;
    if (st.stream) st.stream.getTracks().forEach(t => t.stop());
    st.stream = null;
    try { st.src && st.src.disconnect(); } catch (e) { /* już odłączone */ }
    st.src = null; st.an = null;
  }
  function stop() {
    if (!st) return;
    st.alive = false;
    stopAudio();
    if (st.ctx && st.ctx.close) st.ctx.close().catch(() => {});
    st = null;
  }
  // Po wyjściu z aplikacji zwalniamy mikrofon, po powrocie włączamy ponownie
  document.addEventListener('visibilitychange', () => {
    if (!st) return;
    if (document.visibilityState === 'hidden') { stopAudio(); st.paused = true; }
    else if (st.paused) { st.paused = false; start(true); }
  });
  window.addEventListener('resize', () => { if (st) sizeCanvas(); });

  // ---------- Analiza ----------
  function analyse() {
    const s = st; if (!s || !s.an) return;
    const now = performance.now();
    if (now < s.muteUntil) return;
    s.an.getFloatTimeDomainData(s.buf);
    let rms = 0; for (let i = 0; i < s.buf.length; i++) rms += s.buf[i] * s.buf[i];
    rms = Math.sqrt(rms / s.buf.length);
    s.level = rms;
    const ins = INSTR[s.cfg.inst] || INSTR.guitar;
    const r = rms > 0.004 ? yin(s.buf, s.ctx.sampleRate, ins.range[0], ins.range[1], s.work) : null;
    if (!r || r.clarity < 0.82) { if (now - s.lastSig > 350) { s.fbuf = []; s.pend = []; } return; }
    // Odrzucamy pojedyncze skoki (np. alikwoty): nowa wartość musi się powtórzyć
    const med = s.fbuf.length ? median(s.fbuf) : null;
    if (med && Math.abs(centsOf(r.f, med)) > 80) {
      s.pend.push(r.f);
      if (s.pend.length < 2 || Math.abs(centsOf(s.pend[s.pend.length - 1], s.pend[s.pend.length - 2])) > 80) { if (s.pend.length > 2) s.pend.shift(); return; }
      s.fbuf = s.pend.slice(); s.pend = [];
    } else { s.pend = []; s.fbuf.push(r.f); if (s.fbuf.length > 5) s.fbuf.shift(); }
    const f = median(s.fbuf);
    s.freq = f; s.lastSig = now;
    const t = tuning()[2];
    // Tryb automatyczny: najbliższa struna (z histerezą, żeby nie przeskakiwało)
    if (s.cfg.auto) {
      let best = 0, bd = Infinity;
      t.forEach((m, i) => { const d = Math.abs(centsOf(f, freqOf(m, s.cfg.a4))); if (d < bd) { bd = d; best = i; } });
      const cur = Math.abs(centsOf(f, freqOf(t[s.target], s.cfg.a4)));
      if (best !== s.target && (s.cents === null || bd + 60 < cur)) { s.target = best; s.inSince = 0; }
    }
    const c = centsOf(f, freqOf(t[s.target], s.cfg.a4));
    s.cents = s.cents === null || Math.abs(c - s.cents) > 40 ? c : s.cents * 0.6 + c * 0.4;
    s.hist.push({ t: now, c: s.cents });
    if (Math.abs(s.cents) <= IN_TUNE) {
      if (!s.inSince) s.inSince = now;
      if (now - s.inSince > HOLD_MS && !s.tuned.has(s.target)) {
        s.tuned.add(s.target);
        if (navigator.vibrate) try { navigator.vibrate(40); } catch (e) { /* brak */ }
        if (!s.cfg.auto) { // ręcznie: po chwili następna nienastrojona struna
          const next = t.findIndex((_, i) => !s.tuned.has(i));
          if (next >= 0) setTimeout(() => { if (st === s && !s.cfg.auto) { s.target = next; s.inSince = 0; s.cents = null; updateStatic(); } }, 900);
        }
        updateStatic();
      }
    } else s.inSince = 0;
  }
  function median(a) { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; }

  // ---------- Animacja ----------
  function frame() {
    const s = st; if (!s) return;
    s.raf = requestAnimationFrame(frame);
    const now = performance.now();
    const live = now - s.lastSig < 400 && s.cents !== null;
    const c = s.el.trace, g = c.getContext('2d'), dpr = s.dpr || 1;
    const w = c.width, h = c.height, cx = w / 2;
    const cs = getComputedStyle(s.root);
    const grid = cs.getPropertyValue('--kt-grid') || 'rgba(127,127,127,.15)';
    g.clearRect(0, 0, w, h);
    // siatka
    g.strokeStyle = grid; g.lineWidth = 1;
    const step = 22 * dpr, off = (now / 1000 * 40 * dpr) % step;
    g.beginPath();
    for (let x = cx % step; x < w; x += step) { g.moveTo(x, 0); g.lineTo(x, h); }
    for (let y = off - step; y < h; y += step) { g.moveTo(0, y); g.lineTo(w, y); }
    g.stroke();
    const span = w * 0.45; // ±50 centów
    const xOf = v => cx + Math.max(-1.08, Math.min(1.08, v / 50)) * span;
    // pas „nastrojone”
    g.fillStyle = 'rgba(76, 190, 130, .13)';
    g.fillRect(xOf(-IN_TUNE), 0, xOf(IN_TUNE) - xOf(-IN_TUNE), h);
    g.strokeStyle = 'rgba(160,160,160,.55)'; g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, h); g.stroke();
    // ślad: najnowsze na dole (przy nucie), starsze płyną w górę
    const base = h - 6 * dpr, speed = 70 * dpr; // px na sekundę
    while (s.hist.length && (now - s.hist[0].t) * speed / 1000 > base + 20) s.hist.shift();
    g.lineWidth = 3 * dpr; g.lineCap = 'round';
    for (let i = 1; i < s.hist.length; i++) {
      const a = s.hist[i - 1], b = s.hist[i];
      if (b.t - a.t > 300) continue;
      const ya = base - (now - a.t) * speed / 1000, yb = base - (now - b.t) * speed / 1000;
      g.strokeStyle = Math.abs(b.c) <= IN_TUNE ? '#4cc38a' : Math.abs(b.c) <= 20 ? '#e0b14a' : '#e5675f';
      g.beginPath(); g.moveTo(xOf(a.c), ya); g.lineTo(xOf(b.c), yb); g.stroke();
    }
    // dymek z centami i podpowiedź
    const bub = s.el.bubble, hint = s.el.hint;
    if (live) {
      const v = Math.round(s.cents), ok = Math.abs(s.cents) <= IN_TUNE;
      bub.classList.remove('hidden'); hint.classList.remove('hidden');
      const px = xOf(s.cents) / dpr;
      bub.style.transform = `translateX(${px}px) translateX(-50%)`;
      bub.className = 'kt-bubble ' + (ok ? 'ok' : Math.abs(s.cents) <= 20 ? 'near' : 'far');
      const far = Math.abs(s.cents) >= 100; // daleko od struny: pokazujemy usłyszany dźwięk
      const heard = Math.round(69 + 12 * Math.log2(s.freq / s.cfg.a4));
      s.el.cents.textContent = ok ? '✓' : far ? noteName(heard, s.cfg.notation) + octave(heard) : (v > 0 ? '+' : '') + v;
      hint.textContent = ok ? 'Nastrojona' : far ? (s.cents < 0 ? 'Za nisko – podciągnij' : 'Za wysoko – popuść') : s.cents < 0 ? 'Podciągnij' : 'Popuść';
      hint.className = 'kt-hint ' + (ok ? 'ok' : '');
      const hl = px < c.width / dpr / 2 ? px + 34 : px - 34;
      hint.style.transform = `translateX(${hl}px) translateX(${px < c.width / dpr / 2 ? '0' : '-100%'})`;
      s.el.hz.textContent = `${s.freq.toFixed(1)} Hz`;
      s.el.note.className = 'kt-note ' + (ok ? 'ok' : 'act');
    } else {
      bub.classList.add('hidden'); hint.classList.add('hidden');
      s.el.note.className = 'kt-note';
      if (now - s.lastSig > 1500) s.el.hz.textContent = s.an ? 'Zagraj strunę' : '';
    }
    // struny i kołki
    const was = s.liveShown, tgt = s.target;
    if (was !== live || s.shownTarget !== tgt) {
      s.liveShown = live; s.shownTarget = tgt;
      s.root.querySelectorAll('.kt-str').forEach(l => l.classList.toggle('vib', live && +l.dataset.s === tgt));
      updateStatic();
    }
    s.root.querySelectorAll('.kt-peg').forEach(p => {
      const on = +p.dataset.s === tgt && live && Math.abs(s.cents) > IN_TUNE;
      p.classList.toggle('turn', on);
      p.classList.toggle('down', on && s.cents > 0);
    });
  }

  // ---------- Dźwięk wzorcowy (szarpnięta struna) ----------
  function pluck(freq) {
    try {
      if (!st) return;
      if (!st.ctx) { const AC = window.AudioContext || window.webkitAudioContext; st.ctx = new AC(); }
      const ctx = st.ctx; if (ctx.state !== 'running') ctx.resume();
      const t0 = ctx.currentTime + 0.01, dur = 2.2;
      const out = ctx.createGain();
      out.gain.setValueAtTime(0.0001, t0);
      out.gain.exponentialRampToValueAtTime(0.5, t0 + 0.008);
      out.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(8000, freq * 10), t0);
      lp.frequency.exponentialRampToValueAtTime(Math.max(300, freq * 1.5), t0 + dur);
      lp.connect(out); out.connect(ctx.destination);
      [['sawtooth', 1, 0.35], ['triangle', 1, 0.6], ['sine', 2, 0.15]].forEach(([type, mul, vol]) => {
        const o = ctx.createOscillator(), gg = ctx.createGain();
        o.type = type; o.frequency.value = freq * mul; gg.gain.value = vol;
        o.connect(gg); gg.connect(lp); o.start(t0); o.stop(t0 + dur + 0.05);
      });
      st.muteUntil = performance.now() + (dur - 0.6) * 1000; // nie słuchamy własnego dźwięku
      st.fbuf = []; st.pend = []; st.cents = null;
    } catch (e) { /* brak dźwięku */ }
  }

  window.KolTuner = { mount, stop, INSTR };
})();
