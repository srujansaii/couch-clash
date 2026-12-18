// Two interchangeable transports with one tiny interface:
//   Host side:   createHost(code)   -> { onConnect(fn(connId)), onMessage(fn(connId,msg)), onClose(fn(connId)), send(connId,msg), close() }
//   Client side: createClient(code) -> { onOpen(fn), onMessage(fn(msg)), onClose(fn(reason)), send(msg), close() }
// 1. 'ws'   — our own relay (server.js), used when the page is served by it.
// 2. 'peer' — WebRTC via PeerJS's free public broker, used on static hosting (GitHub Pages).
const PEER_PREFIX = 'couchclash-v1-';

export async function detectTransport() {
  if (location.protocol === 'file:') return 'peer';
  try {
    const r = await fetch('api/health', { cache: 'no-store' });
    if (r.ok) { const j = await r.json(); if (j && j.ws) return 'ws'; }
  } catch (_) { /* static hosting */ }
  return 'peer';
}

function wsUrl() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  const base = location.pathname.replace(/[^/]*$/, '');
  return `${proto}//${location.host}${base}ws`;
}

function emitter() {
  const h = {};
  return {
    on: (k, fn) => { h[k] = fn; },
    emit: (k, ...a) => { h[k] && h[k](...a); },
  };
}

// ---------------- ws relay ----------------
function wsHost(code) {
  const em = emitter();
  const ws = new WebSocket(wsUrl());
  ws.onopen = () => ws.send(JSON.stringify({ t: 'host', code }));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'hosted') em.emit('ready');
    else if (m.t === 'error') em.emit('error', m.reason);
    else if (m.t === 'open') em.emit('connect', m.id);
    else if (m.t === 'msg') em.emit('message', m.id, m.data);
    else if (m.t === 'close') em.emit('close', m.id);
  };
  ws.onclose = () => em.emit('down', 'Lost connection to the relay server. Refresh to host again.');
  return {
    kind: 'ws',
    onReady: (fn) => em.on('ready', fn), onError: (fn) => em.on('error', fn), onDown: (fn) => em.on('down', fn),
    onConnect: (fn) => em.on('connect', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (id, data) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'to', id, data })); },
    close: () => ws.close(),
  };
}
function wsClient(code) {
  const em = emitter();
  const ws = new WebSocket(wsUrl());
  ws.onopen = () => ws.send(JSON.stringify({ t: 'join', code }));
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.t === 'joined') em.emit('open');
    else if (m.t === 'error') em.emit('close', m.reason);
    else if (m.t === 'msg') em.emit('message', m.data);
    else if (m.t === 'hostgone') em.emit('close', 'The host closed the room.');
  };
  ws.onclose = () => em.emit('close', 'Connection lost.');
  return {
    kind: 'ws',
    onOpen: (fn) => em.on('open', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (data) => { if (ws.readyState === 1) ws.send(JSON.stringify({ t: 'msg', data })); },
    close: () => ws.close(),
  };
}

// ---------------- PeerJS ----------------
let peerLib = null;
async function loadPeer() {
  if (peerLib) return peerLib;
  if (!window.Peer) {
    await new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'vendor/peerjs.min.js';
      s.onload = res; s.onerror = () => rej(new Error('Could not load the networking library.'));
      document.head.appendChild(s);
    });
  }
  peerLib = window.Peer;
  return peerLib;
}
const PEER_OPTS = { debug: 0, config: { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] } };

async function peerHost(code) {
  const Peer = await loadPeer();
  const em = emitter();
  const peer = new Peer(PEER_PREFIX + code, PEER_OPTS);
  const conns = new Map();
  let n = 0;
  peer.on('open', () => em.emit('ready'));
  peer.on('error', (e) => {
    if (e.type === 'unavailable-id') em.emit('error', 'taken');
    else if (e.type === 'peer-unavailable') { /* ignore */ }
    else em.emit('error', e.message || String(e.type));
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) { /* ignore */ } });
  peer.on('connection', (conn) => {
    const id = 'c' + (++n);
    conns.set(id, conn);
    conn.on('open', () => em.emit('connect', id));
    conn.on('data', (d) => em.emit('message', id, d));
    conn.on('close', () => { conns.delete(id); em.emit('close', id); });
    conn.on('error', () => { conns.delete(id); em.emit('close', id); });
  });
  return {
    kind: 'peer',
    onReady: (fn) => em.on('ready', fn), onError: (fn) => em.on('error', fn), onDown: (fn) => em.on('down', fn),
    onConnect: (fn) => em.on('connect', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (id, data) => { const c = conns.get(id); if (c && c.open) { try { c.send(data); } catch (_) { /* ignore */ } } },
    close: () => peer.destroy(),
    peer,
  };
}
async function peerClient(code) {
  const Peer = await loadPeer();
  const em = emitter();
  const peer = new Peer(undefined, PEER_OPTS);
  let conn = null, opened = false, closed = false;
  const fail = (why) => { if (closed) return; closed = true; em.emit('close', why); try { peer.destroy(); } catch (_) { /* ignore */ } };
  peer.on('open', () => {
    conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: 'json' });
    conn.on('open', () => { opened = true; em.emit('open'); });
    conn.on('data', (d) => em.emit('message', d));
    conn.on('close', () => fail('The host closed the room.'));
    conn.on('error', (e) => fail(e.message || 'Connection error'));
  });
  peer.on('error', (e) => {
    if (e.type === 'peer-unavailable') fail('No room with that code. Check the letters and try again.');
    else fail(e.message || String(e.type));
  });
  peer.on('disconnected', () => { if (!opened) fail('Could not reach the network.'); });
  setTimeout(() => { if (!opened) fail('Could not connect to the room. Check the code, and that the host screen is still open.'); }, 15000);
  return {
    kind: 'peer',
    onOpen: (fn) => em.on('open', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (data) => { if (conn && conn.open) { try { conn.send(data); } catch (_) { /* ignore */ } } },
    close: () => { closed = true; try { peer.destroy(); } catch (_) { /* ignore */ } },
    peer,
  };
}

export async function createHost(code, kind) {
  return kind === 'ws' ? wsHost(code) : peerHost(code);
}
export async function createClient(code, kind) {
  return kind === 'ws' ? wsClient(code) : peerClient(code);
}
