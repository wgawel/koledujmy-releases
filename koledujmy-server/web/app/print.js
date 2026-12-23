/* Śpiewajmy – śpiewnik do druku: układ stron (A5/A4), dopasowanie każdej pieśni do jednej strony,
   opcjonalny spis treści. Wynik to dokument HTML z ustalonymi stronami, drukowany systemowo (lub do PDF). */
(function () {
  'use strict';

  const MM = 96 / 25.4, PT = 96 / 72;
  const FORMATS = {
    a5: { w: 148, h: 210, m: [11, 12, 13, 12], base: 11.5, min: 9, toc: 10.5, title: 22 },
    a4: { w: 210, h: 297, m: [15, 16, 17, 16], base: 13.5, min: 10.5, toc: 12, title: 28 },
  };
  const GAP = 7;   // mm między pieśniami na jednej stronie
  const COLGAP = 7; // mm między łamami

  const CSS = `
@page { size: var(--kp-w) var(--kp-h); margin: 0; }
.kp { color: #111; background: #fff; font-family: "Noto Serif", Georgia, "Times New Roman", serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.kp * { box-sizing: border-box; }
.kp-page { position: relative; overflow: hidden; background: #fff; page-break-after: always; break-after: page; }
.kp-page:last-child { page-break-after: auto; break-after: auto; }
.kp-in { position: absolute; }
.kp-num { position: absolute; left: 0; right: 0; text-align: center; font: 9pt system-ui, -apple-system, "Noto Sans", sans-serif; color: #555; }
.kp-song { display: flow-root; }
.kp-song + .kp-song { margin-top: ${GAP}mm; }
.kp-song h2 { font-size: 1.3em; line-height: 1.15; margin: 0 0 .15em; font-weight: 700; }
.kp-song .kp-meta { font: .72em system-ui, -apple-system, "Noto Sans", sans-serif; color: #444; margin: 0 0 .5em; }
.kp-cols { display: flex; gap: ${COLGAP}mm; align-items: flex-start; }
.kp-cols > div { flex: 1 1 0; min-width: 0; }
.kp .sec { margin: 0 0 .75em; }
.kp .sec:last-child { margin-bottom: 0; }
.kp .sec-chorus { border-left: 1.5pt solid #888; padding-left: .55em; margin-left: .1em; }
.kp .sec-bridge { padding-left: .7em; font-style: italic; }
.kp .slabel { font: 700 .66em system-ui, -apple-system, "Noto Sans", sans-serif; text-transform: uppercase; letter-spacing: .05em; color: #666; margin-bottom: .05em; }
.kp .ln { display: flex; flex-wrap: wrap; align-items: flex-end; column-gap: .6em; line-height: 1.28; padding: 0; break-inside: avoid; }
.kp .ln .lab { font-weight: 700; margin-right: -.3em; flex: none; }
.kp .ln.has-inl .lab { align-self: flex-start; padding-top: calc(.8em * 1.12); }
.kp .ln.cm { font-style: italic; color: #444; font-size: .85em; }
.kp .inl { display: inline; }
.kp .ln.has-inl > .inl { flex: 1 1 0; min-width: 0; }
.kp .wd { display: inline-flex; white-space: nowrap; vertical-align: bottom; }
.kp .seg { display: inline-flex; flex-direction: column; vertical-align: bottom; }
.kp .seg .ch { font: 700 .8em system-ui, -apple-system, "Noto Sans", sans-serif; line-height: 1.12; white-space: pre; padding-right: .3em; min-height: 1.12em; color: #8a1520; }
.kp .seg .tx { white-space: pre; }
.kp .ln:not(.has-inl) > .tx { flex: 1 1 auto; min-width: 0; white-space: normal; }
.kp .trail { margin-left: auto; flex: none; padding-left: .5em; font: 700 .8em system-ui, -apple-system, "Noto Sans", sans-serif; white-space: nowrap; color: #8a1520; }
.kp .cn { font-weight: 700; }
.kp .cx { font-style: normal; font-weight: 400; color: #555; }
.kp.nochords .seg .ch, .kp.nochords .trail { display: none; }
.kp-tt { font-size: 1.9em; font-weight: 700; text-align: center; margin: 0 0 .2em; line-height: 1.15; }
.kp-tsub { text-align: center; font: .8em system-ui, -apple-system, "Noto Sans", sans-serif; color: #555; margin: 0 0 1.2em; }
.kp-toch { font: 700 .75em system-ui, -apple-system, "Noto Sans", sans-serif; text-transform: uppercase; letter-spacing: .08em; color: #555; margin: 0 0 .6em; }
.kp-toc { display: flex; align-items: baseline; gap: .4em; line-height: 1.45; }
.kp-toc .t { flex: 0 1 auto; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kp-toc .d { flex: 1 1 auto; border-bottom: 1pt dotted #999; transform: translateY(-.25em); min-width: 1em; }
.kp-toc .p { flex: none; font-variant-numeric: tabular-nums; }
`;

  // Ukryty pojemnik do mierzenia (te same style co w wydruku)
  let meas = null;
  function measurer() {
    if (meas) return meas;
    const st = document.createElement('style'); st.id = 'kp-css'; st.textContent = CSS; document.head.appendChild(st);
    meas = document.createElement('div');
    meas.className = 'kp';
    meas.setAttribute('aria-hidden', 'true');
    meas.style.cssText = 'position:absolute;left:-20000px;top:0;visibility:hidden;pointer-events:none;';
    document.body.appendChild(meas);
    return meas;
  }

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  // Sekcje z HTML pieśni (renderSong daje ciąg <section>…</section>)
  function splitSections(html) { return html.match(/<section[\s\S]*?<\/section>/g) || [html]; }

  function songHead(it) { return `<h2>${esc(it.title)}</h2>${it.meta ? `<div class="kp-meta">${esc(it.meta)}</div>` : ''}`; }
  function blockHtml(it, lay, secs) {
    const s = secs || it.secs;
    const body = lay.cols === 2
      ? `<div class="kp-cols"><div>${s.slice(0, lay.split).join('')}</div><div>${s.slice(lay.split).join('')}</div></div>`
      : s.join('');
    return `<div class="kp-song" style="font-size:${lay.size}pt">${songHead(it)}${body}</div>`;
  }

  // Wysokości (px) przy danym rozmiarze: cała pieśń w 1 łamie, nagłówek, sekcje w łamie połówkowym
  function measure(it, size, widthPx, colPx) {
    const m = measurer();
    m.style.width = widthPx + 'px';
    m.innerHTML = `<div class="kp-song" style="font-size:${size}pt">${songHead(it)}<div class="b">${it.secs.join('')}</div></div>`;
    const blk = m.firstElementChild, b = blk.querySelector('.b');
    const total = blk.getBoundingClientRect().height;
    const head = b.getBoundingClientRect().top - blk.getBoundingClientRect().top;
    const secs1 = Array.from(b.children).map(e => { const r = e.getBoundingClientRect(); return r.height; });
    const wraps1 = wraps(b);
    // w połówce strony
    b.style.width = colPx + 'px';
    const tops = Array.from(b.children).map(e => e.getBoundingClientRect());
    const gaps = parseFloat(getComputedStyle(b.children[0] || b).marginBottom) || 0;
    const secs2 = tops.map(r => r.height);
    return { total, head, secs1, secs2, gap: gaps, wraps1, wraps2: wraps(b) };
  }

  // Skład pieśni na wielu stronach: sekcje (a w razie potrzeby wiersze) płyną przez łamy i strony
  function flow(it, size, cols, W, colW, H) {
    const m = measurer();
    const cw = cols === 2 ? colW : W;
    m.style.width = W + 'px';
    m.innerHTML = `<div class="kp-song" style="font-size:${size}pt">${songHead(it)}<div class="b" style="width:${cw}px">${it.secs.join('')}</div></div>`;
    const blk = m.firstElementChild, b = blk.querySelector('.b');
    const head = b.getBoundingClientRect().top - blk.getBoundingClientRect().top;
    const cm = document.createElement('div'); cm.className = 'kp-meta'; cm.textContent = 'X (cd.)'; blk.insertBefore(cm, b);
    const contH = cm.getBoundingClientRect().height + (parseFloat(getComputedStyle(cm).marginBottom) || 0); cm.remove();
    const secEls = Array.from(b.children);
    const gap = secEls.length > 1 ? parseFloat(getComputedStyle(secEls[0]).marginBottom) || 0 : 0;
    const secs = secEls.map(e => ({ el: e, h: e.getBoundingClientRect().height, kids: Array.from(e.children).map(k => ({ el: k, h: k.getBoundingClientRect().height })) }));
    const pages = [];
    let page, col, left;
    const newCol = () => {
      if (!page || page.cols.length === cols) { page = { cols: [] }; pages.push(page); }
      col = []; page.cols.push(col);
      left = H - (pages.length === 1 ? head : contH);
    };
    newCol();
    secs.forEach(sc => {
      const need = sc.h + (col.length ? gap : 0);
      if (need <= left) { col.push(sc.el.outerHTML); left -= need; return; }
      if (sc.h <= H - contH && col.length) { newCol(); col.push(sc.el.outerHTML); left -= sc.h; return; }
      // dzielimy zwrotkę po wierszach
      let part = [], ph = col.length ? gap : 0;
      const flush = () => { if (!part.length) return; const c = sc.el.cloneNode(false); part.forEach(k => c.appendChild(k.cloneNode(true))); col.push(c.outerHTML); left -= ph; part = []; };
      sc.kids.forEach(k => {
        if (part.length && ph + k.h > left) { flush(); newCol(); ph = 0; }
        else if (!part.length && ph + k.h > left && col.length) { newCol(); ph = 0; }
        part.push(k.el); ph += k.h;
      });
      flush();
    });
    m.innerHTML = '';
    const st = `font-size:${size}pt`;
    return pages.map((pg, i) => {
      const body = cols === 2 ? `<div class="kp-cols"><div>${pg.cols[0].join('')}</div><div>${(pg.cols[1] || []).join('')}</div></div>` : pg.cols[0].join('');
      return `<div class="kp-song" style="${st}">${i === 0 ? songHead(it) : `<div class="kp-meta">${esc(it.title)} (cd.)</div>`}${body}</div>`;
    });
  }

  // Ile wierszy zawinęło się na dwie linie (wiersze z akordami i bez liczone osobno)
  function wraps(b) {
    const lns = Array.from(b.querySelectorAll('.ln:not(.cm)'));
    const hs = { a: [], b: [] };
    const all = lns.map(l => { const k = l.classList.contains('has-inl') ? 'a' : 'b'; const h = l.getBoundingClientRect().height; hs[k].push(h); return [k, h]; });
    const min = { a: Math.min(...hs.a), b: Math.min(...hs.b) };
    return all.filter(([k, h]) => h > min[k] * 1.45).length;
  }

  // Najlepszy podział sekcji na 2 łamy (minimalna wysokość wyższego łamu)
  function bestSplit(hs, gap) {
    let best = { h: Infinity, k: 1 };
    const sum = (a, b) => { let s = 0; for (let i = a; i < b; i++) s += hs[i] + (i < b - 1 ? gap : 0); return s; };
    for (let k = 1; k < hs.length; k++) {
      const h = Math.max(sum(0, k), sum(k, hs.length));
      if (h < best.h) best = { h, k };
    }
    return best;
  }

  /** items: [{ id, title, meta, html }]; opts: { format, toc, title, newPage, chords } → { html, css, pages, fmt } */
  function layout(items, opts) {
    const f = FORMATS[opts.format] || FORMATS.a5;
    const [mt, mr, mb, ml] = f.m;
    const W = (f.w - ml - mr) * MM, H = (f.h - mt - mb) * MM - 2; // drobny zapas
    const colW = (W - COLGAP * MM) / 2;
    const m = measurer();
    m.classList.toggle('nochords', !opts.chords);

    // 1) Dla każdej pieśni: największa czcionka, przy której mieści się na jednej stronie
    const blocks = items.map(it0 => {
      const it = { ...it0, secs: splitSections(it0.html) };
      let lay = null, fallback = null;
      for (let size = f.base; size >= f.min - 0.01; size -= 0.5) {
        const r = measure(it, size, W, colW);
        if (!fallback) fallback = { size, cols: 1, h: r.total, r };
        if (r.total <= H) { lay = { size, cols: 1, h: r.total }; break; }
        if (it.secs.length > 1) {
          const sp = bestSplit(r.secs2, r.gap);
          const h2 = r.head + sp.h;
          if (h2 <= H) { lay = { size, cols: 2, split: sp.k, h: h2 }; break; }
        }
      }
      if (lay) return { it, lay, html: blockHtml(it, lay) };
      // Za długa nawet przy najmniejszej czcionce: czytelny rozmiar, ciągły skład na kolejnych stronach
      // (1 albo 2 łamy – co da mniej stron); zwrotki dzielone tylko, gdy same nie mieszczą się w łamie
      const one = flow(it, f.base, 1, W, colW, H), two = flow(it, f.base, 2, W, colW, H);
      return { it, multi: two.length < one.length ? two : one };
    });

    // 2) Układanie pieśni na stronach (pieśń nigdy nie dzieli się między strony, jeśli mieści się na jednej)
    const pages = [];
    let page = null;
    const newPage = () => { page = { blocks: [], used: 0 }; pages.push(page); return page; };
    for (const b of blocks) {
      b.page = null;
      if (b.multi) {
        newPage(); b.page = pages.length;
        b.multi.forEach((h, i) => { if (i) newPage(); page.blocks.push(h); page.used = H; });
        continue;
      }
      const need = b.lay.h + (page && page.blocks.length ? GAP * MM : 0);
      if (!page || opts.newPage || page.used + need > H) newPage();
      page.used += page.blocks.length ? b.lay.h + GAP * MM : b.lay.h;
      page.blocks.push(b.html);
      b.page = pages.length;
    }

    // 2b) Pieśń sama na stronie dostaje większą czcionkę, jeśli zostaje dużo miejsca (lepiej czytelna)
    for (const pg of pages) {
      const own = blocks.filter(b => b.lay && pages[b.page - 1] === pg);
      if (own.length !== 1 || pg.blocks.length !== 1) continue;
      const b = own[0];
      for (let size = b.lay.size + 0.5; size <= f.base + 1.5 + 0.01; size += 0.5) {
        const r = measure(b.it, size, W, colW);
        let lay = null;
        const w = b.lay.cols === 1 ? r.wraps1 : r.wraps2;
        if (b.wraps === undefined) { const r0 = measure(b.it, b.lay.size, W, colW); b.wraps = b.lay.cols === 1 ? r0.wraps1 : r0.wraps2; }
        if (w > b.wraps) break; // większa czcionka łamałaby wiersze – zostaje mniejsza
        if (b.lay.cols === 1 && r.total <= H) lay = { size, cols: 1, h: r.total };
        else if (b.lay.cols === 2) { const sp = bestSplit(r.secs2, r.gap); if (r.head + sp.h <= H) lay = { size, cols: 2, split: sp.k, h: r.head + sp.h }; }
        if (!lay) break;
        b.lay = lay; b.html = blockHtml(b.it, lay); pg.blocks[0] = b.html;
      }
    }

    // 3) Spis treści (strony liczone od początku dokumentu)
    let front = [];
    if (opts.toc || opts.title) {
      m.style.width = W + 'px';
      const head = `${opts.title ? `<div class="kp-tt">${esc(opts.title)}</div><div class="kp-tsub">${items.length} ${plural(items.length)}</div>` : ''}${opts.toc ? '<div class="kp-toch">Spis treści</div>' : ''}`;
      m.innerHTML = `<div style="font-size:${f.toc}pt">${head}<div class="kp-toc"><span class="t">X</span><span class="d"></span><span class="p">99</span></div></div>`;
      const box = m.firstElementChild;
      const headH = box.lastElementChild.getBoundingClientRect().top - box.getBoundingClientRect().top;
      const rowH = box.lastElementChild.getBoundingClientRect().height;
      if (!opts.toc) front = [`<div style="font-size:${f.toc}pt">${head}</div>`];
      else {
        const per1 = Math.max(1, Math.floor((H - headH) / rowH)), per = Math.max(1, Math.floor(H / rowH));
        const nToc = blocks.length <= per1 ? 1 : 1 + Math.ceil((blocks.length - per1) / per);
        const rows = blocks.map(b => `<div class="kp-toc"><span class="t">${esc(b.it.title)}</span><span class="d"></span><span class="p">${b.page + nToc}</span></div>`);
        for (let i = 0, p = 0; i < rows.length || p === 0; p++) {
          const n = p === 0 ? per1 : per;
          front.push(`<div style="font-size:${f.toc}pt">${p === 0 ? head : ''}${rows.slice(i, i + n).join('')}</div>`);
          i += n;
        }
      }
    }
    m.innerHTML = '';

    const all = front.map(h => [h]).concat(pages.map(p => p.blocks));
    const pageCss = `width:${f.w}mm;height:${f.h - 0.4}mm`;
    const inCss = `top:${mt}mm;left:${ml}mm;right:${mr}mm;bottom:${mb}mm`;
    const numCss = `bottom:${Math.max(4, mb / 2 - 2)}mm`;
    const pagesHtml = all.map((bl, i) => `<div class="kp-page" style="${pageCss}"><div class="kp-in" style="${inCss}">${bl.join('')}</div>${i > 0 || !front.length ? `<div class="kp-num" style="${numCss}">${i + 1}</div>` : ''}</div>`).join('');
    const css = CSS.replace('var(--kp-w) var(--kp-h)', `${f.w}mm ${f.h}mm`);
    return { pages: all.length, css, body: `<div class="kp${opts.chords ? '' : ' nochords'}">${pagesHtml}</div>`, fmt: opts.format };
  }

  function plural(n) { return n === 1 ? 'pieśń' : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20)) ? 'pieśni' : 'pieśni'; }

  function documentHtml(res, title) {
    return `<!doctype html><html lang="pl"><head><meta charset="utf-8"><title>${esc(title || 'Śpiewnik')}</title><style>html,body{margin:0;padding:0;background:#fff}${res.css}</style></head><body>${res.body}</body></html>`;
  }

  window.KolPrint = { layout, documentHtml, FORMATS };
})();
