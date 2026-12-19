// Interchangeable transports behind one tiny interface:
//   Host side:   createHost(code)   -> { onReady, onError, onDown, onConnect(fn(connId)), onMessage(fn(connId,msg)), onClose(fn(connId)), send(connId,msg), close() }
//   Client side: createClient(code) -> { onOpen(fn), onMessage(fn(msg)), onClose(fn(reason)), send(msg), close() }
//
// 1. 'ws'   — our own relay (server.js), used when the page is served by it.
// 2. 'peer' — WebRTC data channels via PeerJS's free public broker (static hosting, e.g. GitHub Pages).
// 3. 'mqtt' — fallback relay over public MQTT-over-WebSocket brokers, for networks where
//             WebRTC is blocked (strict VPNs, some corporate / mobile networks). Room traffic is
//             game state only, nothing sensitive.
// On static hosting the host listens on peer AND mqtt; a phone tries peer first and falls back.
const PEER_PREFIX = 'couchclash-v1-';
const MQTT_TOPIC = 'couchclash/v1';
const MQTT_BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
const PEER_CLIENT_TIMEOUT = 7000;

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
  return { on: (k, fn) => { h[k] = fn; }, emit: (k, ...a) => { h[k] && h[k](...a); } };
}
function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src));
    document.head.appendChild(s);
  });
}
const rid = () => Math.random().toString(36).slice(2, 10);

// ---------------- ws relay (own server) ----------------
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

// ---------------- PeerJS (WebRTC) ----------------
async function loadPeer() {
  if (!window.Peer) await loadScript('vendor/peerjs.min.js');
  return window.Peer;
}
// STUN for most networks, plus free public TURN relays (Open Relay by Metered) for strict NATs.
const PEER_OPTS = { debug: 0, config: { iceServers: [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  { urls: 'stun:openrelay.metered.ca:80' },
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443?transport=tcp', username: 'openrelayproject', credential: 'openrelayproject' },
], iceCandidatePoolSize: 2 } };

async function peerHost(code) {
  const Peer = await loadPeer();
  const em = emitter();
  const peer = new Peer(PEER_PREFIX + code, PEER_OPTS);
  const conns = new Map();
  let n = 0;
  peer.on('open', () => em.emit('ready'));
  peer.on('error', (e) => {
    if (e.type === 'unavailable-id') em.emit('error', 'taken');
    else if (e.type === 'peer-unavailable') { /* a client that vanished; ignore */ }
    else em.emit('error', e.message || String(e.type));
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (_) { /* ignore */ } });
  peer.on('connection', (conn) => {
    const id = 'p' + (++n);
    conns.set(id, conn);
    conn.on('open', () => em.emit('connect', id));
    conn.on('data', (d) => em.emit('message', id, d));
    conn.on('close', () => { if (conns.delete(id)) em.emit('close', id); });
    conn.on('error', () => { if (conns.delete(id)) em.emit('close', id); });
  });
  return {
    kind: 'peer',
    onReady: (fn) => em.on('ready', fn), onError: (fn) => em.on('error', fn), onDown: (fn) => em.on('down', fn),
    onConnect: (fn) => em.on('connect', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (id, data) => { const c = conns.get(id); if (c && c.open) { try { c.send(data); } catch (_) { /* ignore */ } } },
    close: () => { try { peer.destroy(); } catch (_) { /* ignore */ } },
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
  setTimeout(() => { if (!opened) fail('timeout'); }, PEER_CLIENT_TIMEOUT);
  return {
    kind: 'peer',
    onOpen: (fn) => em.on('open', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (data) => { if (conn && conn.open) { try { conn.send(data); } catch (_) { /* ignore */ } } },
    close: () => { closed = true; try { peer.destroy(); } catch (_) { /* ignore */ } },
    get opened() { return opened; },
  };
}

// ---------------- MQTT relay (public brokers) ----------------
async function loadMqtt() {
  if (!window.mqtt) await loadScript('vendor/mqtt.min.js');
  return window.mqtt;
}
function mqttConnect(mqtt, brokerIndex = 0) {
  return mqtt.connect(MQTT_BROKERS[brokerIndex % MQTT_BROKERS.length], { connectTimeout: 8000, reconnectPeriod: 2000, keepalive: 30, clean: true, clientId: 'cc_' + rid() + rid() });
}
const PRESENCE_TTL = 60000;

async function mqttHost(code) {
  const mqtt = await loadMqtt();
  const em = emitter();
  const T = `${MQTT_TOPIC}/${code}`;
  const hostId = rid();
  const clients = new Map(); // from -> lastSeen
  let client = mqttConnect(mqtt, 0), ready = false, closed = false, tries = 0;
  const presence = () => { if (client.connected) client.publish(`${T}/p`, JSON.stringify({ t: Date.now(), id: hostId }), { retain: true, qos: 1 }); };
  const hb = setInterval(presence, 20000);
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [from, seen] of clients) if (now - seen > 45000) { clients.delete(from); em.emit('close', from); }
  }, 10000);
  const wire = () => {
    client.on('connect', () => {
      client.subscribe([`${T}/h`, `${T}/p`], { qos: 1 }, () => {
        // ask any host already on this code to announce itself, then claim the code
        client.publish(`${T}/h`, JSON.stringify({ t: 'probe', id: hostId }), { qos: 1 });
        presence();
        if (!ready) setTimeout(() => { if (!ready && !closed) { ready = true; em.emit('ready'); } }, 1500);
      });
    });
    client.on('message', (topic, payload) => {
      let m; try { m = JSON.parse(payload.toString()); } catch (_) { return; }
      if (topic === `${T}/p`) {
        // another host with a fresh presence on the same code -> code is taken
        if (m && m.id && m.id !== hostId && Date.now() - m.t < PRESENCE_TTL && !ready) em.emit('error', 'taken');
        return;
      }
      if (m && m.t === 'probe') { if (m.id !== hostId && ready) presence(); return; }
      if (!m || typeof m.from !== 'string') return;
      const from = m.from.slice(0, 32);
      if (m.t === 'bye') { if (clients.delete(from)) em.emit('close', from); return; }
      if (m.t === 'hello') { presence(); return; } // answer a joiner's knock (brokers may drop retained presence)
      const isNew = !clients.has(from);
      clients.set(from, Date.now());
      if (isNew) em.emit('connect', from);
      if (m.t === 'ping') return;
      if (m.data !== undefined) em.emit('message', from, m.data);
    });
    client.on('error', () => { /* reconnect handles it */ });
    client.on('offline', () => {
      if (closed) return;
      if (!ready && ++tries < 3) { try { client.end(true); } catch (_) { /* ignore */ } client = mqttConnect(mqtt, tries); wire(); }
    });
  };
  wire();
  const close = () => {
    closed = true; clearInterval(hb); clearInterval(sweep);
    try { client.publish(`${T}/p`, '', { retain: true }); } catch (_) { /* ignore */ }
    try { client.end(); } catch (_) { /* ignore */ }
  };
  window.addEventListener('pagehide', close);
  return {
    kind: 'mqtt',
    onReady: (fn) => em.on('ready', fn), onError: (fn) => em.on('error', fn), onDown: (fn) => em.on('down', fn),
    onConnect: (fn) => em.on('connect', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (id, data) => { if (client.connected && clients.has(id)) client.publish(`${T}/c/${id}`, JSON.stringify(data), { qos: 1 }); },
    close,
  };
}
async function mqttClient(code) {
  const mqtt = await loadMqtt();
  const em = emitter();
  const T = `${MQTT_TOPIC}/${code}`;
  const me = rid() + rid();
  let client = mqttConnect(mqtt, 0), opened = false, closed = false, hostSeen = 0, tries = 0;
  const fail = (why) => { if (closed) return; closed = true; clearInterval(ping); clearTimeout(presenceTimer); em.emit('close', why); try { client.end(true); } catch (_) { /* ignore */ } };
  const ping = setInterval(() => {
    if (!client.connected) return;
    client.publish(`${T}/h`, JSON.stringify({ from: me, t: 'ping' }), { qos: 0 });
    if (opened && hostSeen && Date.now() - hostSeen > PRESENCE_TTL + 15000) fail('The host closed the room.');
  }, 10000);
  let presenceTimer = null;
  const wire = () => {
    client.on('connect', () => {
      client.subscribe([`${T}/p`, `${T}/c/${me}`], { qos: 1 }, () => {
        if (opened) return;
        const hello = () => { if (!opened && client.connected) client.publish(`${T}/h`, JSON.stringify({ from: me, t: 'hello' }), { qos: 1 }); };
        hello(); setTimeout(hello, 1500); setTimeout(hello, 3500);
        presenceTimer = setTimeout(() => { if (!opened) fail('No room with that code. Check the letters and that the host screen is open.'); }, 6000);
      });
    });
    client.on('message', (topic, payload) => {
      if (topic === `${T}/p`) {
        let m; try { m = JSON.parse(payload.toString()); } catch (_) { m = null; }
        if (!m || !m.t) { if (opened) fail('The host closed the room.'); return; }
        if (Date.now() - m.t > PRESENCE_TTL) { if (!opened) fail('That room has closed. Ask the host to open a new one.'); return; }
        hostSeen = Date.now();
        if (!opened) { opened = true; clearTimeout(presenceTimer); em.emit('open'); }
        return;
      }
      if (topic === `${T}/c/${me}`) {
        hostSeen = Date.now();
        let d; try { d = JSON.parse(payload.toString()); } catch (_) { return; }
        em.emit('message', d);
      }
    });
    client.on('error', () => { /* reconnect handles it */ });
    client.on('offline', () => {
      if (closed) return;
      if (!opened && ++tries < 3) { try { client.end(true); } catch (_) { /* ignore */ } client = mqttConnect(mqtt, tries); wire(); }
      else if (!opened) fail('Could not reach the network.');
    });
  };
  wire();
  return {
    kind: 'mqtt',
    onOpen: (fn) => em.on('open', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (data) => { if (client.connected) client.publish(`${T}/h`, JSON.stringify({ from: me, data }), { qos: 1 }); },
    close: () => { try { client.publish(`${T}/h`, JSON.stringify({ from: me, t: 'bye' }), { qos: 1 }); } catch (_) { /* ignore */ } fail('closed'); },
  };
}

// ---------------- composition ----------------
// Host on static hosting: listen on both peer and mqtt, same connection interface.
async function multiHost(code) {
  const em = emitter();
  const parts = [];
  const results = await Promise.allSettled([peerHost(code), mqttHost(code)]);
  for (const r of results) if (r.status === 'fulfilled') parts.push(r.value);
  if (!parts.length) throw new Error('Could not load the networking libraries.');
  let readyCount = 0, failed = 0, announced = false;
  const byPrefix = new Map();
  parts.forEach((p, i) => {
    const pre = p.kind[0] + i + ':';
    byPrefix.set(pre, p);
    p.onReady(() => { readyCount++; if (!announced) { announced = true; em.emit('ready'); } });
    p.onError((why) => {
      if (why === 'taken') { em.emit('error', 'taken'); return; }
      failed++;
      if (failed === parts.length && !announced) em.emit('error', why);
    });
    p.onDown((why) => em.emit('down', why));
    p.onConnect((id) => em.emit('connect', pre + id));
    p.onMessage((id, m) => em.emit('message', pre + id, m));
    p.onClose((id) => em.emit('close', pre + id));
  });
  const route = (connId) => {
    for (const [pre, p] of byPrefix) if (connId.startsWith(pre)) return [p, connId.slice(pre.length)];
    return [null, null];
  };
  return {
    kind: parts.map((p) => p.kind).join('+'),
    onReady: (fn) => em.on('ready', fn), onError: (fn) => em.on('error', fn), onDown: (fn) => em.on('down', fn),
    onConnect: (fn) => em.on('connect', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (connId, data) => { const [p, id] = route(connId); if (p) p.send(id, data); },
    close: () => parts.forEach((p) => p.close()),
  };
}
// Client on static hosting: try WebRTC, fall back to the MQTT relay if it does not open quickly.
async function fallbackClient(code) {
  const em = emitter();
  let active = null, settled = false, closed = false;
  const attach = (c) => {
    active = c;
    c.onOpen(() => { settled = true; em.emit('open'); });
    c.onMessage((m) => em.emit('message', m));
  };
  const peer = await peerClient(code).catch(() => null);
  const startMqtt = async (reasonIfFail) => {
    if (closed) return;
    let m;
    try { m = await mqttClient(code); } catch (_) { em.emit('close', reasonIfFail || 'Could not connect.'); return; }
    attach(m);
    m.onClose((why) => { if (!closed) em.emit('close', why === 'timeout' ? 'Could not connect to the room.' : why); });
  };
  if (peer) {
    attach(peer);
    peer.onClose((why) => {
      if (closed) return;
      if (settled) { em.emit('close', why); return; }
      // WebRTC did not come up (or the host is not on the WebRTC broker): try the relay,
      // whose presence check gives the definitive "no room" answer.
      startMqtt(why);
    });
  } else {
    startMqtt();
  }
  return {
    kind: 'auto',
    onOpen: (fn) => em.on('open', fn), onMessage: (fn) => em.on('message', fn), onClose: (fn) => em.on('close', fn),
    send: (data) => { if (active) active.send(data); },
    close: () => { closed = true; if (active) active.close(); },
    get transportKind() { return active ? active.kind : 'none'; },
  };
}

export async function createHost(code, kind) {
  return kind === 'ws' ? wsHost(code) : multiHost(code);
}
export async function createClient(code, kind) {
  return kind === 'ws' ? wsClient(code) : fallbackClient(code);
}
