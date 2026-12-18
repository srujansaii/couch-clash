import { V } from '../core/view.js';

// Fleet Battle: hidden fleets on 10x10 grids, alternate shots, hit = shoot again.
const N = 10;
const SHIPS = [5, 4, 3, 3, 2];
const PLACE_MS = 90000;
const TURN_MS = 45000;
const AFK_MS = 120000;
const WATER = '#1f2b45', MISS = '#3b4a6b', HIT = 'orange', SUNK = 'red';

function randomFleet(rng) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const occ = new Set();
    const ships = [];
    for (const size of SHIPS) {
      let placed = false;
      for (let tries = 0; tries < 200 && !placed; tries++) {
        const horiz = rng.chance(0.5);
        const r = rng.int(horiz ? N : N - size + 1);
        const c = rng.int(horiz ? N - size + 1 : N);
        const cells = [];
        for (let k = 0; k < size; k++) cells.push(horiz ? r * N + c + k : (r + k) * N + c);
        if (cells.some((x) => occ.has(x))) continue;
        cells.forEach((x) => occ.add(x));
        ships.push({ size, cells, hits: 0 });
        placed = true;
      }
      if (!placed) break;
    }
    if (ships.length === SHIPS.length) return ships;
  }
  // Deterministic fallback (practically unreachable): ships on separate rows.
  return SHIPS.map((size, i) => ({ size, cells: Array.from({ length: size }, (_, k) => i * 2 * N + k), hits: 0 }));
}

function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && p.connected === false) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
const enemyOf = (ctx, pid) => ctx.players.find((p) => p.id !== pid);
const neighbours = (i) => {
  const r = Math.floor(i / N), c = i % N, out = [];
  if (r > 0) out.push(i - N); if (r < N - 1) out.push(i + N);
  if (c > 0) out.push(i - 1); if (c < N - 1) out.push(i + 1);
  return out;
};

function fire(state, pid, idx, ctx) {
  const enemy = enemyOf(ctx, pid);
  const shots = state.shots[pid];
  const fleet = state.fleets[enemy.id];
  const ship = fleet.find((s) => s.cells.includes(idx));
  state.shotCount++;
  if (!ship) {
    shots[idx] = 'miss';
    state.last = { by: pid, idx, result: 'miss' };
    state.turn = 1 - state.turn;
    startTurn(state, ctx);
    return;
  }
  shots[idx] = 'hit';
  ship.hits++;
  state.last = { by: pid, idx, result: 'hit' };
  if (ship.hits >= ship.size) {
    for (const c of ship.cells) shots[c] = 'sunk';
    state.last.sunk = ship.size;
    if (fleet.every((s) => s.hits >= s.size)) {
      state.over = { winners: [pid], summary: `${ctx.name(pid)} sank the whole fleet of ${enemy.name} in ${Object.keys(shots).length} shots.` };
      return;
    }
  }
  startTurn(state, ctx); // hit: same player shoots again, fresh clock
}

export default {
  id: 'fleetbattle',
  name: 'Fleet Battle',
  emoji: '🚢',
  category: 'board',
  players: [2, 2],
  bots: true,
  minutes: 10,
  blurb: 'Hide five ships on your grid, then trade shots until one fleet is at the bottom of the sea.',
  howTo: [
    'Each captain gets a random fleet of five ships (lengths 5, 4, 3, 3 and 2). Tap Shuffle fleet until you like the layout, then tap Ready.',
    'On your turn tap a square on the enemy grid to fire. A hit lets you fire again; a miss hands the turn over.',
    'When every square of a ship has been hit, it sinks and everyone is told.',
    'Sink all five enemy ships to win. The TV only shows where shots landed, never where ships hide.',
  ],

  setup(ctx) {
    const fleets = {}, shots = {}, ready = {};
    for (const p of ctx.players) { fleets[p.id] = randomFleet(ctx.rng); shots[p.id] = {}; ready[p.id] = false; }
    return { phase: 'place', fleets, shots, ready, turn: ctx.rng.int(2), turnStart: ctx.now, deadline: ctx.now + PLACE_MS, last: null, shotCount: 0 };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (!ctx.players.some((p) => p.id === pid)) return;
    if (state.phase === 'place') {
      if (state.ready[pid]) return;
      if (action.t === 'shuffle') { state.fleets[pid] = randomFleet(ctx.rng); return; }
      if (action.t === 'ready') {
        state.ready[pid] = true;
        if (ctx.players.every((p) => state.ready[p.id])) { state.phase = 'play'; startTurn(state, ctx); }
      }
      return;
    }
    if (state.phase !== 'play' || action.t !== 'fire') return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    const idx = Number(action.i);
    if (!Number.isInteger(idx) || idx < 0 || idx >= N * N) return;
    if (state.shots[pid][idx]) return;
    fire(state, pid, idx, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'place') {
      if (ctx.now < state.deadline) return;
      for (const p of ctx.players) state.ready[p.id] = true;
      state.phase = 'play';
      startTurn(state, ctx);
      return;
    }
    const me = ctx.players[state.turn];
    if (me && afkDue(state, me.id, ctx)) {
      const a = this.bot(state, me.id, ctx);
      if (a) this.act(state, me.id, a, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over) return null;
    if (state.phase === 'place') return state.ready[pid] ? null : { t: 'ready' };
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return null;
    const shots = state.shots[pid];
    const unknown = (i) => !shots[i];
    // Target mode: unsunk hits exist -> finish them off.
    const hits = [];
    for (let i = 0; i < N * N; i++) if (shots[i] === 'hit') hits.push(i);
    if (hits.length) {
      // Prefer extending a line of two or more hits.
      const inLine = [];
      for (const h of hits) {
        for (const d of [1, N]) {
          if (d === 1 && (h % N) === N - 1) continue;
          if (shots[h + d] === 'hit') {
            let a = h; while (a - d >= 0 && shots[a - d] === 'hit' && !(d === 1 && (a % N) === 0)) a -= d;
            let b = h + d; while (b + d < N * N && shots[b + d] === 'hit' && !(d === 1 && (b % N) === N - 1)) b += d;
            if (a - d >= 0 && !(d === 1 && (a % N) === 0) && unknown(a - d)) inLine.push(a - d);
            if (b + d < N * N && !(d === 1 && (b % N) === N - 1) && unknown(b + d)) inLine.push(b + d);
          }
        }
      }
      if (inLine.length) return { t: 'fire', i: ctx.rng.pick(inLine) };
      const around = [];
      for (const h of hits) for (const n of neighbours(h)) if (unknown(n)) around.push(n);
      if (around.length) return { t: 'fire', i: ctx.rng.pick(around) };
    }
    // Hunt mode: checkerboard parity first.
    const parity = [], any = [];
    for (let i = 0; i < N * N; i++) if (unknown(i)) { any.push(i); if ((Math.floor(i / N) + i) % 2 === 0) parity.push(i); }
    const pool = parity.length ? parity : any;
    if (!pool.length) return null;
    return { t: 'fire', i: ctx.rng.pick(pool) };
  },

  board(state, ctx) {
    if (state.phase === 'place') {
      return V.col([
        V.title('Fleet Battle', 'Captains are arranging their fleets'),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.ready[p.id] ? 'ready' : 'placing…', dim: !state.ready[p.id] }))),
        V.timer(state.deadline, { label: 'battle starts' }),
      ], { center: true });
    }
    const me = ctx.players[state.turn];
    const sides = ctx.players.map((p) => {
      const enemy = enemyOf(ctx, p.id);
      const fleet = state.fleets[enemy.id];
      const sunk = fleet.filter((s) => s.hits >= s.size).length;
      return V.col([
        V.row([V.players([{ name: p.name, color: p.color }]), V.badge(`${sunk} / ${fleet.length} enemy ships sunk`, sunk ? 'orange' : 'gray')], { center: true, wrap: true }),
        targetGrid(state.shots[p.id], false, p.color),
        V.text(`${fleet.length - sunk} of ${enemy.name}'s ships still afloat`, { muted: true, size: 'sm', center: true }),
      ], { center: true });
    });
    return V.col([
      V.row(sides, { center: true, gap: 24, wrap: true }),
      V.row([V.players([{ name: me.name, color: me.color }]), V.text(`${me.name} is taking aim…`, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true }),
      lastShotLine(state, ctx),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const enemy = enemyOf(ctx, pid);
    if (state.phase === 'place') {
      const mine = state.ready[pid];
      return V.col([
        V.text(mine ? `Fleet locked in. Waiting for ${enemy.name}…` : 'Arrange your fleet: shuffle until you like it, then tap Ready', { size: 'lg', center: true }),
        V.timer(state.deadline, { label: 'auto-ready' }),
        ownGrid(state, pid, ctx, 'md'),
        mine ? null : V.row([
          V.button('Shuffle fleet', { t: 'shuffle' }, { variant: 'soft' }),
          V.button('Ready', { t: 'ready' }, { variant: 'primary' }),
        ], { center: true, wrap: true }),
      ], { center: true });
    }
    const myTurn = ctx.players[state.turn].id === pid;
    const fleet = state.fleets[enemy.id];
    const sunk = fleet.filter((s) => s.hits >= s.size).length;
    return V.col([
      V.text(myTurn ? 'Your turn: fire at the enemy grid' : `Waiting for ${enemy.name} to fire…`, { size: 'lg', center: true, bold: true }),
      V.row([V.timer(state.deadline), V.badge(`${sunk} / ${fleet.length} sunk`, sunk ? 'orange' : 'gray')], { center: true }),
      lastShotLine(state, ctx, pid),
      targetGrid(state.shots[pid], myTurn, ctx.color(pid)),
      V.text('Your fleet', { muted: true, size: 'sm' }),
      ownGrid(state, pid, ctx, 'sm'),
    ], { center: true });
  },
};

function targetGrid(shots, tappable, color) {
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const s = shots[i];
    if (!s) cells.push(tappable ? { label: '', bg: WATER, action: { t: 'fire', i }, color } : { label: '', bg: WATER, dim: true });
    else if (s === 'miss') cells.push({ label: '·', bg: MISS, textColor: '#9aa8c7' });
    else if (s === 'hit') cells.push({ label: '✕', bg: HIT, textColor: '#0b0f1a' });
    else cells.push({ label: '✕', bg: SUNK, textColor: '#fff' });
  }
  return V.grid(N, cells, { size: 'sm', gap: 2 });
}
function ownGrid(state, pid, ctx, size) {
  const enemy = enemyOf(ctx, pid);
  const incoming = state.shots[enemy.id] || {};
  const shipAt = new Map();
  for (const s of state.fleets[pid]) for (const c of s.cells) shipAt.set(c, s);
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const ship = shipAt.get(i);
    const shot = incoming[i];
    if (ship) cells.push(shot ? { label: '✕', bg: ship.hits >= ship.size ? SUNK : HIT, textColor: '#0b0f1a' } : { label: '', bg: ctx.color(pid) });
    else cells.push(shot ? { label: '·', bg: MISS, textColor: '#9aa8c7' } : { label: '', bg: WATER, dim: true });
  }
  return V.grid(N, cells, { size, gap: 2 });
}
function lastShotLine(state, ctx, pid) {
  const l = state.last;
  if (!l) return V.text('No shots fired yet.', { muted: true, size: 'sm', center: true });
  const who = l.by === pid ? 'You' : ctx.name(l.by);
  const cell = String.fromCharCode(65 + Math.floor(l.idx / N)) + (l.idx % N + 1);
  let text = l.result === 'miss' ? `${who} fired at ${cell}: splash.` : `${who} fired at ${cell}: hit!`;
  if (l.sunk) text += ` A ship of length ${l.sunk} goes down!`;
  return V.text(text, { center: true, color: l.result === 'miss' ? undefined : 'orange', muted: l.result === 'miss' });
}
