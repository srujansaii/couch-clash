// Couch Clash client: routing, join screen, host runtime, phone shell, TV board.
import { Room, PLAYER_COLORS } from '../core/room.js';
import { GAMES } from '../core/games.js';
import { makeRng } from '../core/rng.js';
import { roomCode } from '../core/util.js';
import { render, setTimeOffset } from './render.js';
import { detectTransport, createHost, createClient } from './transport.js';

const app = document.getElementById('app');
const BASE_URL = location.origin + location.pathname.replace(/index\.html$/, '');
const SHORT_URL = BASE_URL.replace(/^https?:\/\//, '').replace(/\/$/, '');
const store = {
  get: (k, d) => { try { const v = localStorage.getItem('cc.' + k); return v == null ? d : JSON.parse(v); } catch (_) { return d; } },
  set: (k, v) => { try { localStorage.setItem('cc.' + k, JSON.stringify(v)); } catch (_) { /* private mode */ } },
  del: (k) => { try { localStorage.removeItem('cc.' + k); } catch (_) { /* ignore */ } },
};
let TRANSPORT = 'peer';
let current = null; // { kind, stop() }

// ------------------------------------------------------------------ utils
function h(tag, attrs = {}, ...children) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'html') e.innerHTML = v;
    else if (k in e && k !== 'list' && k !== 'form') { try { e[k] = v; } catch (_) { e.setAttribute(k, v); } }
    else e.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c != null && c !== false) e.append(c.nodeType ? c : document.createTextNode(String(c)));
  return e;
}
function toast(msg, ms = 2500) {
  document.querySelectorAll('.toast').forEach((t) => t.remove());
  const t = h('div', { class: 'toast' }, msg);
  document.body.appendChild(t);
  setTimeout(() => t.remove(), ms);
}
function brand(small) {
  return h('div', { class: 'brand' }, h('span', { class: 'logo' }, '🛋️'), small ? null : 'Couch Clash');
}
function footer() {
  return h('footer', { class: 'links' },
    h('a', { href: '#/how' }, 'How to play'), '·', h('a', { href: '#/board' }, 'Put it on a TV'), '·',
    h('a', { href: 'https://github.com/srujansaii/couch-clash', target: '_blank', rel: 'noopener' }, 'Open source'));
}
function joinLink(code) { return `${BASE_URL}#/join/${code}`; }
function watchLink(code) { return `${BASE_URL}#/watch/${code}`; }
async function keepAwake() {
  try { if (navigator.wakeLock) { const l = await navigator.wakeLock.request('screen'); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') navigator.wakeLock.request('screen').catch(() => {}); }); return l; } } catch (_) { /* not allowed */ }
  return null;
}
function qrInto(el, text) {
  el.replaceChildren();
  try {
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    const img = h('img', { alt: 'QR code to join', src: qr.createDataURL(6, 0) });
    el.appendChild(img);
  } catch (e) { el.textContent = text; }
}
const CATS = [['all', 'All'], ['party', 'Party'], ['card', 'Cards'], ['board', 'Board'], ['dice', 'Dice']];
const GAME_BY_ID = Object.fromEntries(GAMES.map((g) => [g.id, g]));

// -------------------------------------------------------------- routing
function route() {
  if (current) { try { current.stop(); } catch (_) { /* ignore */ } current = null; }
  const raw = location.hash.replace(/^#\/?/, '');
  const [hashPath, hashQuery] = raw.split('?');
  const [path, arg] = hashPath.split('/');
  const q = new URLSearchParams(hashQuery || location.search);
  if (path === 'board') return showBoard({ code: (q.get('code') || '').toUpperCase() });
  if (path === 'host') return showHostPhone();
  if (path === 'watch' && arg) return showWatch(arg.toUpperCase());
  if (path === 'join' && arg) return showJoin({ code: arg.toUpperCase(), name: q.get('name') || '', auto: q.get('auto') === '1' });
  if (path === 'how') return showHow();
  if (path === 'play') {
    const s = store.get('session');
    if (s && s.code) return joinRoom(s);
    location.hash = '#/';
    return;
  }
  return showJoin({ code: (q.get('code') || '').toUpperCase() });
}
window.addEventListener('hashchange', route);

// ------------------------------------------------------------ join page
function showJoin({ code = '', error = '', name = '', auto = false } = {}) {
  const prefs = store.get('prefs', {});
  if (name) prefs.name = name;
  let color = prefs.color || PLAYER_COLORS[Math.floor(Math.random() * PLAYER_COLORS.length)].hex;
  const codeIn = h('input', { class: 'code', placeholder: 'ABCDE', maxLength: 6, value: code, autocapitalize: 'characters', autocomplete: 'off', spellcheck: false, inputmode: 'text' });
  const nameIn = h('input', { placeholder: 'Your name', maxLength: 16, value: prefs.name || '', autocomplete: 'nickname' });
  const sw = h('div', { class: 'swatches' });
  const paintSw = () => sw.replaceChildren(...PLAYER_COLORS.map((c) => h('button', { class: 'swatch' + (c.hex === color ? ' on' : ''), style: `background:${c.hex}`, title: c.name, type: 'button', onclick: () => { color = c.hex; paintSw(); } })));
  paintSw();
  const errBox = h('div', { class: 'err' + (error ? '' : ' hidden') }, error);
  const join = h('button', { class: 'btn primary block', onclick: () => {
    const c = codeIn.value.trim().toUpperCase().replace(/[^A-Z]/g, '');
    const n = nameIn.value.trim();
    if (c.length < 4) { errBox.textContent = 'Enter the 5-letter room code from the TV or your host.'; errBox.classList.remove('hidden'); codeIn.focus(); return; }
    if (!n) { errBox.textContent = 'Enter your name.'; errBox.classList.remove('hidden'); nameIn.focus(); return; }
    store.set('prefs', { name: n, color });
    const old = store.get('session');
    // reuse the seat only when the same person rejoins the same room; a new name is a new player
    const token = old && old.code === c && String(old.name || '').trim().toLowerCase() === n.toLowerCase() ? old.token : 't' + Math.random().toString(36).slice(2, 12);
    joinRoom({ code: c, name: n, color, token });
  } }, 'Join the room');
  const form = h('form', { class: 'card stack', onsubmit: (e) => { e.preventDefault(); join.click(); } },
    h('label', { class: 'field' }, 'Room code', codeIn),
    h('label', { class: 'field' }, 'Name', nameIn),
    h('div', {}, h('span', { class: 'field', style: 'display:block' }, 'Pick your colour'), sw),
    errBox, join);
  app.replaceChildren(h('div', { class: 'screen' },
    h('div', { class: 'row between' }, brand(), h('a', { class: 'btn sm ghost', href: '#/host' }, 'Host a room ›')),
    h('div', { class: 'hero' }, h('h1', {}, 'Game night, ', h('span', {}, 'on your phones.')), h('p', {}, `${GAMES.length} party, card, board and dice games. The TV is the board, every phone is a controller. Free, no app, no accounts.`)),
    form,
    h('div', { class: 'or' }, 'or'),
    h('div', { class: 'row wrap', style: 'justify-content:center' }, h('a', { class: 'btn', href: '#/host' }, '📱 Host from this phone'), h('a', { class: 'btn', href: '#/board' }, '📺 Open the TV board')),
    h('div', { class: 'features', style: 'margin-top:18px' },
      h('div', { class: 'f' }, h('b', {}, '🎮'), `${GAMES.length} games`, h('div', { class: 'muted small' }, 'trivia, drawing, bluffing, cards, boards')),
      h('div', { class: 'f' }, h('b', {}, '👥'), '1–16 players', h('div', { class: 'muted small' }, 'bots fill empty seats')),
      h('div', { class: 'f' }, h('b', {}, '🌍'), 'Play from anywhere', h('div', { class: 'muted small' }, 'share the link, each home can show the board')),
    ),
    footer()));
  if (code) nameIn.focus(); else codeIn.focus();
  if (auto && code && prefs.name) setTimeout(() => join.click(), 50);
}

function showHow() {
  app.replaceChildren(h('div', { class: 'screen' },
    h('div', { class: 'row between' }, brand(), h('a', { class: 'btn sm ghost', href: '#/' }, '‹ Back')),
    h('div', { class: 'card stack' },
      h('h2', {}, 'How to play'),
      h('p', {}, h('b', {}, '1. One device hosts.'), ' Open ', h('b', {}, SHORT_URL + '/#/board'), ' on the TV\'s browser (or a laptop plugged into the TV), or tap "Host from this phone". You get a 5-letter room code and a QR code.'),
      h('p', {}, h('b', {}, '2. Everyone joins on their phone.'), ` Go to ${SHORT_URL}, type the code and a name, pick a colour. No app, no sign-up. The first person in becomes the leader.`),
      h('p', {}, h('b', {}, '3. Vote, then the leader taps Start.'), ' Everyone can vote for a game. The leader can start any game, add bots to fill seats, or end a game from the ☰ menu.'),
      h('p', {}, h('b', {}, '4. Play on your phone.'), ' Your cards, answers and moves stay on your own screen. The TV shows the shared board.'),
      h('p', {}, h('b', {}, 'Far apart?'), ' Share the join link. Each home can open the TV view at ', h('b', {}, SHORT_URL + '/#/watch/CODE'), ' to watch the same board.'),
      h('p', {}, h('b', {}, 'Phone dropped out?'), ' Open the same link again: you get your seat back.'),
      h('p', { class: 'muted small' }, 'Rooms live on the host device. If the host closes the page, the room ends. On the TV, keep the board tab open and awake.'),
    ),
    h('div', { class: 'card stack', style: 'margin-top:14px' },
      h('h2', {}, `The games (${GAMES.length})`),
      ...CATS.slice(1).map(([cat, label]) => h('div', {}, h('h3', { style: 'margin:8px 0 4px' }, label),
        ...GAMES.filter((g) => g.category === cat).map((g) => h('p', { style: 'margin:4px 0' }, `${g.emoji} `, h('b', {}, g.name), ` · ${g.players[0]}–${g.players[1]} players · `, h('span', { class: 'muted' }, g.blurb))))),
    ),
    footer()));
}

// --------------------------------------------------------- host runtime
// Runs the Room on this device and talks to every connected device.
class HostRuntime {
  constructor(code) {
    this.code = code;
    this.room = new Room({ code, games: GAMES, rng: makeRng(), onChange: () => this.schedule() });
    this.conns = new Map(); // connId -> { pid, spectator, lastView, lastMeta }
    this.local = null;       // local seat (phone host) { pid, onView }
    this.boardListeners = new Set();
    this.scheduled = false;
    this.net = null;
    this.status = 'starting';
    this.onStatus = () => {};
    this.timer = setInterval(() => this.room.tick(), 120);
  }
  async start() {
    for (let attempt = 0; attempt < 6; attempt++) {
      const net = await createHost(this.code, TRANSPORT);
      const ok = await new Promise((res) => {
        net.onReady(() => res(true));
        net.onError((why) => res(why === 'taken' ? 'taken' : why));
        setTimeout(() => res('timeout'), 12000);
      });
      if (ok === true) { this.net = net; break; }
      try { net.close(); } catch (_) { /* ignore */ }
      if (ok === 'taken' || ok === 'timeout') { this.code = roomCode(makeRng()); this.room.code = this.code; continue; }
      this.status = 'error'; this.error = String(ok); this.onStatus(this); return false;
    }
    if (!this.net) { this.status = 'error'; this.error = 'Could not reach the network. Check your connection and refresh.'; this.onStatus(this); return false; }
    const net = this.net;
    net.onConnect((id) => { this.conns.set(id, { pid: null, spectator: false, lastView: null, lastMeta: null }); });
    net.onClose((id) => {
      const c = this.conns.get(id);
      if (!c) return;
      this.conns.delete(id);
      if (c.spectator) { this.room.spectatorCount = Math.max(0, this.room.spectatorCount - 1); this.schedule(); }
      if (c.pid && ![...this.conns.values()].some((x) => x.pid === c.pid)) this.room.setConnected(c.pid, false);
    });
    net.onMessage((id, m) => this.onMessage(id, m));
    net.onDown((why) => { this.status = 'error'; this.error = why; this.onStatus(this); });
    this.status = 'ready';
    this.onStatus(this);
    return true;
  }
  onMessage(id, m) {
    const c = this.conns.get(id);
    if (!c || !m || typeof m !== 'object') return;
    if (m.t === 'hello') {
      const res = this.room.addPlayer({ token: String(m.token || ''), name: String(m.name || ''), color: m.color });
      if (res.error) { this.net.send(id, { t: 'error', reason: res.error }); return; }
      // a second device with the same token replaces the first
      for (const [oid, oc] of this.conns) if (oid !== id && oc.pid === res.id) { oc.pid = null; this.net.send(oid, { t: 'error', reason: 'You joined from another device.' }); }
      c.pid = res.id; c.lastView = null; c.lastMeta = null;
      this.net.send(id, { t: 'welcome', pid: res.id, token: res.token, code: this.code, now: Date.now() });
      this.schedule();
      return;
    }
    if (m.t === 'spectate') { c.spectator = true; c.lastView = null; this.room.spectatorCount++; this.schedule(); return; }
    if (m.t === 'leave') { if (c.pid) { this.room.removePlayer(c.pid); c.pid = null; } return; }
    if (m.t === 'ping') { this.net.send(id, { t: 'pong', now: Date.now() }); return; }
    if (c.pid) this.room.dispatch(c.pid, m);
  }
  addLocalSeat(name, color, onView) {
    const p = this.room.addPlayer({ token: 'local', name, color });
    this.local = { pid: p.id, onView, lastView: null, lastMeta: null };
    this.schedule();
    return p.id;
  }
  dispatchLocal(msg) { if (this.local) this.room.dispatch(this.local.pid, msg); }
  onBoard(fn) { this.boardListeners.add(fn); this.schedule(); return () => this.boardListeners.delete(fn); }
  schedule() {
    if (this.scheduled) return;
    this.scheduled = true;
    setTimeout(() => { this.scheduled = false; this.flush(); }, 0);
  }
  flush() {
    const room = this.room;
    const now = Date.now();
    let boardPayload = null;
    const getBoard = () => {
      if (!boardPayload) {
        let view;
        try { view = room.boardView(); } catch (e) { console.error(e); view = { t: 'col', items: [{ t: 'title', text: 'Something went wrong', sub: e.message }] }; }
        boardPayload = { view, meta: room.boardMeta(), json: JSON.stringify(view) };
      }
      return boardPayload;
    };
    const metaStr = (m) => JSON.stringify(m);
    for (const [id, c] of this.conns) {
      if (c.spectator) {
        const b = getBoard();
        const ms = metaStr(b.meta);
        if (c.lastView !== b.json || c.lastMeta !== ms) { c.lastView = b.json; c.lastMeta = ms; this.net.send(id, { t: 'board', view: b.view, meta: b.meta, now }); }
      } else if (c.pid) {
        let view;
        try { view = room.phoneView(c.pid); } catch (e) { console.error(e); view = { t: 'col', items: [{ t: 'title', text: 'Something went wrong', sub: e.message }] }; }
        const vs = JSON.stringify(view);
        const meta = this.metaFor(c.pid);
        const ms = metaStr(meta);
        if (c.lastView !== vs || c.lastMeta !== ms) { c.lastView = vs; c.lastMeta = ms; this.net.send(id, { t: 'view', view, meta, now }); }
      }
    }
    if (this.local) {
      let view;
      try { view = room.phoneView(this.local.pid); } catch (e) { console.error(e); view = { t: 'col', items: [{ t: 'title', text: 'Something went wrong', sub: e.message }] }; }
      const vs = JSON.stringify(view);
      const meta = this.metaFor(this.local.pid);
      const ms = metaStr(meta);
      if (this.local.lastView !== vs || this.local.lastMeta !== ms) { this.local.lastView = vs; this.local.lastMeta = ms; this.local.onView(view, meta); }
    }
    if (this.boardListeners.size) { const b = getBoard(); for (const fn of this.boardListeners) fn(b.view, b.meta); }
    if (room.lastError) room.lastError = null;
  }
  metaFor(pid) {
    const m = this.room.phoneMeta(pid);
    m.tally = this.room.voteTally();
    m.myVote = this.room.votes[pid] || null;
    if (m.leader) m.startable = Object.fromEntries(GAMES.map((g) => [g.id, this.room.canStart(g.id)]));
    return m;
  }
  stop() { clearInterval(this.timer); try { this.net && this.net.close(); } catch (_) { /* ignore */ } }
}

// ---------------------------------------------------------- phone shell
// Renders the player experience given (view, meta) updates and a send().
class PhoneShell {
  constructor({ send, leave }) {
    this.send = send; this.leave = leave;
    this.meta = null; this.view = null; this.filter = store.get('filter', 'all'); this.sheet = null;
    this.root = h('div', { class: 'phone' });
    this.top = h('div', { class: 'phone-top' });
    this.body = h('div', { class: 'phone-body' });
    this.viewHost = h('div', {});
    this.catalogue = h('div', { class: 'catalogue' });
    this.connBar = h('div', { class: 'conn-bar hidden' });
    this.root.append(this.connBar, this.top, this.body);
    app.replaceChildren(this.root);
    this.lastGameId = null;
  }
  setConnection(text) { this.connBar.textContent = text || ''; this.connBar.classList.toggle('hidden', !text); }
  update(view, meta) {
    this.view = view; this.meta = meta;
    this.renderTop();
    const inGameView = meta.phase !== 'lobby';
    if (meta.phase === 'game' && this.lastGameId !== meta.gameId) { window.scrollTo(0, 0); this.lastGameId = meta.gameId; }
    if (meta.phase !== 'game') this.lastGameId = null;
    render(this.viewHost, view, (a) => this.act(a));
    if (!inGameView) {
      this.renderCatalogue();
      if (this.body.firstChild !== this.viewHost) this.body.replaceChildren(this.viewHost, this.catalogue);
      else if (!this.catalogue.isConnected) this.body.append(this.catalogue);
    } else {
      const strip = meta.phase === 'game' ? h('div', { class: 'game-title-strip' }, `${GAME_BY_ID[meta.gameId]?.emoji || ''} ${meta.gameName}`) : null;
      this.body.replaceChildren(...[strip, this.viewHost].filter(Boolean));
    }
    if (meta.error) toast(meta.error);
    // Re-render an open sheet only when something it shows has changed, so a tap is never lost to a rebuild.
    if (this.sheet) {
      const key = JSON.stringify([meta.phase, meta.gameId, meta.leader, meta.code, meta.players.map((p) => [p.id, p.name, p.connected, p.leader, p.bot])]);
      if (key !== this.sheetKey) this.renderSheet();
    }
  }
  act(a) {
    if (a && a.__room) { const { __room, ...rest } = a; this.send({ t: __room, ...rest }); }
    else this.send({ t: 'act', a });
  }
  renderTop() {
    const m = this.meta;
    this.top.replaceChildren(
      h('div', { class: 'me' }, h('span', { class: 'dot', style: `background:${m.color}` }), h('span', {}, m.name), m.leader ? h('span', { class: 'muted small' }, '· leader') : null),
      h('span', { class: 'code' }, m.code),
      h('button', { class: 'menu-btn', 'aria-label': 'Menu', onclick: () => this.openSheet('menu') }, '☰'));
  }
  renderCatalogue() {
    const m = this.meta;
    const filters = h('div', { class: 'cat-filters' }, ...CATS.map(([id, label]) => h('button', { class: id === this.filter ? 'on' : '', onclick: () => { this.filter = id; store.set('filter', id); this.renderCatalogue(); } }, label)));
    const list = h('div', { class: 'game-list' });
    const games = GAMES.filter((g) => this.filter === 'all' || g.category === this.filter);
    for (const g of games) {
      const votes = m.tally[g.id] || 0;
      const mine = m.myVote === g.id;
      const st = m.startable ? m.startable[g.id] : null;
      list.appendChild(h('button', { class: 'game-card' + (mine ? ' on' : ''), onclick: () => this.send({ t: 'vote', gameId: g.id }) },
        h('div', { class: 'em' }, g.emoji),
        h('div', {}, h('div', { class: 'nm' }, g.name), h('div', { class: 'bl' }, g.blurb),
          h('div', { class: 'mt' }, `${g.players[0] === g.players[1] ? g.players[0] : g.players[0] + '–' + g.players[1]} players · ~${g.minutes} min${g.bots ? ' · bots ok' : ''}${st && !st.ok ? ' · ' + st.why : ''}`)),
        h('div', { style: 'display:flex;flex-direction:column;align-items:flex-end;gap:6px' },
          h('span', { class: 'vt' + (votes ? '' : ' none') }, votes ? `${votes} vote${votes > 1 ? 's' : ''}` : 'vote'),
          h('span', { class: 'btn sm ghost', role: 'button', onclick: (e) => { e.stopPropagation(); this.openSheet('howto', g.id); } }, '?'))));
    }
    const children = [h('div', { class: 'lobby-players' }, ...m.players.map((p) => h('span', { class: 'v-chip' + (p.connected ? '' : ' v-dim'), style: `--c:${p.color}` }, h('span', { class: 'v-chip-dot' }), h('span', { class: 'v-chip-name' }, p.name), p.leader ? h('span', { class: 'v-chip-status' }, 'leader') : p.bot ? h('span', { class: 'v-chip-status' }, 'bot') : null))),
      m.players.length < 2 ? h('p', { class: 'muted small center' }, `Friends join at ${SHORT_URL} with code ${m.code}. ${m.leader ? 'You can also add bots from the ☰ menu.' : ''}`) : null,
      filters, list];
    if (m.leader) {
      const pick = m.myVote || topOf(m.tally);
      const g = pick ? GAME_BY_ID[pick] : null;
      const st = g && m.startable ? m.startable[g.id] : null;
      children.push(h('div', { class: 'start-bar' },
        h('button', { class: 'btn primary block', disabled: !g || !(st && st.ok), onclick: () => g && this.send({ t: 'start', gameId: g.id }) }, g ? `Start ${g.emoji} ${g.name}` : 'Tap a game to pick it'),
        st && st.note ? h('p', { class: 'muted small center', style: 'margin:6px 0 0' }, st.note) : null,
        st && !st.ok ? h('p', { class: 'muted small center', style: 'margin:6px 0 0' }, st.why) : null));
    }
    this.catalogue.replaceChildren(...children.filter(Boolean));
  }
  openSheet(kind, arg) { this.sheet = { kind, arg }; this.renderSheet(); }
  closeSheet() { this.sheet = null; document.querySelectorAll('.sheet-bg').forEach((e) => e.remove()); }
  renderSheet() {
    document.querySelectorAll('.sheet-bg').forEach((e) => e.remove());
    if (!this.sheet) return;
    const m = this.meta;
    const { kind, arg } = this.sheet;
    let content;
    if (kind === 'howto') {
      const g = GAME_BY_ID[arg || m.gameId];
      content = g ? [h('h3', {}, `${g.emoji} ${g.name}`), h('p', { class: 'muted' }, g.blurb), h('ol', {}, ...g.howTo.map((l) => h('li', {}, l))),
        h('p', { class: 'muted small' }, `${g.players[0]}–${g.players[1]} players · about ${g.minutes} minutes${g.bots ? ' · bots can fill seats' : ''}`),
        h('div', { class: 'actions' }, m.phase === 'lobby' ? h('button', { class: 'btn', onclick: () => { this.send({ t: 'vote', gameId: g.id }); this.closeSheet(); } }, 'Vote for this') : null,
          m.phase === 'lobby' && m.leader && m.startable && m.startable[g.id]?.ok ? h('button', { class: 'btn primary', onclick: () => { this.send({ t: 'start', gameId: g.id }); this.closeSheet(); } }, 'Start it now') : null,
          h('button', { class: 'btn ghost', onclick: () => this.closeSheet() }, 'Close'))] : [h('p', {}, 'No game selected.')];
    } else if (kind === 'players') {
      content = [h('h3', {}, 'Players'), ...m.players.map((p) => h('div', { class: 'pl' }, h('span', { class: 'dot', style: `background:${p.color}` }), h('span', { class: 'nm' }, p.name, p.leader ? ' (leader)' : '', p.bot ? ' (bot)' : '', p.connected ? '' : ' · offline'),
        m.leader && p.id !== m.pid ? h('button', { class: 'btn sm ghost', onclick: () => { this.send({ t: 'kick', pid: p.id }); } }, 'Remove') : null)),
        h('div', { class: 'actions' }, m.leader && m.phase === 'lobby' ? h('button', { class: 'btn', onclick: () => this.send({ t: 'addBot' }) }, '+ Add a bot') : null, h('button', { class: 'btn ghost', onclick: () => this.closeSheet() }, 'Close'))];
    } else if (kind === 'tv') {
      content = [h('h3', {}, 'Show the board on a TV'),
        h('p', {}, 'On the TV\'s web browser (or a laptop plugged into the TV), open:'),
        h('p', { class: 'notice', style: 'word-break:break-all;font-family:monospace' }, watchLink(m.code)),
        h('p', { class: 'muted small' }, 'Or open ', h('b', {}, SHORT_URL + '/#/board'), ' on the TV first next time: then the TV hosts the room and shows a QR code to join.'),
        h('div', { class: 'actions' }, navigator.share ? h('button', { class: 'btn', onclick: () => navigator.share({ title: 'Couch Clash board', url: watchLink(m.code) }).catch(() => {}) }, 'Share TV link') : null,
          h('button', { class: 'btn', onclick: () => { navigator.clipboard?.writeText(watchLink(m.code)); toast('Copied'); } }, 'Copy TV link'),
          h('button', { class: 'btn ghost', onclick: () => this.closeSheet() }, 'Close'))];
    } else {
      content = [h('h3', {}, `Room ${m.code}`),
        h('p', { class: 'muted small' }, `Friends join at ${SHORT_URL} with the code, or with your link.`),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: () => { if (navigator.share) navigator.share({ title: 'Join my Couch Clash room', text: `Join my game room, code ${m.code}`, url: joinLink(m.code) }).catch(() => {}); else { navigator.clipboard?.writeText(joinLink(m.code)); toast('Link copied'); } } }, '🔗 Share join link'),
          h('button', { class: 'btn', onclick: () => this.openSheet('tv') }, '📺 Show on a TV'),
          m.gameId ? h('button', { class: 'btn', onclick: () => this.openSheet('howto', m.gameId) }, '❓ How to play ' + (GAME_BY_ID[m.gameId]?.name || '')) : null,
          h('button', { class: 'btn', onclick: () => this.openSheet('players') }, `👥 Players (${m.players.length})`),
          m.leader && m.phase === 'lobby' ? h('button', { class: 'btn', onclick: () => { this.send({ t: 'addBot' }); } }, '🤖 Add a bot') : null,
          m.leader && m.phase === 'game' ? h('button', { class: 'btn danger', onclick: () => { if (confirm('End this game for everyone?')) { this.send({ t: 'end' }); this.closeSheet(); } } }, '⏹ End game') : null,
          m.leader && m.phase === 'results' ? h('button', { class: 'btn', onclick: () => { this.send({ t: 'lobby' }); this.closeSheet(); } }, '🏠 Back to lobby') : null,
          h('button', { class: 'btn ghost', onclick: () => { if (confirm('Leave the room?')) this.leave(); } }, 'Leave room'),
          h('button', { class: 'btn ghost', onclick: () => this.closeSheet() }, 'Close'))];
    }
    const bg = h('div', { class: 'sheet-bg', onclick: (e) => { if (e.target === bg) this.closeSheet(); } }, h('div', { class: 'sheet' }, ...content.filter(Boolean)));
    document.body.appendChild(bg);
    this.sheetKey = JSON.stringify([m.phase, m.gameId, m.leader, m.code, m.players.map((p) => [p.id, p.name, p.connected, p.leader, p.bot])]);
  }
}
function topOf(tally) { let b = null, n = 0; for (const [k, v] of Object.entries(tally || {})) if (v > n) { b = k; n = v; } return b; }

// ---------------------------------------------------------- join a room
async function joinRoom(session) {
  const { code, name, color, token } = session;
  app.replaceChildren(h('div', { class: 'screen' }, h('div', { class: 'row between' }, brand()), h('div', { class: 'card center', style: 'margin-top:40px' }, h('p', {}, `Joining room ${code}…`), h('p', { class: 'muted small' }, 'Make sure the host screen is open.'))));
  let shell = null, net = null, stopped = false, retries = 0;
  const leave = () => { stopped = true; try { net && net.send({ t: 'leave' }); } catch (_) { /* ignore */ } try { net && net.close(); } catch (_) { /* ignore */ } store.del('session'); location.hash = '#/'; };
  current = { kind: 'player', stop: () => { stopped = true; try { net && net.close(); } catch (_) { /* ignore */ } } };
  const connect = async () => {
    net = await createClient(code, TRANSPORT);
    net.onOpen(() => { retries = 0; net.send({ t: 'hello', name, color, token }); shell && shell.setConnection(''); });
    net.onMessage((m) => {
      if (!m || typeof m !== 'object') return;
      if (m.now) setTimeOffset(m.now - Date.now());
      if (m.t === 'welcome') {
        store.set('session', { code, name, color, token: m.token || token });
        if (location.hash !== '#/play') history.replaceState(null, '', '#/play');
        if (!shell) { shell = new PhoneShell({ send: (msg) => net.send(msg), leave }); keepAwake(); }
      } else if (m.t === 'view') { if (shell) shell.update(m.view, m.meta); }
      else if (m.t === 'error') { stopped = true; try { net.close(); } catch (_) { /* ignore */ } store.del('session'); showJoin({ code, error: m.reason }); }
    });
    net.onClose((why) => {
      if (stopped) return;
      if (!shell) { stopped = true; store.del('session'); showJoin({ code, error: why || 'Could not connect.' }); return; }
      if (/closed the room|No room/i.test(why || '') || retries >= 5) { stopped = true; store.del('session'); showJoin({ code, error: why || 'Connection lost.' }); return; }
      retries++;
      shell.setConnection(`Reconnecting… (${retries})`);
      setTimeout(connect, 1500 * retries);
    });
  };
  connect();
}

// ------------------------------------------------- host from this phone
async function showHostPhone() {
  const prefs = store.get('prefs', {});
  let color = prefs.color || PLAYER_COLORS[0].hex;
  const nameIn = h('input', { placeholder: 'Your name', maxLength: 16, value: prefs.name || '' });
  const sw = h('div', { class: 'swatches' });
  const paintSw = () => sw.replaceChildren(...PLAYER_COLORS.map((c) => h('button', { class: 'swatch' + (c.hex === color ? ' on' : ''), style: `background:${c.hex}`, type: 'button', onclick: () => { color = c.hex; paintSw(); } })));
  paintSw();
  const go = h('button', { class: 'btn primary block' }, 'Create room');
  go.onclick = async () => {
    const n = nameIn.value.trim();
    if (!n) { nameIn.focus(); return; }
    store.set('prefs', { name: n, color });
    go.disabled = true; go.textContent = 'Creating room…';
    const host = new HostRuntime(roomCode(makeRng()));
    current = { kind: 'host', stop: () => host.stop() };
    const ok = await host.start();
    if (!ok) { go.disabled = false; go.textContent = 'Try again'; toast(host.error || 'Could not create a room'); return; }
    const shell = new PhoneShell({ send: (msg) => host.dispatchLocal(msg), leave: () => { host.stop(); current = null; location.hash = '#/'; } });
    host.addLocalSeat(n, color, (view, meta) => shell.update(view, meta));
    keepAwake();
    window.onbeforeunload = () => 'You are hosting this room. Leaving closes it for everyone.';
    history.replaceState(null, '', '#/host');
    toast(`Room ${host.code} is open. Share the code or link from ☰.`, 4000);
  };
  app.replaceChildren(h('div', { class: 'screen' },
    h('div', { class: 'row between' }, brand(), h('a', { class: 'btn sm ghost', href: '#/' }, '‹ Back')),
    h('div', { class: 'hero' }, h('h1', {}, 'Host from ', h('span', {}, 'this phone')), h('p', {}, 'Your phone runs the room. Friends join with the code; a TV can show the board with the watch link. Keep this page open while you play.')),
    h('form', { class: 'card stack', onsubmit: (e) => { e.preventDefault(); go.click(); } }, h('label', { class: 'field' }, 'Your name', nameIn), h('div', {}, h('span', { class: 'field', style: 'display:block' }, 'Your colour'), sw), go),
    h('p', { class: 'muted small center', style: 'margin-top:14px' }, 'Have a TV with a browser? Open ', h('a', { href: '#/board' }, SHORT_URL + '/#/board'), ' there instead: the TV hosts, and shows a QR code.'),
    footer()));
  nameIn.focus();
}

// ------------------------------------------------------------- TV board
function boardFrame({ code, net }) {
  const stage = h('div', { class: 'board-stage' });
  const qr = h('div', { class: 'qr' });
  const plist = h('div', { class: 'plist' });
  const log = h('div', { class: 'board-log' });
  const gameName = h('span', { class: 'game-name' });
  const joinInfo = h('div', { class: 'join' }, h('span', {}, 'Join at ', h('span', { style: 'color:var(--text);font-weight:700' }, SHORT_URL)), h('b', {}, code || '·····'));
  const side = h('div', { class: 'board-side' }, qr, h('div', { class: 'how' }, 'Scan to join, or go to ', h('b', {}, SHORT_URL), ' and type the code. ', h('span', { class: 'muted' }, 'No app, no sign-up.')), plist, log);
  const main = h('div', { class: 'board-main' }, stage, side);
  const root = h('div', { class: 'board' }, h('div', { class: 'board-top' }, brand(), gameName, joinInfo), main);
  app.replaceChildren(root);
  const setCode = (c) => { joinInfo.querySelector('b').textContent = c; qrInto(qr, joinLink(c)); };
  if (code) setCode(code);
  const update = (view, meta) => {
    if (meta.code && meta.code !== joinInfo.querySelector('b').textContent) setCode(meta.code);
    gameName.textContent = meta.phase === 'game' ? `${GAME_BY_ID[meta.gameId]?.emoji || ''} ${meta.gameName}` : (meta.phase === 'results' ? 'Results' : 'Lobby');
    plist.replaceChildren(...meta.players.map((p) => h('div', { class: 'p' + (p.connected ? '' : ' off') }, h('span', { class: 'dot', style: `background:${p.color}` }), p.name, p.leader ? h('span', { class: 'tag' }, 'leader') : p.bot ? h('span', { class: 'tag' }, 'bot') : null)));
    log.replaceChildren(...(meta.events || []).slice(-4).map((e) => h('div', {}, e.text)));
    if (meta.phase === 'lobby' && meta.players.length === 0) {
      stage.replaceChildren(h('div', { class: 'board-center' }, h('div', {}, h('div', { class: 'url' }, 'On your phone, go to ', h('b', {}, SHORT_URL)), h('div', { class: 'big-code' }, meta.code), h('div', { class: 'url' }, 'and enter this code. The first player in leads the room.'), h('p', { class: 'muted', style: 'margin-top:30px;font-size:18px' }, `${GAMES.length} games · 1–16 players · bots fill empty seats`))));
    } else {
      render(stage, view, () => {});
    }
  };
  return { update, root, stage };
}
async function showBoard({ code = '' } = {}) {
  app.replaceChildren(h('div', { class: 'board' }, h('div', { class: 'board-top' }, brand()), h('div', { class: 'board-center' }, h('p', { class: 'muted', style: 'font-size:24px' }, 'Opening a room…'))));
  const host = new HostRuntime(/^[A-Z]{4,6}$/.test(code) ? code : roomCode(makeRng()));
  current = { kind: 'board', stop: () => host.stop() };
  const ok = await host.start();
  if (!ok) { app.replaceChildren(h('div', { class: 'screen' }, brand(), h('div', { class: 'err', style: 'margin-top:30px' }, host.error || 'Could not open a room.'), h('button', { class: 'btn', style: 'margin-top:14px', onclick: () => location.reload() }, 'Try again'))); return; }
  const frame = boardFrame({ code: host.code });
  host.onBoard((view, meta) => frame.update(view, meta));
  keepAwake();
  window.onbeforeunload = () => 'This TV is hosting the room. Leaving closes it for everyone.';
  // Keyboard: F = fullscreen
  document.addEventListener('keydown', (e) => { if (e.key === 'f' || e.key === 'F') { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.(); } });
}
async function showWatch(code) {
  const frame = boardFrame({ code });
  frame.stage.replaceChildren(h('div', { class: 'board-center' }, h('p', { class: 'muted', style: 'font-size:24px' }, `Connecting to room ${code}…`)));
  let net = null, stopped = false, retries = 0;
  current = { kind: 'watch', stop: () => { stopped = true; try { net && net.close(); } catch (_) { /* ignore */ } } };
  const connect = async () => {
    net = await createClient(code, TRANSPORT);
    net.onOpen(() => { retries = 0; net.send({ t: 'spectate' }); });
    net.onMessage((m) => { if (m && m.t === 'board') { if (m.now) setTimeOffset(m.now - Date.now()); frame.update(m.view, m.meta); } });
    net.onClose((why) => {
      if (stopped) return;
      if (retries >= 8 || /No room/.test(why || '')) { frame.stage.replaceChildren(h('div', { class: 'board-center' }, h('div', {}, h('p', { style: 'font-size:28px' }, why || 'Connection lost.'), h('button', { class: 'btn', onclick: () => location.reload() }, 'Retry')))); return; }
      retries++;
      setTimeout(connect, 2000 * retries);
    });
  };
  connect();
  keepAwake();
}

// -------------------------------------------------------------- boot
(async function boot() {
  TRANSPORT = await detectTransport();
  window.addEventListener('error', (e) => console.error(e.error || e.message));
  route();
})();
