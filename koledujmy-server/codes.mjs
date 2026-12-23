// Śpiewajmy – kody do zamkniętych śpiewników. Kod nadaje i unieważnia administrator w panelu /admin.
// Plik kody.json leży w danych dodatku; do repozytorium nie trafia.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomInt } from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || '/data';
const FILE = join(DATA_DIR, 'kody.json');
export const LOCKED = { neo: 'Śpiewy Drogi Neokatechumenalnej' }; // śpiewniki podawane tylko z kodem
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // bez I, O, 0 i 1, które łatwo pomylić
const MAX_DEVICES = 1000;

let items = null, saving = Promise.resolve(), dirty = null;
async function load() {
  if (items) return items;
  try { items = JSON.parse(await readFile(FILE, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; items = []; } // uszkodzonego pliku nie nadpisujemy
  return items;
}
function save() {
  clearTimeout(dirty); dirty = null;
  saving = saving.catch(() => {}).then(async () => { await mkdir(DATA_DIR, { recursive: true }); await writeFile(FILE + '.tmp', JSON.stringify(items, null, 1)); await rename(FILE + '.tmp', FILE); });
  return saving;
}
const norm = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 20);
const pretty = c => c.slice(0, 5) + '-' + c.slice(5);

export async function listCodes() {
  return (await load()).map(({ devices, ...x }) => ({ ...x, code: pretty(x.code), devices: devices.length })).sort((a, b) => b.at - a.at);
}
export async function createCode(book, label) {
  if (!LOCKED[book]) throw Object.assign(new Error('Ten śpiewnik nie wymaga kodu.'), { code: 400 });
  const all = await load();
  if (all.length >= 500) throw Object.assign(new Error('Za dużo kodów.'), { code: 400 });
  let code; do { code = Array.from({ length: 10 }, () => ABC[randomInt(ABC.length)]).join(''); } while (all.some(x => x.code === code));
  const it = { code, book, label: String(label || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60), at: Date.now(), revokedAt: 0, lastUsed: 0, devices: [] };
  all.push(it); await save();
  return pretty(code);
}
export async function setRevoked(code, revoked) {
  const it = (await load()).find(x => x.code === norm(code));
  if (!it) throw Object.assign(new Error('Nie ma takiego kodu.'), { code: 404 });
  it.revokedAt = revoked ? Date.now() : 0; await save();
}

// Ograniczenie zgadywania: nieznane kody z jednego adresu i łącznie
const fails = new Map(); let all = { n: 0, since: Date.now() };
function tooMany(ip) {
  const now = Date.now();
  if (now - all.since > 3600 * 1000) { all = { n: 0, since: now }; fails.clear(); }
  return all.n > 2000 || (fails.get(ip) || []).filter(t => now - t < 600 * 1000).length >= 10;
}
/** null = wolno; inaczej { status, body } odmowy. */
export async function checkCode(book, code, device, ip) {
  if (!LOCKED[book]) return null;
  const c = norm(code);
  if (!c) return { status: 403, body: { error: 'Ten śpiewnik wymaga kodu.' } };
  const it = (await load()).find(x => x.code === c && x.book === book);
  if (it && it.revokedAt) return { status: 403, body: { error: 'Ten kod został unieważniony.', revoked: true } };
  if (!it) {
    if (tooMany(ip)) return { status: 429, body: { error: 'Za dużo prób. Odczekaj 10 minut.' } };
    all.n++; fails.set(ip, [...(fails.get(ip) || []).slice(-20), Date.now()]);
    return { status: 403, body: { error: 'Nie ma takiego kodu. Sprawdź, czy jest dobrze przepisany.' } };
  }
  const d = String(device || '').replace(/[^a-z0-9]/gi, '').slice(0, 24);
  const known = !d || it.devices.includes(d) || it.devices.length >= MAX_DEVICES;
  if (!known) it.devices.push(d);
  if (!known || Date.now() - it.lastUsed > 3600 * 1000) { it.lastUsed = Date.now(); if (!dirty) dirty = setTimeout(() => save().catch(e => console.warn('kody:', e.message)), 2000); dirty.unref?.(); }
  return null;
}
