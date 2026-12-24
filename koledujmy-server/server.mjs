// Śpiewajmy – serwer sesji globalnej: strona dla gości + przekaźnik WebSocket między prowadzącym a gośćmi.
// Ten sam protokół co serwer wbudowany w aplikację (sieć lokalna).
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize, extname } from 'node:path';
import { WebSocketServer } from 'ws';
import { handleProposals } from './proposals.mjs';
import { handleSongs } from './songs.mjs';

const PORT = parseInt(process.env.PORT || '8090', 10);
const WEB_DIR = process.env.WEB_DIR || new URL('./web', import.meta.url).pathname;
const ROOM_TTL_MS = 6 * 3600 * 1000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.webp': 'image/webp' };

// Dawny adres (koledujmy.…) pokazuje tylko informację o nowym; reszta działa pod nowym adresem
const OLD_HOST = /^koledujmy\./i, NEW_URL = process.env.NEW_URL || 'https://spiewajmy.gaw.ovh';
function oldAddress(req, res, url) {
  const p = url.pathname, HEAD = { 'cache-control': 'no-store', 'access-control-allow-origin': '*' };
  if (p === '/app/sw.js') { // zainstalowana dawna strona: usuń jej kopię i pokaż informację
    res.writeHead(200, { 'content-type': MIME['.js'], ...HEAD });
    res.end("self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil((async()=>{for(const k of await caches.keys())await caches.delete(k);await self.registration.unregister();for(const c of await self.clients.matchAll({type:'window'}))c.navigate(c.url);})()));");
    return;
  }
  if (/^\/(api|songs|notes)\//.test(p)) { res.writeHead(410, { 'content-type': MIME['.json'], ...HEAD }); res.end(JSON.stringify({ error: 'Adres się zmienił: ' + NEW_URL })); return; }
  const to = NEW_URL + (/^\/(app\/|admin|android|apk|s\/[A-Za-z0-9]+)?$/.test(p) ? p : '/') + (/^\?r=[A-Za-z0-9]{3,12}$/.test(url.search) ? url.search : '');
  res.writeHead(200, { 'content-type': MIME['.html'], ...HEAD });
  res.end(`<!doctype html><html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Śpiewajmy – nowy adres</title>
<style>:root{color-scheme:light dark}body{margin:0;min-height:100vh;display:grid;place-items:center;font:18px/1.5 system-ui,sans-serif;background:light-dark(#fbf7ef,#0f1420);color:light-dark(#2a211b,#eee8dc)}main{max-width:30em;padding:24px}h1{font:600 30px/1.25 Georgia,serif;margin:0 0 12px}a.b{display:inline-block;margin-top:12px;padding:13px 22px;border-radius:24px;background:#a4202e;color:#fff;text-decoration:none;font-weight:600}p{margin:0 0 10px}</style></head>
<body><main><h1>Kolędujmy to teraz Śpiewajmy</h1><p>Śpiewnik ma nową nazwę i nowy adres: <b>${NEW_URL.replace('https://', '')}</b>.</p><p>Zapisz go w zakładkach. Jeśli masz śpiewnik na ekranie początkowym, usuń starą ikonę i dodaj nową.</p><a class="b" href="${to}">Przejdź do Śpiewajmy</a></main></body></html>`);
}

/** room -> { key, host, guests: Map<gid,{ws,name}>, catalog, state, last } */
const rooms = new Map();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, rooms: rooms.size })); return; }
    if (OLD_HOST.test(req.headers.host || '')) return oldAddress(req, res, url);
    if (await handleProposals(req, res, url)) return;
    if (await handleSongs(req, res, url)) return;
    let p = decodeURIComponent(url.pathname);
    if (p === '/admin') p = '/admin.html'; // panel administratora: propozycje pieśni
    if (p === '/app') { res.writeHead(301, { location: '/app/' }); res.end(); return; }
    if (p === '/android' || p === '/apk') return redirectApk(res);
    if (p === '/' && !url.searchParams.get('r')) p = '/start.html'; // strona startowa: Android / iPhone / przeglądarka
    else if (p === '/' || p.startsWith('/s/')) p = '/index.html';
    else if (p === '/app/') p = '/app/index.html'; // śpiewnik jako aplikacja internetowa (PWA, np. iPhone)
    const file = normalize(join(WEB_DIR, p));
    if (!file.startsWith(normalize(WEB_DIR))) { res.writeHead(403); res.end(); return; }
    const st = await stat(file).catch(() => null);
    if (!st || !st.isFile()) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); res.end('Nie znaleziono'); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'cache-control': ['.html', '.webmanifest'].includes(extname(file)) || file.endsWith('sw.js') ? 'no-cache' : 'public, max-age=300', 'x-content-type-options': 'nosniff' });
    res.end(body);
  } catch (e) { res.writeHead(500); res.end(); }
});

// Najnowsza stabilna wersja APK z repozytorium wydań (adres zapamiętany na 10 minut)
const RELEASES = process.env.RELEASES_REPO || 'wgawel/spiewajmy-releases';
let apk = { url: '', at: 0 };
async function redirectApk(res) {
  const fallback = `https://github.com/${RELEASES}/releases/latest`;
  if (!apk.url || Date.now() - apk.at > 600000) {
    try {
      const r = await fetch(`https://api.github.com/repos/${RELEASES}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'spiewajmy-server' }, signal: AbortSignal.timeout(5000) });
      const j = r.ok ? await r.json() : null;
      const a = j && (j.assets || []).find(x => /\.apk$/i.test(x.name));
      if (a) apk = { url: a.browser_download_url, at: Date.now() };
    } catch (e) { /* zostaje poprzedni adres albo strona wydań */ }
  }
  res.writeHead(302, { location: apk.url || fallback, 'cache-control': 'no-store' });
  res.end();
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname !== '/ws') { socket.destroy(); return; }
  wss.handleUpgrade(req, socket, head, ws => onConnection(ws, url.searchParams));
});

const send = (ws, obj) => { if (ws && ws.readyState === 1) ws.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
const broadcast = (room, data) => { for (const g of room.guests.values()) send(g.ws, data); };
const clean = (s, n) => String(s || '').replace(/[\u0000-\u001f]/g, '').slice(0, n);

function onConnection(ws, q) {
  const role = q.get('role');
  const code = clean(q.get('room'), 12).toUpperCase();
  if (!/^[A-Z0-9]{3,12}$/.test(code)) { send(ws, { t: 'error', fatal: true, msg: 'Nieprawidłowy kod sesji' }); ws.close(); return; }
  if (role === 'host') return onHost(ws, code, clean(q.get('key'), 64));
  return onGuest(ws, code, clean(q.get('gid'), 40) || Math.random().toString(36).slice(2), clean(q.get('name'), 30));
}

function onHost(ws, code, key) {
  let room = rooms.get(code);
  if (room && room.key !== key) { send(ws, { t: 'error', fatal: true, code: 'room-taken', msg: 'Ten kod sesji jest zajęty' }); ws.close(); return; }
  if (!room) { room = { key, host: null, guests: new Map(), catalog: null, state: null, last: Date.now() }; rooms.set(code, room); }
  if (room.host && room.host !== ws) { try { room.host.close(4000, 'zastąpiono'); } catch (e) { /* */ } }
  room.host = ws; room.last = Date.now();
  send(ws, { t: 'count', count: room.guests.size });
  broadcast(room, { t: 'host', online: true });
  ws.on('message', data => {
    room.last = Date.now();
    let m; try { m = JSON.parse(data.toString()); } catch (e) { return; }
    if (m.t === 'catalog') { room.catalog = JSON.stringify(m); broadcast(room, room.catalog); }
    else if (m.t === 'state') { room.state = JSON.stringify(m); broadcast(room, room.state); }
    else if (m.t === 'to') { const g = room.guests.get(m.gid); if (g) send(g.ws, m.msg); }
    else if (m.t === 'end') { broadcast(room, { t: 'end' }); for (const g of room.guests.values()) g.ws.close(); rooms.delete(code); }
  });
  ws.on('close', () => { if (room.host === ws) { room.host = null; room.last = Date.now(); broadcast(room, { t: 'host', online: false }); } });
}

function onGuest(ws, code, gid, name) {
  const room = rooms.get(code);
  if (!room) { send(ws, { t: 'error', fatal: true, msg: `Nie ma sesji o kodzie ${code}` }); ws.close(); return; }
  const old = room.guests.get(gid);
  if (old && old.ws !== ws) { try { old.ws.close(4000, 'zastąpiono'); } catch (e) { /* */ } }
  room.guests.set(gid, { ws, name });
  room.last = Date.now();
  if (room.catalog) send(ws, room.catalog);
  if (room.state) send(ws, room.state);
  send(ws, { t: 'host', online: !!room.host });
  send(room.host, { t: 'join', gid, name, count: room.guests.size });
  let bucket = 0; let since = Date.now();
  ws.on('message', data => {
    if (data.length > 4096) return;
    if (Date.now() - since > 10000) { since = Date.now(); bucket = 0; }
    if (++bucket > 30) return;
    let msg; try { msg = JSON.parse(data.toString()); } catch (e) { return; }
    room.last = Date.now();
    send(room.host, { t: 'guest', gid, name: clean(msg.name || name, 30), msg });
  });
  ws.on('close', () => {
    const cur = room.guests.get(gid);
    if (cur && cur.ws === ws) { room.guests.delete(gid); send(room.host, { t: 'leave', gid, count: room.guests.size }); }
  });
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) if (!room.host && !room.guests.size && now - room.last > ROOM_TTL_MS) rooms.delete(code);
}, 10 * 60 * 1000).unref();

// Utrzymanie połączeń (proxy często zamyka bezczynne WebSockety)
setInterval(() => { for (const ws of wss.clients) { try { ws.ping(); } catch (e) { /* */ } } }, 25000).unref();

server.listen(PORT, () => console.log(`Śpiewajmy: http://0.0.0.0:${PORT}  (strony: ${WEB_DIR})`));
