// Smoke test for the optional relay server: host a room, join it, exchange messages, close.
import { WebSocket } from 'ws';

process.env.PORT = String(20000 + Math.floor(Math.random() * 20000));
const { server } = await import('../server.js');
await new Promise((r) => (server.listening ? r() : server.once('listening', r)));
const port = server.address().port;
const url = `ws://127.0.0.1:${port}/ws`;

const open = (ws) => new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
const next = (ws) => new Promise((res) => ws.once('message', (d) => res(JSON.parse(d))));
const assert = (c, m) => { if (!c) { console.error('✗', m); process.exit(1); } };

const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json();
assert(health.ws === true, 'health reports ws');
const html = await (await fetch(`http://127.0.0.1:${port}/watch/ABCDE`)).text();
assert(html.includes('<title>Couch Clash'), 'SPA fallback serves index.html');

const host = new WebSocket(url); await open(host);
host.send(JSON.stringify({ t: 'host', code: 'QWERT' }));
let m = await next(host); assert(m.t === 'hosted' && m.code === 'QWERT', 'hosted');

const dup = new WebSocket(url); await open(dup);
dup.send(JSON.stringify({ t: 'host', code: 'QWERT' }));
m = await next(dup); assert(m.t === 'error' && m.reason === 'taken', 'duplicate code refused'); dup.close();

const bad = new WebSocket(url); await open(bad);
bad.send(JSON.stringify({ t: 'join', code: 'ZZZZZ' }));
m = await next(bad); assert(m.t === 'error', 'unknown room refused'); bad.close();

const client = new WebSocket(url); await open(client);
client.send(JSON.stringify({ t: 'join', code: 'QWERT' }));
const [j, o] = await Promise.all([next(client), next(host)]);
assert(j.t === 'joined', 'client joined');
assert(o.t === 'open' && o.id, 'host told about client');

client.send(JSON.stringify({ t: 'msg', data: { t: 'hello', name: 'Sam' } }));
m = await next(host); assert(m.t === 'msg' && m.id === o.id && m.data.name === 'Sam', 'client->host relayed');
host.send(JSON.stringify({ t: 'to', id: o.id, data: { t: 'welcome', pid: 'p1' } }));
m = await next(client); assert(m.t === 'msg' && m.data.pid === 'p1', 'host->client relayed');

client.close();
m = await next(host); assert(m.t === 'close' && m.id === o.id, 'host told about close');

const c2 = new WebSocket(url); await open(c2);
c2.send(JSON.stringify({ t: 'join', code: 'QWERT' }));
await Promise.all([next(c2), next(host)]);
host.close();
m = await next(c2); assert(m.t === 'hostgone', 'clients told when host leaves');

console.log('✓ relay server ok');
server.close();
process.exit(0);
