// Optional self-hosted server: serves the static site and relays messages
// between a room's host device and its players over WebSockets. The app works
// without it (GitHub Pages + WebRTC); this is for people who want their own
// server, a LAN party with no internet, or a relay when WebRTC is blocked.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg' };

const rooms = new Map(); // code -> { host: ws, clients: Map<id, ws>, n }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/health') {
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, ws: true, rooms: rooms.size }));
  }
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p === '') p = '/index.html';
  const file = path.normalize(path.join(__dirname, p));
  if (!file.startsWith(__dirname)) { res.writeHead(403); return res.end(); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      // SPA: unknown paths (e.g. /watch/ABCDE shared links) load the app.
      if (!path.extname(p)) return sendFile(path.join(__dirname, 'index.html'), res);
      res.writeHead(404); return res.end('Not found');
    }
    sendFile(file, res);
  });
});
function sendFile(file, res) {
  const ext = path.extname(file);
  res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=300' });
  fs.createReadStream(file).pipe(res);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
const send = (ws, m) => { if (ws.readyState === 1) ws.send(JSON.stringify(m)); };

wss.on('connection', (ws) => {
  let role = null, code = null, id = null;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (raw) => {
    let m; try { m = JSON.parse(raw); } catch (_) { return; }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'host' && !role) {
      const c = String(m.code || '').toUpperCase();
      if (!/^[A-Z]{4,6}$/.test(c)) return send(ws, { t: 'error', reason: 'Bad room code' });
      if (rooms.has(c) && rooms.get(c).host.readyState === 1) return send(ws, { t: 'error', reason: 'taken' });
      role = 'host'; code = c;
      rooms.set(c, { host: ws, clients: new Map(), n: 0 });
      return send(ws, { t: 'hosted', code: c });
    }
    if (m.t === 'join' && !role) {
      const c = String(m.code || '').toUpperCase();
      const room = rooms.get(c);
      if (!room || room.host.readyState !== 1) return send(ws, { t: 'error', reason: 'No room with that code. Check the letters and try again.' });
      role = 'client'; code = c; id = 'c' + (++room.n);
      room.clients.set(id, ws);
      send(ws, { t: 'joined' });
      return send(room.host, { t: 'open', id });
    }
    const room = rooms.get(code);
    if (!room) return;
    if (role === 'host' && m.t === 'to') {
      const c = room.clients.get(m.id);
      if (c) send(c, { t: 'msg', data: m.data });
    } else if (role === 'client' && m.t === 'msg') {
      send(room.host, { t: 'msg', id, data: m.data });
    }
  });
  ws.on('close', () => {
    const room = rooms.get(code);
    if (!room) return;
    if (role === 'host' && room.host === ws) {
      for (const c of room.clients.values()) { send(c, { t: 'hostgone' }); c.close(); }
      rooms.delete(code);
    } else if (role === 'client') {
      room.clients.delete(id);
      send(room.host, { t: 'close', id });
    }
  });
});
// Keepalive: drop dead sockets so rooms free up.
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; try { ws.ping(); } catch (_) { /* ignore */ }
  }
}, 30000).unref();

server.listen(PORT, () => console.log(`Couch Clash on http://localhost:${PORT}`));
export { server, wss };
