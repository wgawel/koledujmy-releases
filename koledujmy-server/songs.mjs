// Śpiewajmy – pieśni i nuty dla aplikacji, z prywatnego repozytorium pieśni (gałąź „dist”).
// Pliki są pobierane przez GitHub API tokenem z konfiguracji dodatku i trzymane w pamięci podręcznej na dysku,
// więc aplikacje dostają je stąd, a nie z publicznego GitHuba.
import { readFile, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { options, clientIp } from './proposals.mjs';
import { checkCode, LOCKED } from './codes.mjs';

const DATA_DIR = process.env.DATA_DIR || '/data';
const CACHE = join(DATA_DIR, 'cache');
const REFRESH_MS = 2 * 60 * 1000;
const BOOKS = ['koledy', 'neo', 'ognisko']; // osobny plik dla każdego śpiewnika: dist/<kanał>/<śpiewnik>.json
const state = {}; // „kanał/śpiewnik” → { at, etag, refreshing }

const HEAD = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'x-code, x-device', 'access-control-max-age': '86400', 'x-robots-tag': 'noindex, nofollow' };

async function ghRaw(path, etag) {
  const o = await options();
  if (!o.github_token) throw Object.assign(new Error('Brak tokenu GitHub w konfiguracji dodatku'), { code: 503 });
  const r = await fetch(`https://api.github.com/repos/${o.github_repo}/contents/${path}?ref=dist`, {
    headers: { authorization: 'Bearer ' + o.github_token, accept: 'application/vnd.github.raw', 'user-agent': 'koledujmy-server', ...(etag ? { 'if-none-match': etag } : {}) },
    signal: AbortSignal.timeout(30000),
  });
  if (r.status === 304) return { notModified: true };
  if (!r.ok) throw Object.assign(new Error('GitHub ' + r.status), { code: r.status === 404 ? 404 : 502 });
  return { buf: Buffer.from(await r.arrayBuffer()), etag: r.headers.get('etag') };
}
async function saveFile(file, buf) { await mkdir(dirname(file), { recursive: true }); await writeFile(file + '.tmp', buf); await rename(file + '.tmp', file); }
async function exists(f) { try { await stat(f); return true; } catch (e) { return false; } }

async function refresh(ch) {
  const s = state[ch] || (state[ch] = { at: 0 });
  if (s.refreshing) return s.refreshing;
  s.refreshing = (async () => {
    try {
      const r = await ghRaw(`${ch}.json`, s.etag);
      if (!r.notModified) { await saveFile(join(CACHE, ch + '.json'), r.buf); s.etag = r.etag; }
      s.at = Date.now();
    } finally { s.refreshing = null; }
  })();
  return s.refreshing;
}

async function bookFile(ch, book) {
  const key = `${ch}/${book}`, f = join(CACHE, key + '.json');
  if (!(await exists(f))) await refresh(key);
  else if (Date.now() - ((state[key] || {}).at || 0) > REFRESH_MS) refresh(key).catch(e => console.warn('pieśni:', key, e.message));
  return f;
}
/** Wszystkie pieśni kanału – dla porównań w panelu administratora. */
export async function songsData(ch = 'test') {
  const out = new Map();
  for (const book of BOOKS) for (const s of JSON.parse(await readFile(await bookFile(ch, book), 'utf8')).songs) out.set(s.id, s);
  return { songs: [...out.values()] };
}
// Nuty z folderu zamkniętego śpiewnika są otwarte tylko dla pieśni, które należą też do otwartego (np. adwentowe w kolędach)
let openIds = { at: 0, ids: new Set() };
async function isOpenSong(id) {
  if (Date.now() - openIds.at > REFRESH_MS) {
    const ids = new Set();
    for (const ch of ['test', 'stable']) for (const book of BOOKS.filter(b => !LOCKED[b])) for (const s of JSON.parse(await readFile(await bookFile(ch, book), 'utf8')).songs) ids.add(s.id);
    openIds = { at: Date.now(), ids };
  }
  return openIds.ids.has(id);
}
async function refused(req, res, book) {
  const no = await checkCode(book, req.headers['x-code'], req.headers['x-device'], clientIp(req));
  if (!no) return false;
  res.writeHead(no.status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...HEAD });
  res.end(JSON.stringify(no.body));
  return true;
}

export async function handleSongs(req, res, url) {
  const p = url.pathname;
  if (req.method === 'OPTIONS' && /^\/(songs|notes)\//.test(p)) { res.writeHead(204, HEAD); res.end(); return true; }
  try {
    let m = /^\/songs\/(test|stable)\/([a-z]+)\.json$/.exec(p);
    if (m && BOOKS.includes(m[2])) {
      if (await refused(req, res, m[2])) return true;
      const buf = await readFile(await bookFile(m[1], m[2]));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': LOCKED[m[2]] ? 'private, no-store' : 'no-cache', ...HEAD });
      res.end(buf);
      return true;
    }
    if (p === '/app/songs.js') { // pieśni wbudowane w wersję internetową – z kanału stabilnego, bez zamkniętych śpiewników
      const all = new Map(); let version = 0;
      for (const book of BOOKS.filter(b => !LOCKED[b])) {
        const d = JSON.parse(await readFile(await bookFile('stable', book).catch(() => bookFile('test', book)), 'utf8'));
        version = Math.max(version, d.version | 0);
        for (const { id, cho, notes } of d.songs) { const x = all.get(id); if (x) x.books.push(book); else all.set(id, { id, cho, books: [book], ...(notes ? { notes } : {}) }); }
      }
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', ...HEAD });
      res.end('window.BUILTIN_SONGS_VERSION = ' + version + ';\nwindow.BUILTIN_SONGS = ' + JSON.stringify([...all.values()]) + ';\n');
      return true;
    }
    m = /^\/notes\/([a-z]+\/[a-z0-9][a-z0-9-]*\/\d{1,3}\.webp)$/.exec(p);
    if (m) {
      const [g, name] = m[1].split('/'), locked = !!LOCKED[g] && !(await isOpenSong(g + '/' + name));
      if (locked && await refused(req, res, g)) return true;
      const v = (url.searchParams.get('v') || '0').replace(/[^a-zA-Z0-9]/g, '').slice(0, 40) || '0';
      const f = join(CACHE, 'notes', v, m[1]);
      if (!(await exists(f))) { const r = await ghRaw('notes/' + m[1]); await saveFile(f, r.buf); }
      res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': locked ? 'private, no-store' : 'public, max-age=31536000, immutable', ...HEAD });
      res.end(await readFile(f));
      return true;
    }
    if (p === '/robots.txt') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('User-agent: *\nDisallow: /songs/\nDisallow: /notes/\nDisallow: /app/\nDisallow: /admin\n');
      return true;
    }
  } catch (e) {
    console.warn('pieśni/nuty:', p, e.message);
    res.writeHead(e.code || 502, { 'content-type': 'text/plain; charset=utf-8', ...HEAD });
    res.end('Niedostępne');
    return true;
  }
  return false;
}
