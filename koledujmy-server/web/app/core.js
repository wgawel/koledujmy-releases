/* Śpiewajmy – rdzeń: format pieśni, akordy, transpozycja, renderowanie, diagramy chwytów.
 * Wspólny dla aplikacji (WebView) i strony gości. Bez zależności. */
(function (global) {
  'use strict';

  // ---------- Nazwy dźwięków ----------
  const PL_NAMES = ['C', 'Cis', 'D', 'Es', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'B', 'H'];
  const PL_MINOR = ['c', 'cis', 'd', 'es', 'e', 'f', 'fis', 'g', 'gis', 'a', 'b', 'h'];
  const INT_NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];
  const LETTER = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, H: 11 };

  // Dopuszczalne oznaczenia rodzaju akordu (po literze i znaku chromatycznym).
  const QUAL_RE = /^(?:maj7|maj9|maj|M7|mi|min|m(?!aj)|dim7|dim|°|aug|\+9|\+|sus2|sus4|sus|add9|add2|add11|7|9|11|13|6|5|4|2|\(|\)|b5|#5|b9|#9|-)*$/;

  function rootValue(letter, acc, notation) {
    const up = letter.toUpperCase();
    let v;
    if (up === 'B') v = notation === 'int' ? 11 : 10; // pl: B = b-mol (B♭), H = h
    else if (up === 'H') v = 11;
    else v = LETTER[up];
    if (v === undefined) return null;
    if (acc === 'is' || acc === '#') v += 1;
    else if (acc === 'es' || acc === 's' || acc === 'b') v -= 1;
    else if (acc === 'isis') v += 2;
    return (v + 12) % 12;
  }

  /** Parsuje pojedynczy akord. notation: 'pl' (małe litery = moll, H, B=B♭) lub 'int' (Am, B, Bb). */
  function parseChord(tok, notation) {
    if (!tok) return null;
    let t = tok.trim().replace(/^\(|\)$/g, '').replace(/^-+|-+$/g, '');
    if (!t) return null;
    let bass = null;
    const slash = t.indexOf('/');
    if (slash > 0) {
      const b = parseRoot(t.slice(slash + 1), notation);
      if (b && b.rest === '') bass = b.value;
      t = t.slice(0, slash);
    }
    const r = parseRoot(t, notation);
    if (!r) return null;
    let rest = r.rest, minor = r.minor;
    if (/^(m(?!aj)|mi|min)/.test(rest)) { minor = true; rest = rest.replace(/^(min|mi|m)/, ''); }
    if (rest === '-' ) { minor = true; rest = ''; }
    if (/^0$|^o$/.test(rest)) rest = 'dim'; // zapis polski: a0 = a zmniejszony
    if (!QUAL_RE.test(rest)) return null;
    let qual = rest.replace('°', 'dim').replace(/^\+$/, 'aug').replace(/^M7$/, 'maj7');
    if (qual === 'dim' || qual === 'dim7') minor = false;
    return { root: r.value, minor, qual, bass, acc: r.acc };
  }

  function parseRoot(t, notation) {
    const m = /^([A-Ha-h])(isis|is|es|s(?![a-z])|s(?=maj|sus|add|dim)|#|b(?![a-z])|b(?=m|sus|add|dim|aug))?(.*)$/.exec(t);
    if (!m) return null;
    let letter = m[1], acc = m[2] || '', rest = m[3];
    // "s" jako bemol tylko po A/E (As, Es); "b" jako bemol tylko w zapisie międzynarodowym
    if (acc === 's' && !/[AEae]/.test(letter)) return null;
    if (acc === 'es' && /[AEae]/.test(letter)) { acc = 's'; rest = 'e' + rest; } // nie dotyczy (Aes)
    if (acc === 'b' && notation !== 'int' && !/^[A-Ga-g]$/.test(letter)) return null;
    let value = rootValue(letter, acc, notation);
    if (/^[Bb]$/.test(letter) && acc === 'b') value = 10; // „Bb” zawsze jako B♭
    if (value === null) return null;
    const mark = /^(is|#)$/.test(acc) ? '#' : acc ? 'b' : ''; // pisownia: krzyżyk albo bemol
    const minor = notation !== 'int' && letter === letter.toLowerCase();
    if (notation === 'int' && letter === letter.toLowerCase()) {
      // dopuszczamy małe litery jako moll także w zapisie międzynarodowym
      return { value, minor: true, rest, acc: mark };
    }
    return { value, minor, rest, acc: mark };
  }

  /**
   * Czy pisać As i Des zamiast Gis i Cis. Bez transpozycji zostaje pisownia ze śpiewnika. Po transpozycji decyduje
   * otoczenie: akordy tonacji z bemolami (c, f, b, C, F, B, Es) albo z krzyżykami (cis, fis, gis, E, A, H).
   * Przy remisie As, ale Cis. Zwraca { as, des }.
   */
  function flatNames(chords, shift) {
    const seen = new Set();
    const written = (shift || 0) % 12 ? [] : chords.filter(c => !c.minor && !/dim/.test(c.qual) && c.acc);
    const pick = (v, guess) => { const c = written.find(x => x.root === v); return c ? c.acc === 'b' : guess; };
    let flat = 0, sharp = 0;
    for (const c of chords) {
      if (/dim/.test(c.qual)) continue;
      const k = ((c.root + (shift || 0)) % 12 + 12) % 12 + (c.minor ? 'm' : '');
      if (seen.has(k)) continue;
      seen.add(k);
      if (['0', '5', '10', '3', '0m', '5m', '10m'].includes(k)) flat++;
      else if (['4', '9', '11', '1m', '6m', '8m'].includes(k)) sharp++;
    }
    return { as: pick(8, flat >= sharp), des: pick(1, flat > sharp) };
  }

  /** Nazwa akordu po transpozycji. flats: wynik flatNames (bez niego zawsze Gis i Cis). */
  function chordName(c, notation, shift, flats) {
    const root = ((c.root + (shift || 0)) % 12 + 12) % 12, int = notation === 'int';
    let name;
    // akord durowy albo bas: As/Des, gdy pieśń jest w bemolach; zmniejszone i molowe zostają z krzyżykiem
    const flatOf = v => flats && v === 8 && flats.as ? (int ? 'Ab' : 'As') : flats && v === 1 && flats.des ? (int ? 'Db' : 'Des') : '';
    if (notation === 'int') {
      name = (!c.minor && !/dim/.test(c.qual) && flatOf(root) || INT_NAMES[root]) + (c.minor ? 'm' : '') + c.qual;
    } else {
      name = (c.minor ? PL_MINOR[root] : !/dim/.test(c.qual) && flatOf(root) || PL_NAMES[root]) + c.qual;
    }
    if (c.bass !== null && c.bass !== undefined) {
      const b = ((c.bass + (shift || 0)) % 12 + 12) % 12;
      const third = !c.minor && b === (root + 4) % 12 && [4, 9].includes(root); // E/Gis, A/Cis: tercja akordu, zawsze z krzyżykiem
      name += '/' + (!third && flatOf(b) || (int ? INT_NAMES[b] : PL_NAMES[b]));
    }
    return name;
  }

  function simplify(c) {
    let qual = '';
    if (/dim/.test(c.qual)) qual = 'dim';
    return { root: c.root, minor: c.minor, qual, bass: null };
  }

  /** Wersja „łatwa” akordu po przesunięciu: trójdźwięk albo septyma – co łatwiej zagrać. */
  function easyChord(c, shift) {
    const root = ((c.root + shift) % 12 + 12) % 12;
    const tri = Object.assign(simplify(c), { root });
    if (/7|9|11|13/.test(c.qual) && !/maj/.test(c.qual)) {
      const sev = { root, minor: c.minor, qual: '7', bass: null };
      if (chordDifficulty(sev) < chordDifficulty(tri)) return sev;
    }
    return tri;
  }

  /**
   * Dzieli ciąg akordów (także sklejonych, np. "eGH7e" albo "C G (2x)") na elementy.
   * Zwraca null, jeśli ciąg zawiera coś innego niż akordy i oznaczenia powtórzeń.
   */
  function tokenizeChords(str, notation) {
    const out = [];
    const words = str.trim().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    for (const w of words) {
      if (/^\(?(x?\d+x?|\d+\s*razy|bis)\)?[.,]?$/i.test(w) || w === '|' || w === '-' || w === '–') { out.push({ extra: w }); continue; }
      const parts = splitGlued(w, notation);
      if (!parts) return null;
      for (const p of parts) out.push(p);
    }
    return out.some(o => o.chord) ? out : null;
  }

  function splitGlued(w, notation) {
    // najpierw cały wyraz
    const whole = parseChord(w, notation);
    if (whole) return [{ chord: whole, raw: w }];
    const res = [];
    let i = 0;
    while (i < w.length) {
      let found = null;
      for (let j = w.length; j > i; j--) {
        const piece = w.slice(i, j);
        const extra = /^\(?(x?\d+x?)\)?$/i.test(piece) && /^\(/.test(piece);
        if (extra) { found = { extra: piece, len: j - i }; break; }
        const c = parseChord(piece, notation);
        if (c) { found = { chord: c, raw: piece, len: j - i }; break; }
      }
      if (!found) return null;
      res.push(found);
      i += found.len;
    }
    return res;
  }

  // ---------- Format pieśni (ChordPro + chwyty na końcu wiersza po „|”) ----------
  const LABEL_RE = /^((?:K\.\s*W\.|↑[KW]\.|W[123]\.|[PD]\.|Kobiety:|Mężczyźni:|\d{1,2}[.)]|[IVX]{1,4}\.|Ref(?:ren)?\.?:?|Rit\.?:?|Refrain:?|Chorus:?|Ref\s*:|K\.|W\.|Solo:?|Wszyscy:?|Insieme:?)\s+)/i;

  /** „D DU DU | uwaga” → { strum, strumNote } */
  function parseStrum(val) { const k = val.indexOf('|'); return { strum: (k >= 0 ? val.slice(0, k) : val).trim(), strumNote: k >= 0 ? val.slice(k + 1).trim() : '' }; }

  function parseSong(text, extra) {
    const song = { title: '', subtitle: '', source: '', category: '', language: '', notation: 'pl', key: '', capo: 0, time: '', strum: '', strumNote: '', tags: [], songbook: [], number: 0, link: '', ref: '', alt: [], sections: [], abc: '', variants: [], raw: text };
    Object.assign(song, extra || {});
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let cur = null;
    let explicit = false; // sekcja otwarta dyrektywą {start_of_…}
    let lineNo = 0;
    const startSection = (type, label) => { cur = { type, label: label || '', lines: [] }; song.sections.push(cur); };
    const endSection = () => { cur = null; explicit = false; };
    const meta = {};
    let abc = null; // zapis nutowy ABC między {start_of_abc} a {end_of_abc}
    let abcName = ''; // {start_of_abc: nazwa}: nazwa wariantu = nuty drugiej melodii, inna = nazwa melodii podstawowej
    const named = [];
    let variant = null; // inny zestaw akordów (np. prostszy) między {start_of_variant: nazwa} a {end_of_variant}
    for (const rawLine of lines) {
      const line = rawLine.replace(/\s+$/, '');
      if (variant !== null) {
        if (/^\s*\{\s*(end_of_variant|eovar)\s*\}\s*$/i.test(line)) { if (variant.lines.length) song.variants.push(variant); variant = null; }
        else if (/^\s*\{/.test(line)) { // druga melodia może mieć własne metrum i bicie
          const vd = /^\s*\{\s*([a-zA-Z_]+)\s*:\s*(.*?)\s*\}\s*$/.exec(line), k = vd ? vd[1].toLowerCase() : '';
          if (k === 'time' || k === 'metrum') variant.time = vd[2];
          else if (k === 'strum' || k === 'strumming' || k === 'bicie') Object.assign(variant, parseStrum(vd[2]));
        } else if (line.trim() && !/^\s*#/.test(line)) variant.lines.push(parseLine(line, song.notation));
        continue;
      }
      const vm = /^\s*\{\s*(?:start_of_variant|sovar)\s*(?::\s*(.*?))?\s*\}\s*$/i.exec(line);
      if (vm) { variant = { name: vm[1] || 'Prostsze akordy', lines: [] }; continue; }
      if (abc !== null) {
        if (/^\s*\{\s*(end_of_abc|eoa)\s*\}\s*$/i.test(line)) { if (abcName) named.push({ name: abcName, abc: abc.join('\n') }); else song.abc = (song.abc ? song.abc + '\n\n' : '') + abc.join('\n'); abc = null; }
        else abc.push(rawLine);
        continue;
      }
      const am = /^\s*\{\s*(?:start_of_abc|soa)\s*(?::([^}]*))?\}\s*$/i.exec(line);
      if (am) { abc = []; abcName = (am[1] || '').trim(); continue; }
      const d = /^\s*\{\s*([a-zA-Z_]+)\s*(?::\s*(.*?))?\s*\}\s*$/.exec(line);
      if (d) {
        const name = d[1].toLowerCase(), val = (d[2] || '').trim();
        switch (name) {
          case 'title': case 't': song.title = val; break;
          case 'subtitle': case 'st': song.subtitle = val; break;
          case 'source': song.source = val; break;
          case 'category': song.category = val; break;
          case 'language': case 'lang': song.language = val; break;
          case 'notation': song.notation = /int|en|us|eng/i.test(val) ? 'int' : 'pl'; break;
          case 'key': song.key = val; break;
          case 'capo': song.capo = parseInt(val, 10) || 0; break;
          case 'time': case 'metrum': song.time = val; break;
          case 'strum': case 'strumming': case 'bicie': Object.assign(song, parseStrum(val)); break;
          case 'tags': case 'tag': song.tags = val.split(/[,;]/).map(s => s.trim()).filter(Boolean); break;
          case 'songbook': song.songbook = val.split(/[,;]/).map(s => s.trim()).filter(Boolean); break;
          case 'number': song.number = parseInt(val, 10) || 0; break;
          case 'ref': song.ref = val; break;
          case 'link': song.link = /^https:\/\//.test(val) ? val : ''; break;
          case 'alt': song.alt = val.split('|').map(s => s.trim()).filter(Boolean); break;
          case 'artist': case 'composer': case 'lyricist': case 'author': meta[name] = val; break;
          case 'start_of_chorus': case 'soc': startSection('chorus', val || 'Ref.'); explicit = true; break;
          case 'start_of_verse': case 'sov': startSection('verse', val); explicit = true; break;
          case 'start_of_bridge': case 'sob': startSection('bridge', val); explicit = true; break;
          case 'end_of_chorus': case 'eoc': case 'end_of_verse': case 'eov': case 'end_of_bridge': case 'eob': endSection(); break;
          case 'comment': case 'c': case 'comment_italic': case 'ci': case 'highlight':
            if (!cur) startSection('plain');
            cur.lines.push({ comment: true, text: val, li: lineNo++ });
            break;
          case 'chorus':
            if (!cur) startSection('plain');
            cur.lines.push({ comment: true, text: val || 'Ref.', li: lineNo++, chorusRef: true });
            break;
          default: break; // nieznane dyrektywy pomijamy
        }
        continue;
      }
      if (/^\s*#/.test(line)) continue; // komentarz źródła
      if (!line.trim()) { if (!explicit) cur = null; continue; }
      const parsed = parseLine(line, song.notation);
      if (!cur) {
        let type = 'verse';
        if (parsed.label && /^(ref|rit|chorus|refrain)/i.test(parsed.label)) type = 'chorus';
        else if (!parsed.label || !/^\d/.test(parsed.label)) type = 'plain';
        startSection(type, '');
      }
      parsed.li = lineNo++;
      cur.lines.push(parsed);
    }
    song.meta = meta;
    for (const n of named) {
      const v = song.variants.find(x => normalize(x.name) === normalize(n.name));
      if (v) v.abc = n.abc;
      else if (!song.abc) { song.abc = n.abc; song.abcName = n.name; }
    }
    if (!song.title) {
      const first = song.sections.flatMap(s => s.lines).find(l => !l.comment);
      song.title = first ? lineText(first).replace(/[,.;:!?]+$/, '') : 'Bez tytułu';
    }
    if (!song.key) {
      const c = firstChord(song);
      if (c) song.key = chordName(c, song.notation, 0);
    }
    return song;
  }

  function parseLine(line, notation) {
    let rest = line.replace(/^\s+/, '');
    let label = '';
    const lm = LABEL_RE.exec(rest);
    if (lm && rest.length > lm[1].length) { label = lm[1].trim(); rest = rest.slice(lm[1].length); }
    // chwyty na końcu wiersza: "tekst | C G"
    let trail = null;
    const bar = rest.lastIndexOf('|');
    if (bar >= 0) {
      const right = rest.slice(bar + 1);
      const toks = right.trim() ? tokenizeChords(right, notation) : null;
      if (toks) { trail = toks; rest = rest.slice(0, bar).replace(/\s+$/, ''); }
    }
    const parts = [];
    const re = /\[([^\]]*)\]/g;
    let last = 0, m, pendingChord = null;
    while ((m = re.exec(rest))) {
      const txt = rest.slice(last, m.index);
      if (txt || pendingChord !== null) parts.push({ chordRaw: pendingChord, text: txt });
      pendingChord = m[1];
      last = re.lastIndex;
    }
    const tail = rest.slice(last);
    if (tail || pendingChord !== null) parts.push({ chordRaw: pendingChord, text: tail });
    for (const p of parts) {
      if (p.chordRaw !== null && p.chordRaw !== undefined) {
        const c = parseChord(p.chordRaw, notation);
        if (c) p.chord = c; else {
          const toks = tokenizeChords(p.chordRaw, notation);
          if (toks) p.chords = toks; else p.chordText = p.chordRaw;
        }
      }
    }
    return { label, parts, trail };
  }

  function lineText(l) { return l.comment ? l.text : l.parts.map(p => p.text).join(''); }

  function firstChord(song) {
    for (const s of song.sections) for (const l of s.lines) {
      if (l.comment) continue;
      for (const p of l.parts) { if (p.chord) return p.chord; if (p.chords) { const c = p.chords.find(x => x.chord); if (c) return c.chord; } }
      if (l.trail) { const c = l.trail.find(x => x.chord); if (c) return c.chord; }
    }
    return null;
  }

  function allChords(song) {
    const list = [];
    const add = c => { if (c) list.push(c); };
    for (const s of song.sections) for (const l of s.lines) {
      if (l.comment) continue;
      for (const p of l.parts) { add(p.chord); if (p.chords) p.chords.forEach(x => add(x.chord)); }
      if (l.trail) l.trail.forEach(x => add(x.chord));
    }
    return list;
  }

  function hasChords(song) { return allChords(song).length > 0; }

  // ---------- Trudność chwytów i kapodaster ----------
  // Klucz: wartość dźwięku + rodzaj (''|'m'|'7'|'m7'...). Wartość 1 = łatwy chwyt otwarty.
  const EASY = new Set(['0:', '2:', '4:', '7:', '9:', '9:m', '2:m', '4:m', '4:7', '9:7', '2:7', '7:7', '0:7', '11:7', '9:m7', '4:m7', '2:m7', '0:maj7', '5:maj7', '9:sus4', '2:sus4', '4:sus4', '9:sus2', '2:sus2']);
  function chordDifficulty(c) {
    const key = c.root + ':' + (c.minor ? 'm' : '') + c.qual;
    if (EASY.has(key)) return 1;
    const tri = c.root + ':' + (c.minor ? 'm' : '');
    if (EASY.has(tri)) return 1.5; // łatwy po uproszczeniu
    return 3;
  }

  /** Najlepsze położenie kapodastra (0–7) dla akordów pieśni po transpozycji. */
  function bestCapo(song, shift) {
    const chords = allChords(song);
    if (!chords.length) return 0;
    let best = 0, bestScore = Infinity;
    for (let capo = 0; capo <= 7; capo++) {
      let score = capo * 0.15;
      for (const c of chords) score += chordDifficulty(easyChord(c, shift - capo));
      if (score < bestScore - 0.01) { bestScore = score; best = capo; }
    }
    return best;
  }

  // ---------- Powtarzanie chwytów w kolejnych zwrotkach ----------
  // Zwrotki bez chwytów dostają chwyty z pierwszej zwrotki (lub refrenu) z chwytami.
  // Chwyty nad tekstem przenosimy według sylab: ten sam numer sylaby w wierszu.
  const VOWELS = 'aąeęioóuyáéíóúàèìòùâêîôûäëïöüæøåаеёиоуыэюяіїє';
  const isVowel = ch => !!ch && VOWELS.includes(ch.toLowerCase());
  const isLetter = ch => !!ch && /\p{L}/u.test(ch);
  function nuclei(text) {
    const out = [];
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (!isVowel(c)) continue;
      // polskie „i” przed samogłoską (nie, się, ciebie) nie tworzy sylaby
      if (c.toLowerCase() === 'i' && isVowel(text[i + 1]) && i > 0 && isLetter(text[i - 1]) && !isVowel(text[i - 1])) continue;
      // kolejne samogłoski „au”, „eu” traktujemy jak dwie sylaby, inne pary też (wystarczająco dobrze)
      out.push(i);
    }
    return out;
  }
  function onsetOf(text, n, nucl) {
    let pos = n;
    const prevNuc = nucl.filter(x => x < n).pop();
    // początek wyrazu?
    let j = n;
    while (j > 0 && isLetter(text[j - 1]) && (prevNuc === undefined || j - 1 > prevNuc)) j--;
    if (j === 0 || !isLetter(text[j - 1])) return j; // pierwsza sylaba wyrazu – od początku wyrazu
    if (text[pos - 1] && text[pos - 1].toLowerCase() === 'i' && !nucl.includes(pos - 1)) pos--;
    if (pos - 1 > (prevNuc === undefined ? -1 : prevNuc) && isLetter(text[pos - 1])) pos--;
    return pos;
  }
  function chordPositions(line) {
    // [{pos, chord|chords}] w tekście wiersza wzorcowego
    const res = []; let pos = 0;
    for (const p of line.parts) {
      if (p.chord || p.chords) res.push({ pos, chord: p.chord, chords: p.chords });
      pos += p.text.length;
    }
    return { text: line.parts.map(p => p.text).join(''), chords: res };
  }
  function mapLineChords(patternLine, targetLine) {
    const src = chordPositions(patternLine);
    if (!src.chords.length) return null;
    const sn = nuclei(src.text);
    const text = targetLine.parts.map(p => p.text).join('');
    const tn = nuclei(text);
    const placed = [];
    for (const c of src.chords) {
      const k = sn.filter(x => x < c.pos).length;
      // akord przed pierwszą literą wiersza = początek wiersza
      const firstLetter = text.search(/\p{L}/u);
      let at;
      if (k === 0 && /^[^\p{L}]*$/u.test(src.text.slice(0, c.pos))) at = Math.max(0, firstLetter);
      else if (k < tn.length) at = onsetOf(text, tn[k], tn);
      else at = text.length;
      placed.push({ at, toks: c.chord ? [{ chord: c.chord }] : c.chords });
    }
    placed.sort((a, b) => a.at - b.at);
    const parts = []; let last = 0; let pending = null;
    const flush = upto => { const t = text.slice(last, upto); if (pending || t) parts.push(Object.assign({ text: t, rep: true }, pending || {})); pending = null; last = upto; };
    for (const pl of placed) {
      if (pending && pl.at === last) { // ten sam punkt – łączymy chwyty
        const toks = (pending.chord ? [{ chord: pending.chord }] : pending.chords || []).concat(pl.toks);
        pending = { chords: toks };
        continue;
      }
      flush(pl.at);
      pending = pl.toks.length === 1 && pl.toks[0].chord ? { chord: pl.toks[0].chord } : { chords: pl.toks };
    }
    flush(text.length);
    if (pending) parts.push(Object.assign({ text: '', rep: true }, pending));
    return parts;
  }
  function sectionHasChords(s) { return s.lines.some(l => !l.comment && (l.trail || l.parts.some(p => p.chord || p.chords))); }
  function groupOf(s) { return s.type === 'chorus' ? 'chorus' : s.type === 'bridge' ? 'bridge' : 'verse'; }

  // ---------- Renderowanie ----------
  function esc(s) { return String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch])); }

  // Klucz porównania wierszy: sam tekst, bez interpunkcji i wielkości liter
  function lineKey(l) { return lineText(l).toLowerCase().replace(/\(\s*\d+\s*x\s*\)|\(\s*x\s*\d+\s*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

  /** Zwraca kopię pieśni z akordami wariantu nr idx (pozostałe wiersze bez zmian). Druga melodia wnosi też swoje nuty, metrum i bicie. */
  function applyVariant(song, idx) {
    const v = song.variants && song.variants[idx];
    if (!v) return song;
    const keys = v.lines.map(lineKey);
    const lineHas = l => !l.comment && (l.trail || l.parts.some(p => p.chord || p.chords));
    const sig = l => JSON.stringify(allChords({ sections: [{ lines: [l] }] }).map(c => chordName(c, 'int', 0)));
    const bySig = {}; // wiersze z tą samą melodią (te same akordy) dostają akordy wariantu przez sylaby
    let ptr = 0;
    const pass = l => {
      if (!lineHas(l)) return l; // wiersze bez akordów dostaną je z powtarzanego wzoru
      const k = lineKey(l);
      let j = -1;
      for (let i = ptr; i < keys.length; i++) if (keys[i] === k) { j = i; break; }
      if (j < 0) j = keys.indexOf(k); // np. powtórzony refren
      if (j < 0) return null;
      if (j >= ptr) ptr = j + 1;
      const vl = v.lines[j];
      if (!bySig[sig(l)]) bySig[sig(l)] = vl;
      return withChords(l, vl);
    };
    // akordy wiersza wariantu na tekście naszego wiersza (zachowuje np. „(2x)”)
    const withChords = (l, vl) => {
      if (vl.trail || !lineHas(vl)) return { ...l, parts: [{ text: lineText(l) }], trail: vl.trail || null };
      const parts = mapLineChords(vl, l);
      return parts ? { ...l, parts: parts.map(p => { const q = { ...p }; delete q.rep; return q; }), trail: null } : l;
    };
    const first = song.sections.map(s => s.lines.map(pass));
    const sections = song.sections.map((s, i) => ({ ...s, lines: s.lines.map((l, j) => {
      if (first[i][j]) return first[i][j];
      const vl = bySig[sig(l)];
      return vl ? withChords(l, vl) : l;
    }) }));
    const own = v.time ? { time: v.time, strum: v.strum || '', strumNote: v.strumNote || '' } : {};
    return { ...song, ...own, abc: v.abc || song.abc, sections };
  }

  /**
   * opts: { transpose, notation ('pl'|'int'), chords ('show'|'hide'|'easy'), repeatChords (bool) }
   * Zwraca { html, capo, shapeShift, chordsUsed: [nazwy] }
   */
  function renderSong(song, opts) {
    opts = Object.assign({ transpose: 0, notation: 'pl', chords: 'show', repeatChords: true }, opts || {});
    const show = opts.chords !== 'hide' && hasChords(song);
    let capo = 0;
    let shift = opts.transpose || 0;
    if (opts.chords === 'easy') { capo = bestCapo(song, shift); shift -= capo; }
    const easy = opts.chords === 'easy';
    const used = [];
    const flats = flatNames(allChords(song), shift);
    const nameOf = c => {
      const n = easy ? chordName(easyChord(c, shift), opts.notation, 0, flats) : chordName(c, opts.notation, shift, flats);
      if (!used.includes(n)) used.push(n);
      return n;
    };
    const tokHtml = toks => toks.map(t => t.chord ? `<b class="cn" data-ch="${esc(nameOf(t.chord))}">${esc(nameOf(t.chord))}</b>` : `<i class="cx">${esc(t.extra || t.raw || '')}</i>`).join(' ');

    // Wzorce chwytów: pierwsza zwrotka / refren / bridge z chwytami (do powtarzania w kolejnych)
    const patterns = {};
    if (show && opts.repeatChords) {
      for (const s of song.sections) {
        const g = groupOf(s);
        // wzorem jest pierwsza sekcja z akordami i tekstem (wstęp „| C F G” się nie liczy)
        if (!patterns[g] && sectionHasChords(s) && s.lines.some(l => !l.comment && lineText(l).trim())) patterns[g] = s.lines.filter(l => !l.comment);
      }
    }

    let html = '';
    for (const s of song.sections) {
      const cls = 'sec sec-' + s.type;
      html += `<section class="${cls}">`;
      if (s.label) html += `<div class="slabel">${esc(s.label)}</div>`;
      const content = s.lines.filter(l => !l.comment);
      const pat = patterns[groupOf(s)];
      const useRepeat = pat && content.length && !sectionHasChords(s) && (content.length === pat.length || content.length % pat.length === 0 || pat.length % content.length === 0) ? pat : null;
      let ci = 0;
      for (const l of s.lines) {
        if (l.comment) { html += `<div class="ln cm" data-li="${l.li}">${esc(l.text)}</div>`; continue; }
        const lab = l.label ? `<span class="lab">${esc(l.label)}</span>` : '';
        const sung = lineText(l).replace(/\s*\((?:\d+x|bis)[^)]*\)\s*$/, ''); // „(bis W)” na końcu nie zmienia części wszystkich w część kantora
        const allCaps = /[A-ZĄĆĘŁŃÓŚŹŻ]{3}/.test(sung) && sung === sung.toUpperCase();
        const pl = useRepeat ? useRepeat[ci % useRepeat.length] : null;
        const mapped = pl && pl.parts.some(p => p.chord || p.chords) ? mapLineChords(pl, l) : null;
        const parts = mapped || l.parts;
        const inline = show && parts.some(p => p.chord || p.chords || p.chordText);
        let body = '';
        if (inline) {
          const segs = [];
          for (const p of parts) {
            let ch = '';
            if (p.chord) ch = `<b class="cn" data-ch="${esc(nameOf(p.chord))}">${esc(nameOf(p.chord))}</b>`;
            else if (p.chords) ch = tokHtml(p.chords);
            else if (p.chordText) ch = `<i class="cx">${esc(p.chordText)}</i>`;
            // dzielimy tekst na wyrazy, żeby wiersz mógł się zawijać
            const words = p.text.split(/(?<=\s)/);
            const first = words.shift() || '';
            segs.push({ h: `<span class="seg${ch ? '' : ' nc'}"><span class="ch${p.rep ? ' rep' : ''}">${ch || '&nbsp;'}</span><span class="tx">${esc(first) || '&nbsp;'}</span></span>`, sp: !first || /\s$/.test(first) || (!words.length && !first) });
            for (const w of words) segs.push({ h: `<span class="seg nc"><span class="ch">&nbsp;</span><span class="tx">${esc(w)}</span></span>`, sp: /\s$/.test(w) });
          }
          // segmenty jednego wyrazu (akord w środku słowa) nie mogą się rozdzielić przy zawijaniu
          let word = '';
          segs.forEach((sg, i) => { word += sg.h; if (sg.sp || i === segs.length - 1) { body += word.includes('</span></span><span class="seg') ? `<span class="wd">${word}</span>` : word; word = ''; } });
          body = `<span class="inl">${body}</span>`;
        } else {
          body = `<span class="tx">${esc(lineText(l))}</span>`;
        }
        let trail = '';
        if (show && l.trail) trail = `<span class="trail">${tokHtml(l.trail)}</span>`;
        else if (show && pl && pl.trail) trail = `<span class="trail rep">${tokHtml(pl.trail)}</span>`;
        html += `<div class="ln${allCaps ? ' all' : ''}${inline ? ' has-inl' : ''}" data-li="${l.li}">${lab}${body}${trail}</div>`;
        ci++;
      }
      html += '</section>';
    }
    return { html, capo, shift, chordsUsed: used, hasChords: hasChords(song) };
  }

  // ---------- Bicie (rytm gitary) ----------
  // Zapis: grupy oddzielone spacją = kolejne miary taktu; D – w dół, U – w górę, - – pauza, X – stłumienie.
  function strumHtml(strum, time) {
    if (!strum) return '';
    const groups = strum.trim().split(/\s+/);
    const eighths = /\/8$/.test(time || '');
    let n = 0, cells = '';
    groups.forEach((g, gi) => {
      [...g].forEach((ch, ci) => {
        n++;
        const sym = /d/i.test(ch) ? '↓' : /u/i.test(ch) ? '↑' : /x/i.test(ch) ? '✕' : '·';
        const cls = /d/i.test(ch) ? 'dn' : /u/i.test(ch) ? 'up' : /x/i.test(ch) ? 'mx' : 'ps';
        const cnt = eighths ? String(n) : (ci === 0 ? String(gi + 1) : 'i');
        cells += `<span class="st ${cls}${ci === 0 ? ' beat' : ''}"><b>${sym}</b><i>${cnt}</i></span>`;
      });
      if (gi < groups.length - 1) cells += '<span class="sg"></span>';
    });
    return `<span class="strum" role="img" aria-label="Bicie: ${esc(strum.replace(/D/gi, 'dół ').replace(/U/gi, 'góra ').replace(/X/gi, 'stłumienie ').replace(/-/g, 'pauza '))}">${cells}</span>`;
  }

  // ---------- Diagramy chwytów ----------
  // Struny od 6 (E dolne) do 1. -1 = nie grać.
  const OPEN = {
    '0:': ['x32010'], '0:7': ['x32310'], '0:maj7': ['x32000'], '0:add9': ['x32030'], '0:sus4': ['x33010'], '0:6': ['x32210'],
    '2:': ['xx0232'], '2:m': ['xx0231'], '2:7': ['xx0212'], '2:m7': ['xx0211'], '2:maj7': ['xx0222'], '2:sus4': ['xx0233'], '2:sus2': ['xx0230'], '2:6': ['xx0202'], '2:m6': ['xx0201'], '2:9': ['xx0210'], '2:m9': ['xx0210'],
    '4:': ['022100'], '4:m': ['022000'], '4:7': ['020100'], '4:m7': ['022030', '020000'], '4:maj7': ['021100'], '4:sus4': ['022200'], '4:6': ['022120'], '4:m6': ['022020'], '4:9': ['020102'],
    '5:': ['xx3211'], '5:maj7': ['xx3210'], '5:6': ['xx3231'],
    '7:': ['320003', '320033'], '7:7': ['320001'], '7:maj7': ['320002'], '7:6': ['320000'], '7:sus4': ['330013'],
    '9:': ['x02220'], '9:m': ['x02210'], '9:7': ['x02020'], '9:m7': ['x02010'], '9:maj7': ['x02120'], '9:sus4': ['x02230'], '9:sus2': ['x02200'], '9:6': ['x02222'], '9:m6': ['x02212'], '9:9': ['x02423'], '9:add9': ['x02420'],
    '11:7': ['x21202'], '11:m': ['xx4432'], '11:m7': ['x20202'],
    '10:': ['xx3331'],
  };
  // Kształty przesuwne: E (pryma na 6. strunie) i A (pryma na 5. strunie)
  const E_SHAPE = { '': [0, 2, 2, 1, 0, 0], 'm': [0, 2, 2, 0, 0, 0], '7': [0, 2, 0, 1, 0, 0], 'm7': [0, 2, 0, 0, 0, 0], 'maj7': [0, -1, 1, 1, 0, -1], 'sus4': [0, 2, 2, 2, 0, 0], 'm6': [0, -1, 1, 0, 2, 0], '9': [0, 2, 0, 1, 0, 2] };
  const A_SHAPE = { '': [-1, 0, 2, 2, 2, 0], 'm': [-1, 0, 2, 2, 1, 0], '7': [-1, 0, 2, 0, 2, 0], 'm7': [-1, 0, 2, 0, 1, 0], 'maj7': [-1, 0, 2, 1, 2, 0], 'sus4': [-1, 0, 2, 2, 3, 0], 'sus2': [-1, 0, 2, 2, 0, 0], 'dim': [-1, 0, 1, 2, 1, -1], 'dim7': [-1, 0, 1, 2, 1, 2], '6': [-1, 0, 2, 2, 2, 2], 'm6': [-1, 0, 2, 2, 1, 2], 'aug': [-1, 0, 3, 2, 2, 1] };

  function fretsFromString(s) { return s.split('').map(ch => ch === 'x' ? -1 : parseInt(ch, 10)); }

  function qualKey(c) {
    let q = c.qual;
    if (q === '+9') q = 'add9';
    if (q === 'add2') q = 'add9';
    if (q === 'sus') q = 'sus4';
    if (q === '7+') q = 'maj7';
    return (c.minor ? 'm' : '') + q;
  }

  /** Lista wariantów chwytu: [{frets, barre, base, level: 'łatwy'|'podstawowy'|'barré', name}] */
  function voicings(c) {
    const out = [];
    const seen = new Set();
    const push = (frets, level, barre) => {
      const k = frets.join(',');
      if (seen.has(k)) return;
      seen.add(k);
      const fretted = frets.filter(f => f > 0);
      const max = fretted.length ? Math.max(...fretted) : 0;
      const min = fretted.length ? Math.min(...fretted) : 0;
      const base = max > 4 ? min : 1;
      out.push({ frets, level, barre: barre || null, base });
    };
    let qk = qualKey(c);
    const tryKeys = [qk];
    if (/^(9|11|13)$/.test(c.qual)) tryKeys.push((c.minor ? 'm' : '') + '7');
    const simple = (c.minor ? 'm' : '') + (/dim/.test(c.qual) ? 'dim' : '');
    if (!tryKeys.includes(simple)) tryKeys.push(simple);
    for (const key of tryKeys) {
      const open = OPEN[c.root + ':' + key];
      if (open) open.forEach(s => {
        const fr = fretsFromString(s);
        const hasBarre = s === 'xx3331';
        push(fr, 'łatwy', hasBarre ? { fret: 3, from: 2, to: 4 } : null);
      });
      const eF = ((c.root - 4) % 12 + 12) % 12;
      const aF = ((c.root - 9) % 12 + 12) % 12;
      const eKey = key.replace(/^m(?=maj)/, '');
      if (E_SHAPE[eKey]) {
        const f = eF === 0 ? 12 : eF;
        if (eF === 0 && OPEN[c.root + ':' + key]) { /* otwarty już jest */ } else
          push(E_SHAPE[eKey].map(v => v < 0 ? -1 : v + f), 'barré', { fret: f, from: 0, to: 5 });
      }
      if (A_SHAPE[eKey]) {
        const f = aF === 0 ? 12 : aF;
        if (aF === 0 && OPEN[c.root + ':' + key]) { /* otwarty już jest */ } else
          push(A_SHAPE[eKey].map(v => v < 0 ? -1 : v + f), 'barré', eKey === 'dim' || eKey === 'dim7' || eKey === 'aug' ? null : { fret: f, from: 1, to: 5 });
      }
      if (out.length) break;
    }
    // F-dur i h-moll: pełne barré jako wariant „podstawowy”, mały chwyt jako „łatwy”
    const order = { 'łatwy': 0, 'podstawowy': 1, 'barré': 2 };
    out.sort((a, b) => order[a.level] - order[b.level] || a.base - b.base);
    const low = out.filter(v => v.base <= 9);
    return low.length ? low : out;
  }

  // ---------- Ukulele (strój G C E A) ----------
  const UKE_TUNING = [7, 0, 4, 9];
  const INTERVALS = {
    '': [[0, 4, 7], []], 'm': [[0, 3, 7], []], '7': [[0, 4, 10], [7]], 'm7': [[0, 3, 10], [7]], 'maj7': [[0, 4, 11], [7]], 'mmaj7': [[0, 3, 11], [7]],
    '6': [[0, 4, 9], [7]], 'm6': [[0, 3, 9], [7]], 'sus4': [[0, 5, 7], []], 'sus2': [[0, 2, 7], []], 'add9': [[0, 4, 2], [7]], 'madd9': [[0, 3, 2], [7]],
    '9': [[0, 4, 10, 2], []], 'm9': [[0, 3, 10, 2], []], 'dim': [[0, 3, 6], [9]], 'dim7': [[0, 3, 6, 9], []], 'aug': [[0, 4, 8], []], 'm7b5': [[0, 3, 6, 10], []],
    '7sus4': [[0, 5, 10], [7]], '11': [[0, 4, 10, 5], []], '13': [[0, 4, 10, 9], []],
  };
  const ukeCache = new Map();
  /** Warianty chwytu na ukulele: szukamy układów palców w obrębie 4 progów. */
  function ukeVoicings(c) {
    let key = qualKey(c);
    if (!INTERVALS[key]) key = /dim/.test(c.qual) ? 'dim' : c.minor ? 'm' : '';
    const ck = c.root + ':' + key;
    if (ukeCache.has(ck)) return ukeCache.get(ck);
    const [req, opt] = INTERVALS[key];
    const need = req.map(i => (c.root + i) % 12), may = opt.map(i => (c.root + i) % 12);
    const ok = new Set(need.concat(may));
    const cands = [];
    for (let a = 0; a <= 12; a++) for (let b = 0; b <= 12; b++) for (let d = 0; d <= 12; d++) for (let e = 0; e <= 12; e++) {
      const fr = [a, b, d, e];
      const fretted = fr.filter(f => f > 0);
      const max = fretted.length ? Math.max(...fretted) : 0, min = fretted.length ? Math.min(...fretted) : 0;
      if (max - min > 3) continue;
      const notes = fr.map((f, i) => (UKE_TUNING[i] + f) % 12);
      if (!notes.every(n => ok.has(n))) continue;
      if (!need.every(n => notes.includes(n))) continue;
      // liczba palców (barré liczy się jako jeden)
      const cnt = {}; fretted.forEach(f => cnt[f] = (cnt[f] || 0) + 1);
      let fingers = fretted.length;
      if (min > 0 && cnt[min] >= 2) fingers -= cnt[min] - 1;
      if (fingers > 4) continue;
      let score = max * 2 + fretted.reduce((x, y) => x + y, 0) * 0.5 + fingers * 0.6 + (max - min) * 0.8;
      cands.push({ fr, score, min, max, cnt });
    }
    cands.sort((x, y) => x.score - y.score);
    const out = [];
    for (const v of cands) {
      // nie pokazujemy dwóch wariantów w tej samej pozycji
      if (out.some(o => Math.abs(o.posMin - (v.min || 0)) <= 1 && Math.abs(o.posMax - v.max) <= 1)) continue;
      const base = v.max > 4 ? v.min : 1;
      let barre = null;
      if (v.min > 0 && v.cnt[v.min] >= 2 && v.fr.filter(f => f > 0).length === 4) {
        const idx = v.fr.map((f, i) => f === v.min ? i : -1).filter(i => i >= 0);
        const contiguous = idx.every((x, k) => k === 0 || x === idx[k - 1] + 1);
        if (idx.includes(3) || (contiguous && idx.length >= 3)) barre = { fret: v.min, from: idx[0], to: 3 };
        if (barre && v.fr.slice(idx[0]).some(f => f < v.min)) barre = null;
      }
      out.push({ frets: v.fr, base, barre, level: v.max <= 3 ? 'łatwy' : v.max <= 5 ? 'podstawowy' : 'wyżej', posMin: v.min || 0, posMax: v.max });
      if (out.length >= 3) break;
    }
    ukeCache.set(ck, out);
    return out;
  }

  function diagramSvg(v, opts) {
    opts = opts || {};
    const strings = v.frets.length;
    const sx = strings === 4 ? 16 : 12;
    const W = 84, H = 104, left = strings === 4 ? 18 : 14, top = 22, sy = 16, frets = 5;
    const base = v.base || 1;
    let s = `<svg class="diag" viewBox="0 0 ${W} ${H}" width="${opts.size || W}" height="${(opts.size || W) * H / W}" xmlns="http://www.w3.org/2000/svg">`;
    // gryf
    for (let i = 0; i < strings; i++) s += `<line x1="${left + i * sx}" y1="${top}" x2="${left + i * sx}" y2="${top + frets * sy}" stroke="currentColor" stroke-width="1"/>`;
    for (let j = 0; j <= frets; j++) s += `<line x1="${left}" y1="${top + j * sy}" x2="${left + (strings - 1) * sx}" y2="${top + j * sy}" stroke="currentColor" stroke-width="${j === 0 && base === 1 ? 3 : 1}"/>`;
    if (base > 1) s += `<text x="${left - 4}" y="${top + sy * 0.7}" font-size="10" text-anchor="end" fill="currentColor">${base}</text>`;
    if (v.barre) {
      const y = top + (v.barre.fret - base + 0.5) * sy;
      s += `<rect x="${left + v.barre.from * sx - 5}" y="${y - 5}" width="${(v.barre.to - v.barre.from) * sx + 10}" height="10" rx="5" fill="currentColor"/>`;
    }
    v.frets.forEach((f, i) => {
      const x = left + i * sx;
      if (f < 0) s += `<text x="${x}" y="${top - 6}" font-size="10" text-anchor="middle" fill="currentColor">×</text>`;
      else if (f === 0) s += `<circle cx="${x}" cy="${top - 9}" r="3.5" fill="none" stroke="currentColor"/>`;
      else if (!(v.barre && f === v.barre.fret && i >= v.barre.from && i <= v.barre.to)) {
        const y = top + (f - base + 0.5) * sy;
        s += `<circle cx="${x}" cy="${y}" r="5" fill="currentColor"/>`;
      }
    });
    s += '</svg>';
    return s;
  }

  // ---------- Narzędzia ----------
  function normalize(s) {
    return String(s || '').toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9а-яіїєґ ]+/g, ' ');
  }

  // ---------- Wyszukiwanie ----------
  const searchText = s => normalize(s).replace(/\s+/g, ' ').trim();
  // Indeks pieśni: spacja na początku i końcu pozwala szukać całych słów zwykłym includes().
  function searchIndex(song, lyrics) {
    const pad = s => ' ' + searchText(s) + ' ';
    const sub = [song.subtitle, (song.alt || []).join(' · ')].filter(Boolean).join(' · '); // inne tytuły pieśni szukamy jak podtytuł
    return { title: pad(song.title), sub: pad(sub), first: pad(firstLyrics(song, 3)), all: pad([song.title, sub, firstLyrics(song, 3), lyrics || ''].join(' ')) };
  }
  // Trafność: 0 = nie pasuje; im więcej, tym lepiej. Tytuł przed początkiem tekstu, dokładna fraza przed rozrzuconymi słowami.
  function searchScore(ix, q, words) {
    if (!words.every(w => ix.all.includes(w))) return 0;
    const whole = ' ' + q + ' ', start = ' ' + q; // start: ostatnie słowo może być jeszcze niedopisane
    if (ix.title === whole) return 100;
    if (ix.title.startsWith(whole)) return 95;
    if (ix.title.startsWith(start)) return 90;
    if (ix.title.includes(whole)) return 85;
    if (ix.title.includes(start)) return 80;
    if (words.every(w => ix.title.includes(' ' + w))) return 75;
    if (ix.first.startsWith(start)) return 70;
    if (ix.sub.includes(start)) return 65;
    if (ix.first.includes(start)) return 60;
    if (ix.all.includes(whole)) return 55;
    if (ix.all.includes(start)) return 50;
    if (words.every(w => ix.title.includes(w))) return 45;
    if (words.every(w => ix.all.includes(' ' + w + ' '))) return 30;
    if (words.every(w => ix.all.includes(' ' + w))) return 20;
    return 10;
  }
  // Liczba pomyłek (zła, brakująca, zbędna litera, zamiana sąsiednich). mode: '' całe słowo b, 'prefix' początek b, 'inside' dowolny fragment b.
  function typos(a, b, mode, max) { // powyżej max przerywa i zwraca 99
    const n = b.length;
    let pp = null, p = [], best = Infinity, low = 0;
    for (let j = 0; j <= n; j++) p.push(mode === 'inside' ? 0 : j);
    for (let i = 1; i <= a.length; i++) {
      const c = [i];
      let m = i;
      for (let j = 1; j <= n; j++) {
        let v = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, pp[j - 2] + 1);
        c.push(v); if (v < m) m = v;
      }
      if (m > max && low > max) return 99; // dwa wiersze, bo zamiana liter sięga dwa wstecz
      low = m; pp = p; p = c;
    }
    if (!mode) return p[n];
    for (const v of p) if (v < best) best = v;
    return best;
  }
  // Trafność mimo literówek; zawsze poniżej dokładnej frazy (50). memo: słowo z pieśni -> liczba pomyłek, osobno dla każdego słowa zapytania.
  function fuzzyScore(ix, q, words, memo) {
    const max = q.length < 4 ? 0 : q.length < 8 ? 1 : q.length < 14 ? 2 : 3;
    const title = ix.title.trim(), first = ix.first.trim();
    const near = (text, short) => { // suma pomyłek, gdy każde słowo ma w tekście podobne; inaczej -1
      const tw = text.split(' ');
      let sum = 0;
      for (let k = 0; k < words.length; k++) {
        const w = words[k], lim = w.length < 3 || (w.length === 3 && !short) ? 0 : w.length < 8 ? 1 : 2;
        let d = 99;
        for (const t of tw) {
          if (t.length < w.length - lim) continue;
          let x = memo[k].get(t);
          if (x === undefined) { x = typos(w, t, k === words.length - 1 ? 'prefix' : '', w.length < 8 ? 1 : 2); memo[k].set(t, x); }
          if (x < d) { d = x; if (!d) break; }
        }
        if (d > lim) return -1;
        sum += d;
      }
      return sum;
    };
    let d;
    if (max && Math.abs(title.length - q.length) <= max && (d = typos(q, title, '', max)) <= max) return 49.5 - d / 10;
    if (max && (d = typos(q, title, 'inside', max)) <= max) return 48 - d + (typos(q, title, 'prefix', max) === d ? 0.5 : 0);
    if ((d = near(title, true)) >= 0) return 44 - Math.min(d, 4);
    if (max && (d = typos(q, first, 'inside', max)) <= max) return 39 - d;
    if ((d = near(ix.all.trim(), false)) >= 0) return 9 - Math.min(d, 8);
    return 0;
  }
  // Pasujące pieśni (z polem search = searchIndex) od najtrafniejszych; przy remisie popularne, potem dotychczasowa kolejność.
  function searchSongs(list, query) {
    const q = searchText(query);
    if (!q) return list.slice();
    const words = q.split(' ');
    let hits = list.map(s => ({ s, n: searchScore(s.search, q, words) }));
    // Literówki sprawdzamy tylko wtedy, gdy nigdzie nie ma dokładnej frazy.
    if (q.length > 2 && !hits.some(x => x.n >= 50)) {
      const memo = words.map(() => new Map());
      const fuzzy = hits.map(x => fuzzyScore(x.s.search, q, words, memo));
      const good = fuzzy.some(n => n >= 35); // jest podobny tytuł lub początek: pomijamy luźne trafienia w dalszym tekście
      hits = hits.map((x, i) => ({ s: x.s, n: Math.max(x.n, good && fuzzy[i] < 10 ? 0 : fuzzy[i]) }));
    }
    return hits.filter(x => x.n)
      .sort((a, b) => b.n - a.n || (b.s.popular ? 1 : 0) - (a.s.popular ? 1 : 0)).map(x => x.s);
  }

  function firstLyrics(song, n) {
    const out = [];
    for (const s of song.sections) for (const l of s.lines) { if (!l.comment) { out.push(lineText(l)); if (out.length >= (n || 1)) return out.join(' / '); } }
    return out.join(' / ');
  }

  // ---------- Śpiewniki i odsyłacze biblijne ----------
  const BOOKS = [
    { id: 'koledy', name: 'Kolędy', full: 'Kolędy i pastorałki' },
    { id: 'neo', name: 'Droga', full: 'Śpiewy Drogi Neokatechumenalnej', locked: true },
    { id: 'ognisko', name: 'Ognisko', full: 'Piosenki do ogniska' },
  ];
  /** Śpiewniki, do których należy pieśń: pole {songbook: …}, a bez niego decyduje folder. */
  function booksOf(song, id) {
    const own = (song.songbook || []).filter(b => BOOKS.some(x => x.id === b));
    if (own.length) return own;
    const dir = String(id || '').split('/')[0];
    return [dir === 'neo' ? 'neo' : dir === 'ogn' ? 'ognisko' : 'koledy'];
  }
  /** Czy pieśń ma tekst (pozycja z samym odsyłaczem {link: …} go nie ma). */
  function hasText(song) { return song.sections.some(s => s.lines.some(l => !l.comment && lineText(l).trim())); }
  /** „Ps 42–43; Iz 12, 1nn” → [{ book: 'Ps', from: 42, to: 43 }, { book: 'Iz', from: 12, to: 12 }]: rozdziały, bez wersetów. */
  function parseRefs(text) {
    const out = [];
    const re = /((?:[1-3]\s?)?[A-ZŁŚŻ][a-ząćęłńóśźż]*)\s*(\d+)(?:\s*[-–—]\s*(\d+)(?!\s*,))?/g;
    let m; while ((m = re.exec(String(text || '')))) out.push({ book: m[1].replace(/\s/g, '').toLowerCase(), from: +m[2], to: m[3] && +m[3] >= +m[2] ? +m[3] : +m[2] });
    return out;
  }
  /** Czy pieśń (pole ref) opiera się na podanym miejscu biblijnym, np. „Ps 23” albo „Ps 23, 1-6”. */
  function matchesRef(songRef, wanted) {
    const a = parseRefs(songRef), b = parseRefs(wanted);
    return b.some(w => a.some(x => x.book === w.book && x.from <= w.to && w.from <= x.to));
  }

  function slugify(s) { return normalize(s).trim().replace(/\s+/g, '-').slice(0, 60) || 'piesn'; }


  // ---------- Import z tekstu (akordy nad wierszami / obok) i z rozpoznanego zdjęcia ----------
  const SEP_TOK = /^(\||\|\||\/|-|–|—|\(?\d+\s*x\)?|x\s*\d+|\.\.\.|:|\(|\)|%|\*)$/i;
  const chordTok = t => !!(parseChord(t.replace(/^\(|\)$/g, '').replace(/[,.]$/, ''), 'pl') || parseChord(t.replace(/^\(|\)$/g, '').replace(/[,.]$/, ''), 'int'));
  function isChordLine(l) {
    const toks = l.trim().split(/\s+/).filter(Boolean);
    let c = 0;
    for (const t of toks) { if (SEP_TOK.test(t)) continue; if (!chordTok(t)) return false; c++; }
    return c > 0;
  }
  const LABEL = /^\s*((?:ref(?:ren)?|r|refrain|chorus|coro|estribillo)\s*[.:]?|\d+\s*[.)])\s*$/i;
  function mergeOver(ch, ly) {
    const toks = []; const re = /\S+/g; let m;
    while ((m = re.exec(ch))) if (!SEP_TOK.test(m[0])) toks.push([m.index, m[0].replace(/^\(|\)$/g, '')]);
    const text = ly.replace(/\s+$/, '');
    const lab = (/^\s*(?:\d+\s*[.)]|(?:ref(?:ren)?|r)\s*[.:])\s*/i.exec(text) || [''])[0].length; // „1.” / „Ref.” – akord nie może stać przed nimi
    // miejsca wstawienia: na początku słowa/sylaby, rosnąco i nie bliżej niż 2 znaki od poprzedniego akordu
    const at = [];
    let prev = -Infinity;
    for (const [i0, c] of toks) {
      let i = Math.max(i0, lab);
      while (i < text.length && text[i] === ' ') i++;
      if (i < prev + 2) {
        // za blisko poprzedniego akordu: na początek następnego słowa (albo na koniec wiersza)
        const sp = text.indexOf(' ', prev + 1);
        i = sp < 0 ? text.length : sp + 1;
        while (i < text.length && text[i] === ' ') i++;
      }
      at.push([Math.min(i, text.length), c]); prev = Math.min(i, text.length);
    }
    let out = text, tail = [];
    for (let k = at.length - 1; k >= 0; k--) {
      const [i, c] = at[k];
      if (i >= text.length) { tail.unshift(`[${c}]`); continue; }
      out = out.slice(0, i) + `[${c}]` + out.slice(i);
    }
    // akordy za tekstem oddzielone spacjami, żeby się nie zlewały
    return tail.length ? out + ' ' + tail.join(' ') : out;
  }
  /** Zwykły tekst pieśni (np. skopiowany ze strony) → format śpiewnika. Zwraca null, gdy to już ChordPro. */
  function fromPlainText(text) {
    if (/^\s*\{\s*(title|t)\s*:/im.test(text) || /\[[^\]\s]{1,8}\][^\s]/.test(text)) return null;
    const lines = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/\u00a0/g, ' ').split('\n').map(l => l.replace(/\s+$/, ''));
    const chordWords = [];
    const out = [];
    let title = '', pendingLabel = '', inChorus = false;
    let i = 0;
    while (i < lines.length && !lines[i].trim()) i++;
    if (i < lines.length && !isChordLine(lines[i]) && !LABEL.test(lines[i]) && lines[i].trim().length <= 70 && !/^\s*\d+[.)]\s/.test(lines[i])) {
      const next = lines[i + 1] || '';
      if (!next.trim() || isChordLine(next) || lines[i].trim().split(/\s+/).length <= 8) { title = lines[i].trim(); i++; }
    }
    const endChorus = () => { if (inChorus) { out.push('{end_of_chorus}'); inChorus = false; } };
    const label = l => {
      if (!pendingLabel) return l;
      const lb = pendingLabel; pendingLabel = '';
      if (/^\d/.test(lb)) return lb.replace(/\s*[.)]$/, '.') + ' ' + l.trimStart();
      endChorus(); out.push('{start_of_chorus: Ref.}'); inChorus = true; return l;
    };
    for (; i < lines.length; i++) {
      const l = lines[i];
      if (!l.trim()) { endChorus(); if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
      if (LABEL.test(l)) { pendingLabel = l.trim(); continue; }
      if (isChordLine(l)) {
        l.trim().split(/\s+/).forEach(t => { if (!SEP_TOK.test(t)) chordWords.push(t); });
        const nx = lines[i + 1];
        if (nx !== undefined && nx.trim() && !isChordLine(nx) && !LABEL.test(nx)) {
          // „Ref.” / „1.” na początku wiersza tekstu przesuwa kolumny – akordy liczymy względem całego wiersza
          out.push(label(mergeOver(l, nx))); i++;
        } else out.push(`{comment: ${l.trim()}}`);
        continue;
      }
      // akordy na końcu wiersza, oddzielone co najmniej dwiema spacjami
      const m = /^(.*?\S)\s{2,}((?:\S+\s*)+)$/.exec(l);
      if (m && isChordLine(m[2]) && !isChordLine(m[1])) {
        m[2].trim().split(/\s+/).forEach(t => { if (!SEP_TOK.test(t)) chordWords.push(t); });
        out.push(label(`${m[1].trim()} | ${m[2].trim().split(/\s+/).filter(t => !SEP_TOK.test(t)).join(' ')}`));
        continue;
      }
      // „Ref. tekst” i „1. tekst” zostawiamy – parser je rozumie
      out.push(label(l.trim()));
    }
    endChorus();
    while (out.length && out[out.length - 1] === '') out.pop();
    if (!chordWords.length && !title) return null;
    const intl = chordWords.some(t => /^[A-H](#|b|is|es)?m(?!aj)/.test(t) || /^[A-G]b/.test(t));
    const pl = chordWords.some(t => /^[a-h]/.test(t) || /^H/.test(t));
    const head = [`{title: ${title || 'Nowa pieśń'}}`, `{notation: ${intl && !pl ? 'int' : 'pl'}}`, ''];
    return head.concat(out).join('\n') + '\n';
  }
  /** Słowa z położeniem (OCR) → tekst z zachowanymi kolumnami znaków (dla akordów nad tekstem).
      Strona w kilku łamach (kolumnach) jest dzielona i czytana łam po łamie. */
  function ocrToText(lines) {
    const words = [];
    lines.forEach(l => (l.els || []).forEach(e => { if (e.t && e.x1 > e.x0) words.push(e); }));
    if (!words.length) return '';
    const cws = words.filter(e => [...e.t].length >= 3).map(e => (e.x1 - e.x0) / [...e.t].length).sort((a, b) => a - b);
    const cw = cws.length ? cws[cws.length >> 1] : 10;
    const hs = words.map(e => e.y1 - e.y0).sort((a, b) => a - b), wh = hs[hs.length >> 1] || 20;
    // --- łamy: pionowe pasy bez słów (dopuszczamy kilka słów, np. tytuł nad całą stroną) ---
    const x0 = Math.min(...words.map(e => e.x0)), x1 = Math.max(...words.map(e => e.x1));
    const bin = Math.max(2, cw / 2), nb = Math.ceil((x1 - x0) / bin) + 1;
    const cover = new Array(nb).fill(0);
    words.forEach(e => { for (let b = Math.floor((e.x0 - x0) / bin); b <= Math.floor((e.x1 - x0) / bin); b++) cover[b]++; });
    const allow = Math.max(1, Math.round(words.length * 0.01));
    const cuts = [];
    for (let b = 0; b < nb;) {
      if (cover[b] > allow) { b++; continue; }
      let e = b; while (e < nb && cover[e] <= allow) e++;
      const gx0 = x0 + b * bin, gx1 = x0 + e * bin;
      // łam: szeroka przerwa w środku strony, z tekstem po obu stronach
      if (gx1 - gx0 >= cw * 3.5 && gx0 - x0 > (x1 - x0) * 0.2 && x1 - gx1 > (x1 - x0) * 0.2) {
        const mid = (gx0 + gx1) / 2;
        const left = words.filter(w => w.x1 <= mid).length, right = words.filter(w => w.x0 >= mid).length;
        if (left >= 6 && right >= 6) cuts.push(mid);
      }
      b = e;
    }
    const cols = [];
    const over = words.filter(w => cuts.some(c => w.x0 < c && w.x1 > c)); // np. tytuł nad łamami
    if (over.length) cols.push(over);
    const edges = [-Infinity].concat(cuts, [Infinity]);
    for (let k = 0; k + 1 < edges.length; k++) {
      const ws = words.filter(w => !over.includes(w) && (w.x0 + w.x1) / 2 >= edges[k] && (w.x0 + w.x1) / 2 < edges[k + 1]);
      if (ws.length) cols.push(ws);
    }
    const out = [];
    cols.forEach((ws, ci) => {
      if (ci && out.length && out[out.length - 1] !== '') out.push('');
      // wiersze: słowa na tej samej wysokości
      ws = ws.slice().sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
      const rows = [];
      for (const w of ws) {
        const yc = (w.y0 + w.y1) / 2, r = rows[rows.length - 1];
        if (r && Math.abs(r.yc - yc) < Math.min(r.h, w.y1 - w.y0) * 0.55) { r.els.push(w); r.y0 = Math.min(r.y0, w.y0); r.y1 = Math.max(r.y1, w.y1); }
        else rows.push({ els: [w], yc, h: w.y1 - w.y0, y0: w.y0, y1: w.y1 });
      }
      const minX = Math.min(...ws.map(w => w.x0));
      rows.forEach((r, k) => {
        if (k && r.y0 - rows[k - 1].y1 > wh * 1.1) out.push('');
        r.els.sort((a, b) => a.x0 - b.x0);
        let line = '';
        for (const e of r.els) {
          const col = Math.max(0, Math.round((e.x0 - minX) / cw));
          line += (col > line.length ? ' '.repeat(col - line.length) : (line ? ' ' : '')) + e.t;
        }
        out.push(line);
      });
    });
    return out.join('\n');
  }

  const AI_PROMPT = `Przepisz pieśń z załączonego zdjęcia, zrzutu ekranu lub tekstu do formatu śpiewnika „Śpiewajmy” (odmiana ChordPro). Zwróć WYŁĄCZNIE gotowy tekst w jednym bloku kodu, bez komentarzy.

Zasady formatu:
1. Nagłówek – każda dyrektywa w osobnym wierszu:
{title: Tytuł pieśni}
{subtitle: np. kraj, autor albo okres – opcjonalnie}
{category: Kolęda | Adwent | Pastorałka | Boże Narodzenie | inna}
{language: kod języka, np. pl, la, en, es, it, uk}
{notation: pl}   ← „pl” jeśli chwyty są w zapisie polskim (małe litery = moll, H = h-dur, B = B-dur obniżone), „int” jeśli międzynarodowym (Am, B, Bb)
{key: tonacja, np. G albo e}
{capo: numer progu – tylko jeśli źródło każe użyć kapodastra}
{time: metrum, np. 3/4 – tylko jeśli źródło je podaje}
{bicie: np. D DU DU – tylko jeśli źródło opisuje bicie; D = w dół, U = w górę, - = pauza, spacja oddziela miary taktu; po „|” można dodać krótką uwagę}
2. Zwrotki numeruj na początku pierwszego wiersza („1. ”, „2. ”…), refren zaczynaj od „Ref. ” albo otocz wierszami {start_of_chorus: Ref.} i {end_of_chorus}. Między zwrotkami i refrenem zostaw pusty wiersz.
3. Chwyty:
   • jeśli źródło ma chwyty NAD tekstem – wstaw je w nawiasach kwadratowych dokładnie przed sylabą, nad którą stoją, np. „[G]Wśród nocnej [D]ciszy”;
   • jeśli źródło ma chwyty z PRAWEJ strony wiersza – dopisz je na końcu wiersza po pionowej kresce, oddzielone spacjami, np. „Wśród nocnej ciszy głos się rozchodzi | F C F”;
   • nie zmieniaj tonacji ani nazw chwytów, nie dopisuj chwytów, których nie ma w źródle.
4. Powtórzenia zapisuj w nawiasie na końcu wiersza, np. „(2x)”. Uwagi wykonawcze zapisuj jako {comment: treść}.
5. Zachowaj oryginalną pisownię, interpunkcję i wielkość liter tekstu. Nie tłumacz i nie skracaj – przepisz wszystkie zwrotki.

Przykład:
{title: Przybieżeli do Betlejem}
{category: Kolęda}
{language: pl}
{notation: pl}
{key: C}

1. Przybieżeli do Betlejem pasterze, | C
Grając skocznie Dzieciąteczku na lirze. | C

Ref. Chwała na wysokości, | C
Chwała na wysokości, | d G
A pokój na ziemi. | C G C`;

  global.Kol = {
    parseChord, chordName, flatNames, tokenizeChords, parseSong, renderSong, applyVariant, voicings, ukeVoicings, diagramSvg, strumHtml, bestCapo,
    allChords, hasChords, easyChord, normalize, searchIndex, searchSongs, firstLyrics, lineText, slugify, esc, AI_PROMPT, simplify, fromPlainText, ocrToText, isChordLine,
    PL_NAMES, INT_NAMES, BOOKS, booksOf, hasText, parseRefs, matchesRef,
  };
})(typeof window !== 'undefined' ? window : globalThis);
