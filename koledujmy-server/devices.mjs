// Śpiewajmy – urządzenia: rejestracja przy pierwszym uruchomieniu, zgody na śpiewniki i statystyki za zgodą użytkownika.
// Każde urządzenie to jeden plik w danych dodatku (urzadzenia/<ID>.json). Adresów IP nie zapisujemy.
import { readFile, writeFile, mkdir, rename, readdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomInt, randomBytes, timingSafeEqual, createHash } from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || '/data';
const DIR = join(DATA_DIR, 'urzadzenia');
const RULES = join(DATA_DIR, 'zasady.json');
export const BOOKS = { koledy: 'Kolędy', neo: 'Droga', ognisko: 'Ognisko' };
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bez I, O, 0 i 1, które łatwo pomylić
const MAX_DEVICES = 5000, KEEP_DAYS = 400, MAX_SONGS_A_DAY = 300;
const STATES = ['ok', 'wait', 'off', 'wipe']; // działa · czeka na zgodę · zablokowane · dane do usunięcia

const err = (code, msg, extra) => Object.assign(new Error(msg), { code, extra });
const text = (s, n) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);
const hash = s => createHash('sha256').update(String(s)).digest('hex');
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' }); // RRRR-MM-DD, jak w telefonach w Polsce

let all = null, loading = null, rules = null;
async function load() {
  if (all) return all;
  return loading ||= (async () => {
    await mkdir(DIR, { recursive: true });
    const m = new Map();
    for (const f of await readdir(DIR)) if (/^[A-Z0-9]{8}\.json$/.test(f)) { try { const d = JSON.parse(await readFile(join(DIR, f), 'utf8')); m.set(d.id, d); } catch (e) { console.warn('urządzenie:', f, e.message); } }
    try { rules = JSON.parse(await readFile(RULES, 'utf8')); } catch (e) { rules = {}; }
    // Domyślnie nowe urządzenie dostaje od razu zgodę na kolędy; Droga i Ognisko wyłączone
    const OFF_BY_DEFAULT = new Set(['neo', 'ognisko']);
    rules = { auto: rules.auto !== false, books: Object.fromEntries(Object.keys(BOOKS).map(b => [b, OFF_BY_DEFAULT.has(b) ? !!rules.books?.[b] : rules.books?.[b] !== false])) };
    return all = m;
  })();
}
const queue = new Map(); // zapisy tego samego pliku idą po kolei
function write(file, data) {
  const p = (queue.get(file) || Promise.resolve()).catch(() => {}).then(async () => { await writeFile(file + '.tmp', JSON.stringify(data)); await rename(file + '.tmp', file); });
  queue.set(file, p); return p;
}
const save = d => write(join(DIR, d.id + '.json'), d);

const answer = d => ({ state: d.state, books: d.state === 'ok' ? d.books : {}, consent: d.consent });

export async function register(b) {
  const m = await load();
  if (m.size >= MAX_DEVICES) throw err(503, 'Za dużo urządzeń.');
  let id; do { id = Array.from({ length: 8 }, () => ABC[randomInt(ABC.length)]).join(''); } while (m.has(id));
  const key = randomBytes(24).toString('hex'), now = Date.now();
  const d = { id, key: hash(key), at: now, seen: now, name: '', state: rules.auto ? 'ok' : 'wait', books: { ...rules.books }, consent: null, consentAt: 0, platform: platform(b.platform), version: text(b.version, 30), hw: null, place: null, days: {}, batch: '' };
  m.set(id, d); await save(d);
  return { id, key, ...answer(d) };
}
const platform = p => (['android', 'web'].includes(p) ? p : 'web');

/** Urządzenie z nagłówków żądania albo błąd 401 (nieznane – aplikacja zarejestruje się ponownie). */
export async function auth(req) {
  const d = (await load()).get(String(req.headers['x-device'] || '').toUpperCase());
  const ok = d && timingSafeEqual(Buffer.from(hash(req.headers['x-key'] || '')), Buffer.from(d.key));
  if (!ok) throw err(401, 'Nieznane urządzenie.', { unknown: true });
  return d;
}
/** Zgoda na śpiewnik; bez niej błąd 403. */
export async function allow(req, books) {
  const d = await auth(req);
  if (d.state !== 'ok' || ![].concat(books).some(b => d.books[b])) throw err(403, 'To urządzenie nie ma zgody na ten śpiewnik.');
  return d;
}

const count = (v, max) => Math.max(0, Math.min(max, Math.round(Number(v) || 0)));
function addDay(d, day, x) {
  if (!/^\d{4}-\d\d-\d\d$/.test(day) || !x || typeof x !== 'object') return;
  const age = (Date.parse(today()) - Date.parse(day)) / 86400000;
  if (!(age >= -1 && age <= KEEP_DAYS)) return;
  const t = d.days[day] ||= { open: 0, min: 0, songs: {}, feat: {} };
  t.open = count(t.open + count(x.open, 500), 5000); t.min = count(t.min + count(x.min, 1440), 1440);
  for (const [kind, re, max] of [['songs', /^[a-z]+(\/[a-z0-9][a-z0-9-]{0,80})?$/, MAX_SONGS_A_DAY], ['feat', /^[a-z]{2,20}$/, 30]])
    for (const [k, n] of Object.entries(x[kind] || {}).slice(0, max))
      if (re.test(k) && (k in t[kind] || Object.keys(t[kind]).length < max)) t[kind][k] = count((t[kind][k] || 0) + count(n, 500), 100000);
}
/** Położenie z sieci: kraj, a jeśli Cloudflare je dopisuje, także region i miasto. Bez pytania telefonu o lokalizację. */
function place(h) {
  const dec = s => { try { return Buffer.from(String(s || ''), 'latin1').toString('utf8'); } catch (e) { return ''; } };
  const country = text(h['cf-ipcountry'], 2).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country) || country === 'XX') return null;
  return { country, region: text(dec(h['cf-region']), 60), city: text(dec(h['cf-ipcity']), 60) };
}
export async function sync(req, b) {
  const d = await auth(req);
  d.seen = Date.now(); d.version = text(b.version, 30); d.platform = platform(b.platform);
  const consent = b.consent === true ? true : b.consent === false ? false : null;
  if (consent !== d.consent) { d.consent = consent; d.consentAt = Date.now(); }
  if (consent) {
    const hw = b.hw || {};
    d.hw = { model: text(hw.model, 60), system: text(hw.system, 40), browser: text(hw.browser, 30), kind: ['phone', 'tablet', 'desktop'].includes(hw.kind) ? hw.kind : '' };
    d.place = place(req.headers) || d.place;
    // ponowione wysłanie tej samej paczki nie liczy się drugi raz
    if (b.batch && b.batch !== d.batch) { d.batch = text(b.batch, 40); for (const [day, x] of Object.entries(b.days || {}).slice(0, 60)) addDay(d, day, x); }
    for (const day of Object.keys(d.days)) if ((Date.now() - Date.parse(day)) / 86400000 > KEEP_DAYS) delete d.days[day];
  } // cofnięta zgoda nie usuwa zebranych danych
  await save(d);
  return answer(d);
}

// ---------- Panel administratora ----------
export async function adminList() {
  const m = await load();
  return { rules, books: BOOKS, devices: [...m.values()].sort((a, b) => b.seen - a.seen).map(({ key, days, batch, ...d }) => ({ ...d, opens: Object.values(days).reduce((n, x) => n + x.open, 0) })) };
}
export async function adminAct(b) {
  const m = await load();
  if (b.action === 'rules') {
    rules = { auto: !!b.auto, books: Object.fromEntries(Object.keys(BOOKS).map(k => [k, !!b.books?.[k]])) };
    await write(RULES, rules); return;
  }
  const d = m.get(String(b.id || ''));
  if (!d) throw err(404, 'Nie ma takiego urządzenia.');
  if (b.action === 'book') { if (!BOOKS[b.book]) throw err(400, 'Nieznany śpiewnik.'); d.books[b.book] = !!b.on; }
  else if (b.action === 'state') { if (!STATES.includes(b.state)) throw err(400, 'Nieznany stan.'); d.state = b.state; }
  else if (b.action === 'name') d.name = text(b.name, 60);
  else if (b.action === 'delete') { m.delete(d.id); await (queue.get(join(DIR, d.id + '.json')) || Promise.resolve()).catch(() => {}); await unlink(join(DIR, d.id + '.json')).catch(() => {}); return; }
  else throw err(400, 'Nieznane polecenie.');
  await save(d);
}
export async function adminStats(days) {
  const n = [7, 30, 90, 365].includes(days) ? days : 30;
  const m = [...(await load()).values()], axis = Array.from({ length: n }, (_, i) => new Date(Date.parse(today()) - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
  const inRange = new Set(axis), byDay = Object.fromEntries(axis.map(x => [x, { devices: 0, open: 0, min: 0 }]));
  const songs = {}, feat = {}, tally = { model: {}, system: {}, kind: {}, place: {}, version: {} };
  const add = (o, k, v = 1) => { if (k) o[k] = (o[k] || 0) + v; };
  let active = 0, open = 0, min = 0, plays = 0;
  for (const d of m) {
    add(tally.version, d.version || '?');
    if (!d.consent) continue;
    let used = false;
    for (const [day, x] of Object.entries(d.days)) {
      if (!inRange.has(day)) continue;
      used = true; byDay[day].devices++; byDay[day].open += x.open; byDay[day].min += x.min; open += x.open; min += x.min;
      for (const [k, v] of Object.entries(x.songs)) { add(songs, k, v); plays += v; }
      for (const [k, v] of Object.entries(x.feat)) add(feat, k, v);
    }
    if (used) active++;
    if (d.hw) { add(tally.model, d.hw.model); add(tally.system, [d.hw.system, d.hw.browser].filter(Boolean).join(' · ')); add(tally.kind, d.hw.kind); }
    if (d.place) add(tally.place, [d.place.city, d.place.country].filter(Boolean).join(', '));
  }
  const top = (o, k = 15) => Object.entries(o).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, k);
  return { days: n, total: m.length, consent: m.filter(d => d.consent).length, active, open, min, plays, byDay: axis.map(x => ({ day: x, ...byDay[x] })), songs: top(songs, 25), feat: top(feat, 20), ...Object.fromEntries(Object.entries(tally).map(([k, v]) => [k, top(v)])) };
}
