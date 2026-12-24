// Śpiewajmy – propozycje pieśni od użytkowników: przyjmowanie, panel administratora,
// zatwierdzanie (zapis do repozytorium przez GitHub API) i powiadomienie w Home Assistant.
import { readFile, writeFile, mkdir, readdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { register, sync, adminList, adminAct, adminStats } from './devices.mjs';
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || '/data';
const DIR = join(DATA_DIR, 'propozycje');
const OPTIONS_FILE = process.env.OPTIONS_FILE || join(DATA_DIR, 'options.json');
const MAX_CHO = 60 * 1024;
const MAX_PENDING = 500;

// Adres panelu w powiadomieniu pochodzi z konfiguracji, a nie z nagłówków żądania:
// propozycję może wysłać każdy, więc nagłówek Host/X-Forwarded-Host mógłby podstawić cudzy adres.
const DEFAULT_URL = 'https://spiewajmy.gaw.ovh', OLD_URL = 'https://koledujmy.gaw.ovh'; // stary adres z konfiguracji dodatku zamieniamy na nowy
function publicUrl(v) {
  try { const t = String(v || '').trim().replace(/\/+$/, ''), u = new URL(!t || t === OLD_URL ? DEFAULT_URL : t); if (/^https?:$/.test(u.protocol)) return u.origin + u.pathname.replace(/\/+$/, ''); } catch (e) { /* zły adres w konfiguracji */ }
  return DEFAULT_URL;
}

export async function options() {
  let o = {};
  try { o = JSON.parse(await readFile(OPTIONS_FILE, 'utf8')); } catch (e) { /* brak pliku poza HA */ }
  return {
    admin_password: o.admin_password || process.env.ADMIN_PASSWORD || '',
    github_token: o.github_token || process.env.KOL_GITHUB_TOKEN || '',
    // dawne nazwy repozytoriów z konfiguracji dodatku są zamieniane na nową
    github_repo: (o.github_repo && !/^wgawel\/koledujmy(-songs)?$/.test(o.github_repo) ? o.github_repo : '') || process.env.KOL_GITHUB_REPO || 'wgawel/spiewajmy-songs',
    github_branch: o.github_branch || process.env.KOL_GITHUB_BRANCH || 'main',
    notify_service: o.notify_service || process.env.NOTIFY_SERVICE || '',
    public_url: publicUrl(o.public_url || process.env.PUBLIC_URL),
  };
}

const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type, x-admin, x-device, x-key', 'access-control-max-age': '86400' };
function json(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS }); res.end(JSON.stringify(obj)); }
async function body(req, limit = MAX_CHO + 8192) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(new Error('za duże'), { code: 413 }); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { throw Object.assign(new Error('zły JSON'), { code: 400 }); }
}
const clean = (s, n) => String(s || '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, n);
const titleOf = cho => (/\{\s*(?:title|t)\s*:\s*([^}]*)\}/i.exec(cho) || [])[1]?.trim() || cho.split('\n').find(l => l.trim())?.trim().slice(0, 80) || 'Bez tytułu';
const slugify = s => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'piesn';

// Ograniczenie liczby propozycji z jednego adresu
const hits = new Map();
function limited(ip, max, windowMs) {
  const now = Date.now();
  const a = (hits.get(ip) || []).filter(t => now - t < windowMs);
  a.push(now); hits.set(ip, a);
  return a.length > max;
}
const failed = new Map(); // nieudane logowania administratora

async function list() {
  await mkdir(DIR, { recursive: true });
  const files = (await readdir(DIR)).filter(f => f.endsWith('.json'));
  const items = [];
  for (const f of files) { try { items.push(JSON.parse(await readFile(join(DIR, f), 'utf8'))); } catch (e) { /* uszkodzony plik */ } }
  return items.sort((a, b) => b.at - a.at);
}
async function load(id) {
  if (!/^[a-z0-9]{8,32}$/.test(id || '')) return null;
  try { return JSON.parse(await readFile(join(DIR, id + '.json'), 'utf8')); } catch (e) { return null; }
}
async function save(p) { await mkdir(DIR, { recursive: true }); const tmp = join(DIR, p.id + '.json.tmp'); await writeFile(tmp, JSON.stringify(p, null, 1)); await rename(tmp, join(DIR, p.id + '.json')); }

async function haCall(path, payload) {
  const tok = process.env.SUPERVISOR_TOKEN;
  if (!tok) return;
  try {
    await fetch('http://supervisor/core/api/services/' + path, { method: 'POST', headers: { authorization: 'Bearer ' + tok, 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000) });
  } catch (e) { console.warn('powiadomienie HA:', e.message); }
}
async function notify(p, adminUrl) {
  const o = await options();
  const title = 'Śpiewajmy: ' + (p.kind === 'edit' ? 'poprawka pieśni' : 'nowa pieśń');
  const message = `„${p.title}”${p.author ? ' – od ' + p.author : ''}${p.note ? '\n' + p.note : ''}\n${adminUrl}`;
  await haCall('persistent_notification/create', { title, message, notification_id: 'spiewajmy_' + p.id });
  const svc = (o.notify_service || '').replace(/^notify\./, '').trim();
  if (/^[a-z0-9_]+$/.test(svc)) await haCall('notify/' + svc, { title, message: message.replace(/\n[^\n]*$/, ''), data: { url: adminUrl, clickAction: adminUrl } });
}

// ---------- GitHub ----------
async function gh(o, method, path, payload) {
  const r = await fetch('https://api.github.com' + path, {
    method, headers: { authorization: 'Bearer ' + o.github_token, accept: 'application/vnd.github+json', 'user-agent': 'spiewajmy-server', 'x-github-api-version': '2022-11-28', ...(payload ? { 'content-type': 'application/json' } : {}) },
    body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}
async function ghFile(o, path) {
  const r = await gh(o, 'GET', `/repos/${o.github_repo}/contents/${encodeURI(path)}?ref=${encodeURIComponent(o.github_branch)}`);
  if (!r.ok) return null;
  return { sha: r.j.sha, text: Buffer.from(r.j.content || '', 'base64').toString('utf8') };
}

// Obecna wersja pieśni (z pamięci podręcznej serwera) – do porównania zmian
async function publishedSong(id) {
  try { const { songsData } = await import('./songs.mjs'); return (await songsData('test')).songs.find(x => x.id === id)?.cho ?? null; }
  catch (e) { return null; }
}

// Adres klienta: za reverse proxy ostatni wpis X-Forwarded-For dopisuje nasze proxy (wcześniejsze można podrobić)
export function clientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(x => x.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : (req.socket.remoteAddress || '');
}
let globalFails = { n: 0, since: Date.now() }; // łączny limit nieudanych logowań (chroni przed zgadywaniem z wielu adresów)

function checkAdmin(req, o) {
  const ip = clientIp(req);
  if (Date.now() - globalFails.since > 3600 * 1000) globalFails = { n: 0, since: Date.now() };
  if (globalFails.n >= 50) return 'blocked';
  const f = failed.get(ip) || { n: 0, until: 0 };
  if (Date.now() < f.until) return 'blocked';
  const given = Buffer.from(String(req.headers['x-admin'] || ''));
  const want = Buffer.from(o.admin_password);
  const hash = b => createHash('sha256').update(b).digest();
  const ok = o.admin_password.length >= 8 && timingSafeEqual(hash(given), hash(want));
  if (!ok) { globalFails.n++; f.n++; if (f.n >= 5) { f.until = Date.now() + 10 * 60 * 1000; f.n = 0; } failed.set(ip, f); return 'bad'; }
  failed.delete(ip);
  return 'ok';
}

/** Zwraca true, jeśli żądanie zostało obsłużone. */
export async function handleProposals(req, res, url) {
  const p = url.pathname;
  if (!p.startsWith('/api/')) return false;
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return true; }
  try {
    const ip = clientIp(req);
    if (p === '/api/propose' && req.method === 'POST') {
      if (limited(ip, 15, 3600 * 1000)) return json(res, 429, { error: 'Za dużo propozycji – spróbuj za godzinę.' }), true;
      const b = await body(req);
      const cho = clean(b.cho, MAX_CHO).replace(/\r\n?/g, '\n');
      if (cho.trim().length < 20) return json(res, 400, { error: 'Za krótki tekst pieśni.' }), true;
      const pending = (await list()).filter(x => x.status === 'nowa').length;
      if (pending >= MAX_PENDING) return json(res, 503, { error: 'Skrzynka propozycji jest pełna.' }), true;
      const baseId = /^[a-z]+\/[a-z0-9][a-z0-9-]*$/.test(b.baseId || '') && !String(b.baseId).startsWith('u/') ? b.baseId : '';
      const item = {
        id: randomBytes(8).toString('hex'), at: Date.now(), status: 'nowa',
        kind: baseId ? 'edit' : 'new', baseId, title: clean(titleOf(cho), 120), cho,
        author: clean(b.author, 60).trim(), note: clean(b.note, 1000).trim(), app: clean(b.app, 40),
      };
      await save(item);
      notify(item, `${(await options()).public_url}/admin#${item.id}`);
      return json(res, 200, { ok: true, id: item.id }), true;
    }
    if (p === '/api/device/register' && req.method === 'POST') {
      if (limited('rej ' + ip, 30, 3600 * 1000)) return json(res, 429, { error: 'Za dużo prób. Spróbuj za godzinę.' }), true;
      return json(res, 200, await register(await body(req, 4096))), true;
    }
    if (p === '/api/device/sync' && req.method === 'POST') return json(res, 200, await sync(req, await body(req, 256 * 1024))), true;
    if (p.startsWith('/api/admin/')) {
      const o = await options();
      if (!o.admin_password) return json(res, 503, { error: 'Ustaw hasło administratora (admin_password, co najmniej 8 znaków) w konfiguracji dodatku.' }), true;
      const a = checkAdmin(req, o);
      if (a !== 'ok') return json(res, a === 'blocked' ? 429 : 401, { error: a === 'blocked' ? 'Za dużo prób – odczekaj 10 minut.' : 'Złe hasło.' }), true;
      if (p === '/api/admin/list') {
        const items = (await list()).map(({ cho, ...x }) => x);
        return json(res, 200, { items, github: !!o.github_token, repo: o.github_repo }), true;
      }
      if (p === '/api/admin/devices') {
        if (req.method === 'POST') await adminAct(await body(req, 8192));
        return json(res, 200, await adminList()), true;
      }
      if (p === '/api/admin/stats') {
        const st = await adminStats(parseInt(url.searchParams.get('days'), 10)), names = new Map();
        try { const { songsData } = await import('./songs.mjs'); for (const x of (await songsData('test')).songs) names.set(x.id, titleOf(x.cho)); } catch (e) { /* bez tytułów */ }
        st.songs = st.songs.map(([id, n]) => [names.get(id) || (id === 'u' ? 'Własne pieśni użytkowników' : id), n]);
        return json(res, 200, st), true;
      }
      if (p === '/api/admin/item') {
        const it = await load(url.searchParams.get('id'));
        if (!it) return json(res, 404, { error: 'Nie ma takiej propozycji.' }), true;
        let current = null;
        if (it.baseId && o.github_token) current = (await ghFile(o, `songs/${it.baseId}.cho`))?.text ?? null;
        if (it.baseId && current === null) current = await publishedSong(it.baseId);
        return json(res, 200, { item: it, current }), true;
      }
      if ((p === '/api/admin/accept' || p === '/api/admin/reject' || p === '/api/admin/reopen') && req.method === 'POST') {
        const b = await body(req);
        const it = await load(b.id);
        if (!it) return json(res, 404, { error: 'Nie ma takiej propozycji.' }), true;
        if (p === '/api/admin/reject') { it.status = 'odrzucona'; it.decidedAt = Date.now(); await save(it); return json(res, 200, { ok: true }), true; }
        if (p === '/api/admin/reopen') { it.status = 'nowa'; delete it.decidedAt; await save(it); return json(res, 200, { ok: true }), true; }
        if (!o.github_token) return json(res, 503, { error: 'Brak tokenu GitHub (github_token) w konfiguracji dodatku.' }), true;
        const cho = clean(b.cho || it.cho, MAX_CHO).replace(/\r\n?/g, '\n').replace(/\n*$/, '\n');
        let path = String(b.path || '').trim();
        if (!/^songs\/[a-z]+\/[a-z0-9][a-z0-9-]*\.cho$/.test(path)) path = it.baseId ? `songs/${it.baseId}.cho` : `songs/nad/${slugify(titleOf(cho))}.cho`;
        const existing = await ghFile(o, path);
        if (existing && !it.baseId && !b.overwrite) return json(res, 409, { error: `Plik ${path} już istnieje – zmień ścieżkę.`, path }), true;
        const msg = `${it.kind === 'edit' ? 'Poprawka' : 'Nowa pieśń'}: ${titleOf(cho)}${it.author ? ' (od: ' + it.author + ')' : ''}`;
        const r = await gh(o, 'PUT', `/repos/${o.github_repo}/contents/${encodeURI(path)}`, { message: msg, content: Buffer.from(cho, 'utf8').toString('base64'), branch: o.github_branch, ...(existing ? { sha: existing.sha } : {}) });
        if (!r.ok) return json(res, 502, { error: `GitHub: ${r.status} ${r.j.message || ''}` }), true;
        it.status = 'przyjęta'; it.decidedAt = Date.now(); it.path = path; it.commit = r.j.commit?.sha || ''; it.acceptedCho = cho;
        await save(it);
        return json(res, 200, { ok: true, path, commit: it.commit }), true;
      }
      return json(res, 404, { error: 'Nieznane polecenie.' }), true;
    }
    return json(res, 404, { error: 'Nie znaleziono.' }), true;
  } catch (e) {
    json(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.code ? e.message : 'Błąd serwera.', ...(e.extra || {}) });
    if (!e.code) console.error(e);
    return true;
  }
}
