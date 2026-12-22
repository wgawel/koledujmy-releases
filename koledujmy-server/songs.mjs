// Kolędujmy – pieśni i nuty dla aplikacji, z prywatnego repozytorium pieśni (gałąź „dist”).
// Pliki są pobierane przez GitHub API tokenem z konfiguracji dodatku i trzymane w pamięci podręcznej na dysku,
// więc aplikacje dostają je stąd, a nie z publicznego GitHuba.
import { readFile, writeFile, mkdir, rename, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { options } from './proposals.mjs';

const DATA_DIR = process.env.DATA_DIR || '/data';
const CACHE = join(DATA_DIR, 'cache');
const REFRESH_MS = 2 * 60 * 1000;
const state = {}; // kanał → { at, etag, refreshing }

const HEAD = { 'access-control-allow-origin': '*', 'x-robots-tag': 'noindex, nofollow' };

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

/** Plik pieśni (kanał test/stable) – dla porównań w panelu administratora. */
export async function songsData(ch = 'test') {
  const f = join(CACHE, ch + '.json');
  if (!(await exists(f))) await refresh(ch);
  return JSON.parse(await readFile(f, 'utf8'));
}

export async function handleSongs(req, res, url) {
  const p = url.pathname;
  try {
    let m = /^\/songs\/(test|stable)\.json$/.exec(p);
    if (m) {
      const ch = m[1], f = join(CACHE, ch + '.json');
      const have = await exists(f);
      const s = state[ch] || {};
      if (!have) await refresh(ch);
      else if (Date.now() - (s.at || 0) > REFRESH_MS) refresh(ch).catch(e => console.warn('pieśni:', e.message));
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache', ...HEAD });
      res.end(await readFile(f));
      return true;
    }
    if (p === '/app/songs.js') { // pieśni wbudowane w wersję internetową – z kanału stabilnego
      const d = await songsData('stable').catch(() => songsData('test'));
      if (Date.now() - ((state.stable || {}).at || 0) > REFRESH_MS) refresh('stable').catch(() => {});
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache', ...HEAD });
      res.end('window.BUILTIN_SONGS_VERSION = ' + (d.version | 0) + ';\nwindow.BUILTIN_SONGS = ' + JSON.stringify(d.songs.map(({ id, cho, notes }) => (notes ? { id, cho, notes } : { id, cho }))) + ';\n');
      return true;
    }
    m = /^\/notes\/([a-z]+\/[a-z0-9][a-z0-9-]*\/\d{1,3}\.webp)$/.exec(p);
    if (m) {
      const v = (url.searchParams.get('v') || '0').replace(/[^a-zA-Z0-9]/g, '').slice(0, 40) || '0';
      const f = join(CACHE, 'notes', v, m[1]);
      if (!(await exists(f))) { const r = await ghRaw('notes/' + m[1]); await saveFile(f, r.buf); }
      res.writeHead(200, { 'content-type': 'image/webp', 'cache-control': 'public, max-age=31536000, immutable', ...HEAD });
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
