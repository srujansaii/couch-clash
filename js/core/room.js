// Room: host-side authority. Holds players, lobby votes, the running game, and
// produces per-device views. No DOM, no network: the host app wires those.
import { V, validateView } from './view.js';
import { makeRng } from './rng.js';
import { winnersByScore, fmtList } from './util.js';

export const PLAYER_COLORS = [
  { name: 'Coral', hex: '#ff6b6b' }, { name: 'Tangerine', hex: '#ff9f43' }, { name: 'Sunny', hex: '#feca57' },
  { name: 'Lime', hex: '#8ddc4a' }, { name: 'Mint', hex: '#1dd1a1' }, { name: 'Sky', hex: '#48dbfb' },
  { name: 'Ocean', hex: '#54a0ff' }, { name: 'Violet', hex: '#a55eea' }, { name: 'Rose', hex: '#f368e0' },
  { name: 'Lavender', hex: '#c8b6ff' }, { name: 'Ice', hex: '#dfe6e9' }, { name: 'Clay', hex: '#e17055' },
  { name: 'Olive', hex: '#a3cb38' }, { name: 'Sand', hex: '#f6e58d' }, { name: 'Steel', hex: '#95afc0' }, { name: 'Berry', hex: '#c44569' },
];
const BOT_NAMES = ['Botty', 'Chip', 'Pixel', 'Gizmo', 'Widget', 'Sprocket', 'Byte', 'Nano', 'Volt', 'Zed', 'Quark', 'Dot', 'Bolt', 'Echo', 'Fizz', 'Glitch'];
export const MAX_PLAYERS = 16;

export class Room {
  constructor({ code, games, rng, onChange, now = () => Date.now() }) {
    this.code = code;
    this.games = games;            // array of game modules
    this.gameById = Object.fromEntries(games.map((g) => [g.id, g]));
    this.rng = rng || makeRng();
    this.now = now;
    this.onChange = onChange || (() => {});
    this.players = [];             // [{id, name, color, connected, bot, token}]
    this.leaderId = null;
    this.votes = {};               // pid -> gameId
    this.phase = 'lobby';          // 'lobby' | 'game' | 'results'
    this.game = null;              // game module
    this.state = null;             // game state
    this.gamePlayers = [];         // players in the running game
    this.ctx = null;
    this.results = null;
    this.botDue = {};              // pid -> timestamp
    this.lastError = null;
    this.spectatorCount = 0;
    this.createdAt = this.now();
    this.events = [];              // short log for the board
  }

  // ---- players -----------------------------------------------------------
  addPlayer({ token, name, color, id }) {
    const existing = token && this.players.find((p) => p.token === token);
    if (existing) {
      existing.connected = true;
      if (name) existing.name = cleanName(name);
      this.changed();
      return existing;
    }
    const humans = this.players.filter((p) => !p.bot);
    if (humans.length >= MAX_PLAYERS) return { error: 'Room is full (16 players).' };
    const pid = id || 'p' + Math.random().toString(36).slice(2, 8);
    let hex = PLAYER_COLORS.find((c) => c.hex === color || c.name.toLowerCase() === String(color).toLowerCase())?.hex;
    if (!hex || this.players.some((p) => p.color === hex)) hex = this.freeColor();
    const p = { id: pid, token: token || pid, name: cleanName(name) || 'Player ' + (this.players.length + 1), color: hex, connected: true, bot: false };
    this.players.push(p);
    if (!this.leaderId) this.leaderId = pid;
    this.log(`${p.name} joined`);
    this.changed();
    return p;
  }
  addBot() {
    if (this.players.length >= MAX_PLAYERS) return null;
    const used = new Set(this.players.map((p) => p.name));
    const name = BOT_NAMES.find((n) => !used.has(n)) || 'Bot ' + (this.players.length + 1);
    const p = { id: 'bot' + Math.random().toString(36).slice(2, 7), token: null, name, color: this.freeColor(), connected: true, bot: true };
    this.players.push(p);
    this.log(`${name} (bot) added`);
    this.changed();
    return p;
  }
  freeColor() {
    const used = new Set(this.players.map((p) => p.color));
    return (PLAYER_COLORS.find((c) => !used.has(c.hex)) || this.rng.pick(PLAYER_COLORS)).hex;
  }
  setConnected(pid, connected) {
    const p = this.player(pid);
    if (!p) return;
    if (p.connected !== connected) {
      p.connected = connected;
      if (!connected) this.log(`${p.name} disconnected`); else this.log(`${p.name} is back`);
      // if the leader is gone and someone else is here, pass leadership
      if (!connected && pid === this.leaderId) {
        const alt = this.players.find((x) => x.connected && !x.bot);
        if (alt) { this.leaderId = alt.id; this.log(`${alt.name} is now the leader`); }
      }
      this.changed();
    }
  }
  removePlayer(pid) {
    const i = this.players.findIndex((p) => p.id === pid);
    if (i < 0) return;
    const [p] = this.players.splice(i, 1);
    delete this.votes[pid];
    this.log(`${p.name} left`);
    if (this.leaderId === pid) {
      const alt = this.players.find((x) => x.connected && !x.bot) || this.players.find((x) => !x.bot);
      this.leaderId = alt ? alt.id : null;
    }
    if (this.phase === 'game' && this.gamePlayers.some((gp) => gp.id === pid)) {
      const gp = this.gamePlayers.find((x) => x.id === pid);
      gp.connected = false;
      gp.left = true;
      const humansLeft = this.gamePlayers.filter((x) => !x.left && !x.bot).length;
      if (humansLeft === 0) this.endGame('Everyone left the game.');
    }
    this.changed();
  }
  player(pid) { return this.players.find((p) => p.id === pid) || null; }
  isLeader(pid) { return pid === this.leaderId; }
  log(text) {
    this.events.push({ t: this.now(), text });
    if (this.events.length > 8) this.events.shift();
  }

  // ---- lobby & lifecycle --------------------------------------------------
  voteTally() {
    const tally = {};
    for (const gid of Object.values(this.votes)) if (this.gameById[gid]) tally[gid] = (tally[gid] || 0) + 1;
    return tally;
  }
  topVote() {
    const t = this.voteTally();
    let best = null, n = 0;
    for (const [gid, c] of Object.entries(t)) if (c > n) { best = gid; n = c; }
    return best;
  }
  canStart(gameId) {
    const g = this.gameById[gameId];
    if (!g) return { ok: false, why: 'Unknown game' };
    const seats = this.players.filter((p) => p.connected || p.bot);
    const humans = seats.filter((p) => !p.bot).length;
    if (humans < 1) return { ok: false, why: 'Need at least one player' };
    const [min, max] = g.players;
    const candidates = seats.length;
    if (candidates > max) return { ok: true, note: `Only the first ${max} players will play`, count: max };
    if (candidates < min) {
      if (g.bots) return { ok: true, note: `Bots will fill ${min - candidates} seat${min - candidates > 1 ? 's' : ''}`, count: min, fill: min - candidates };
      return { ok: false, why: `Needs ${min} players (you have ${candidates})` };
    }
    return { ok: true, count: candidates };
  }
  startGame(gameId, byPid) {
    if (byPid && !this.isLeader(byPid)) return false;
    const chk = this.canStart(gameId);
    if (!chk.ok) { this.lastError = chk.why; this.changed(); return false; }
    const g = this.gameById[gameId];
    let seats = this.players.filter((p) => p.connected || p.bot);
    // Prefer humans, then bots, in join order.
    seats = [...seats.filter((p) => !p.bot), ...seats.filter((p) => p.bot)].slice(0, g.players[1]);
    if (chk.fill) for (let i = 0; i < chk.fill; i++) { const b = this.addBot(); if (b) seats.push(b); }
    // Rotate seating a little so the same person is not always first.
    const rot = this.rng.int(seats.length);
    seats = [...seats.slice(rot), ...seats.slice(0, rot)];
    this.gamePlayers = seats.map((p) => ({ id: p.id, name: p.name, color: p.color, bot: p.bot, connected: p.connected, left: false }));
    this.game = g;
    this.ctx = this.makeCtx();
    try {
      this.state = g.setup(this.ctx);
    } catch (e) {
      this.lastError = `${g.name} failed to start: ${e.message}`;
      this.game = null; this.state = null; this.phase = 'lobby'; this.changed();
      throw e;
    }
    this.phase = 'game';
    this.results = null;
    this.votes = {};
    this.botDue = {};
    this.log(`${g.name} started`);
    this.scheduleBots();
    this.changed();
    return true;
  }
  makeCtx() {
    const players = this.gamePlayers;
    const byId = Object.fromEntries(players.map((p) => [p.id, p]));
    return {
      players,
      rng: this.rng,
      now: this.now(),
      player: (pid) => byId[pid] || null,
      name: (pid) => (byId[pid] ? byId[pid].name : '?'),
      color: (pid) => (byId[pid] ? byId[pid].color : '#888'),
    };
  }
  endGame(summary) {
    if (this.phase !== 'game') return;
    this.finish({ winners: [], summary: summary || 'Game ended by the leader.' });
  }
  finish(over) {
    this.phase = 'results';
    const scores = over.scores || null;
    const lower = !!over.lowerIsBetter;
    const winners = (over.winners && over.winners.length) ? over.winners
      : (scores ? winnersByScore(lower ? Object.fromEntries(Object.entries(scores).map(([k, v]) => [k, -v])) : scores) : []);
    this.results = { gameId: this.game.id, gameName: this.game.name, winners, scores, lowerIsBetter: lower, summary: over.summary || '' };
    this.log(winners.length ? `${fmtList(winners.map((w) => this.ctx.name(w)))} won ${this.game.name}` : `${this.game.name} over`);
    this.botDue = {};
  }
  backToLobby() {
    this.phase = 'lobby';
    this.game = null; this.state = null; this.results = null; this.botDue = {};
    this.changed();
  }

  // ---- messages from devices ---------------------------------------------
  dispatch(pid, msg) {
    if (!msg || typeof msg !== 'object') return;
    const p = this.player(pid);
    if (!p) return;
    const leader = this.isLeader(pid);
    try {
      switch (msg.t) {
        case 'vote':
          if (this.phase !== 'game' && this.gameById[msg.gameId]) { this.votes[pid] = msg.gameId; this.changed(); }
          break;
        case 'start':
          if (leader && this.phase !== 'game') this.startGame(msg.gameId || this.topVote(), pid);
          break;
        case 'addBot':
          if (leader && this.phase === 'lobby') this.addBot();
          break;
        case 'kick':
          if (leader && msg.pid !== pid) this.removePlayer(msg.pid);
          break;
        case 'end':
          if (leader && this.phase === 'game') { this.endGame(); this.changed(); }
          break;
        case 'again':
          if (leader && this.phase === 'results' && this.results) this.startGame(this.results.gameId, pid);
          break;
        case 'lobby':
          if (leader && this.phase === 'results') this.backToLobby();
          break;
        case 'rename':
          if (msg.name) { p.name = cleanName(msg.name) || p.name; this.changed(); }
          break;
        case 'act':
          this.act(pid, msg.a);
          break;
        default:
          break;
      }
    } catch (e) {
      this.lastError = `${e.message}`;
      this.log(`Error: ${e.message}`);
      if (typeof console !== 'undefined') console.error(e);
      this.changed();
    }
  }
  act(pid, action) {
    if (this.phase !== 'game' || !action || typeof action !== 'object') return;
    if (!this.gamePlayers.some((gp) => gp.id === pid)) return;
    this.ctx.now = this.now();
    this.game.act(this.state, pid, action, this.ctx);
    this.afterChange();
  }
  afterChange() {
    if (this.phase === 'game' && this.state && this.state.over) this.finish(this.state.over);
    else this.scheduleBots();
    this.changed();
  }
  tick() {
    const now = this.now();
    if (this.phase === 'game' && this.state) {
      this.ctx.now = now;
      let changed = false;
      if (this.game.tick) {
        const before = this._tickSig(now);
        this.game.tick(this.state, this.ctx);
        changed = true; // cheap: views are diffed before sending anyway
        void before;
      }
      // bots
      for (const gp of this.gamePlayers) {
        if (!gp.bot || this.state.over) continue;
        const due = this.botDue[gp.id];
        if (due == null) { this.botDue[gp.id] = now + this.botDelay(); continue; }
        if (now >= due) {
          const a = this.game.bot ? this.game.bot(this.state, gp.id, this.ctx) : null;
          this.botDue[gp.id] = now + this.botDelay();
          if (a) { this.game.act(this.state, gp.id, a, this.ctx); changed = true; }
        }
      }
      if (this.state.over) { this.finish(this.state.over); changed = true; }
      if (changed) this.changed();
    }
  }
  _tickSig() { return 0; }
  botDelay() { return this.botDelayMs != null ? this.botDelayMs : 700 + this.rng.int(900); }
  scheduleBots() {
    const now = this.now();
    for (const gp of this.gamePlayers) if (gp.bot) this.botDue[gp.id] = now + this.botDelay();
  }
  changed() { this.onChange(this); }

  // ---- views --------------------------------------------------------------
  boardView(opts = {}) {
    let v;
    if (this.phase === 'game') {
      this.ctx.now = this.now();
      v = this.game.board(this.state, this.ctx);
    } else if (this.phase === 'results') v = this.resultsView(null);
    else v = this.lobbyBoardView(opts);
    validateView(v);
    return v;
  }
  phoneView(pid) {
    const p = this.player(pid);
    if (!p) return V.col([V.title('Not in this room')]);
    let v;
    if (this.phase === 'game') {
      if (this.gamePlayers.some((gp) => gp.id === pid)) {
        this.ctx.now = this.now();
        v = this.game.phone(this.state, pid, this.ctx);
      } else {
        v = V.col([V.title(this.game.name, 'is in progress'), V.text('You will join the next game. Watch the TV in the meantime.', { muted: true, center: true })], { center: true });
      }
    } else if (this.phase === 'results') v = this.resultsView(pid);
    else v = this.lobbyPhoneView(pid);
    validateView(v);
    return v;
  }
  // Data the phone shell needs outside the game view.
  phoneMeta(pid) {
    const p = this.player(pid);
    return {
      code: this.code,
      pid,
      name: p ? p.name : '',
      color: p ? p.color : '#888',
      leader: this.isLeader(pid),
      leaderName: this.leaderId ? (this.player(this.leaderId)?.name || '') : '',
      phase: this.phase,
      gameId: this.game ? this.game.id : (this.results ? this.results.gameId : null),
      gameName: this.game ? this.game.name : '',
      howTo: this.game ? this.game.howTo : null,
      inGame: this.phase === 'game' && this.gamePlayers.some((gp) => gp.id === pid),
      players: this.players.map((x) => ({ id: x.id, name: x.name, color: x.color, connected: x.connected, bot: x.bot, leader: x.id === this.leaderId })),
      error: this.lastError,
    };
  }
  boardMeta() {
    return {
      code: this.code,
      phase: this.phase,
      gameId: this.game ? this.game.id : null,
      gameName: this.game ? this.game.name : '',
      leaderName: this.leaderId ? (this.player(this.leaderId)?.name || '') : '',
      players: this.players.map((x) => ({ id: x.id, name: x.name, color: x.color, connected: x.connected, bot: x.bot, leader: x.id === this.leaderId })),
      events: this.events.slice(-5),
    };
  }
  lobbyBoardView() {
    const tally = this.voteTally();
    const top = this.topVote();
    const rows = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 5)
      .map(([gid, n]) => ({ name: `${this.gameById[gid].emoji} ${this.gameById[gid].name}`, color: gid === top ? '#feca57' : '#95afc0', score: n, note: n === 1 ? 'vote' : 'votes' }));
    return V.col([
      V.title(this.players.length ? 'Who is playing' : 'Waiting for players'),
      V.players(this.players.map((p) => ({ name: p.name, color: p.color, status: p.id === this.leaderId ? 'leader' : (p.bot ? 'bot' : ''), dim: !p.connected }))),
      rows.length ? V.spacer() : null,
      rows.length ? V.text('Votes for the next game', { muted: true, size: 'sm' }) : null,
      rows.length ? V.scores(rows) : null,
      V.spacer(),
      V.text(this.leaderId ? `${this.player(this.leaderId).name} starts the game from their phone.` : 'The first player to join leads the room.', { muted: true, center: true }),
    ], { center: true });
  }
  lobbyPhoneView(pid) {
    // The phone shell renders the game catalogue itself (it is interactive and
    // large); the view here is just the status strip above it.
    const leader = this.isLeader(pid);
    return V.col([
      V.text(leader ? 'You lead this room. Pick a game and tap Start.' : `Vote for a game. ${this.player(this.leaderId)?.name || 'The leader'} starts it.`, { muted: true, size: 'sm', center: true }),
    ], { center: true });
  }
  resultsView(pid) {
    const r = this.results;
    const names = r.winners.map((w) => this.ctx.name(w));
    const rows = r.scores ? Object.entries(r.scores).sort((a, b) => (r.lowerIsBetter ? a[1] - b[1] : b[1] - a[1]))
      .map(([id, s]) => ({ name: this.ctx.name(id), color: this.ctx.color(id), score: s, highlight: r.winners.includes(id) })) : null;
    const youWon = pid && r.winners.includes(pid);
    const items = [
      V.title(r.winners.length ? (youWon ? '🏆 You win!' : `🏆 ${fmtList(names)} win${names.length === 1 ? 's' : ''}!`) : 'Game over', r.gameName),
      r.summary ? V.text(r.summary, { center: true, muted: true }) : null,
      rows && r.lowerIsBetter ? V.text('Lowest score wins', { center: true, muted: true, size: 'sm' }) : null,
      rows ? V.scores(rows) : (r.winners.length ? V.players(r.winners.map((w) => ({ name: this.ctx.name(w), color: this.ctx.color(w), status: 'winner' }))) : null),
    ];
    if (pid && this.isLeader(pid)) {
      items.push(V.spacer());
      items.push(V.row([
        V.button('Play again', { __room: 'again' }, { variant: 'primary' }),
        V.button('Back to lobby', { __room: 'lobby' }, { variant: 'soft' }),
      ], { center: true, wrap: true }));
    } else if (pid) {
      items.push(V.text(`${this.player(this.leaderId)?.name || 'The leader'} can start another round.`, { muted: true, center: true, size: 'sm' }));
    }
    return V.col(items, { center: true });
  }
}

export function cleanName(name) {
  return String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}
