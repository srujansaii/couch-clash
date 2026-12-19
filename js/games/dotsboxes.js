import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

// Dots & Boxes: claim edges between dots; closing a box scores it and grants another turn.
const TURN_MS = 45000;
const AFK_MS = 120000;
const EDGE_FREE = '#2a3550', DOT = '#9aa8c7', EMPTY_BOX = '#141b2e';

// Geometry helpers. n = dots per side, b = n - 1 boxes per side.
// h edges: n rows x b cols (index r*b + c). v edges: b rows x n cols (index r*n + c).
function boxSides(n, br, bc) {
  const b = n - 1;
  return [
    { k: 'h', i: br * b + bc }, { k: 'h', i: (br + 1) * b + bc },
    { k: 'v', i: br * n + bc }, { k: 'v', i: br * n + bc + 1 },
  ];
}
function boxesTouching(n, k, i) {
  const b = n - 1, out = [];
  if (k === 'h') { const r = Math.floor(i / b), c = i % b; if (r > 0) out.push([r - 1, c]); if (r < b) out.push([r, c]); }
  else { const r = Math.floor(i / n), c = i % n; if (c > 0) out.push([r, c - 1]); if (c < b) out.push([r, c]); }
  return out;
}
function sidesClaimed(state, br, bc) {
  return boxSides(state.n, br, bc).filter((s) => state.edges[s.k][s.i] != null).length;
}
function freeEdges(state) {
  const out = [];
  state.edges.h.forEach((v, i) => { if (v == null) out.push({ k: 'h', i }); });
  state.edges.v.forEach((v, i) => { if (v == null) out.push({ k: 'v', i }); });
  return out;
}
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && p.connected === false) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function finish(state, ctx) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = 0;
  for (const owner of state.boxes) if (owner != null) scores[owner]++;
  const top = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === top).map((p) => p.id);
  state.over = { winners, scores, summary: winners.length === 1 ? `${ctx.name(winners[0])} closed ${top} boxes.` : `${fmtList(winners.map((w) => ctx.name(w)))} share the win with ${top} boxes each.` };
}

export default {
  id: 'dotsboxes',
  name: 'Dots & Boxes',
  emoji: '📦',
  category: 'board',
  players: [2, 4],
  bots: true,
  minutes: 8,
  blurb: 'Draw lines between dots. Close a box to claim it and draw again.',
  howTo: [
    'Players take turns drawing one line between two neighbouring dots.',
    'Whoever draws the fourth side of a box owns that box and must immediately draw another line.',
    'Try not to draw the third side of a box: that hands it to the next player.',
    'When every line is drawn, the player with the most boxes wins. Two players play on a 4x4 box grid, three or four on 5x5.',
  ],

  setup(ctx) {
    const n = ctx.players.length > 2 ? 6 : 5;
    const b = n - 1;
    return {
      n, edges: { h: Array(n * b).fill(null), v: Array(b * n).fill(null) }, boxes: Array(b * b).fill(null),
      turn: 0, last: null, justScored: null, turnStart: ctx.now, deadline: ctx.now + TURN_MS,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object' || action.t !== 'edge') return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    const k = action.k === 'h' ? 'h' : (action.k === 'v' ? 'v' : null);
    if (!k) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i >= state.edges[k].length) return;
    if (state.edges[k][i] != null) return;
    state.edges[k][i] = pid;
    state.last = { k, i };
    const b = state.n - 1;
    let scored = 0;
    for (const [br, bc] of boxesTouching(state.n, k, i)) {
      if (state.boxes[br * b + bc] == null && sidesClaimed(state, br, bc) === 4) { state.boxes[br * b + bc] = pid; scored++; }
    }
    state.justScored = scored ? pid : null;
    if (state.boxes.every((o) => o != null)) { finish(state, ctx); return; }
    if (!scored) state.turn = (state.turn + 1) % ctx.players.length;
    startTurn(state, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    const me = ctx.players[state.turn];
    if (me && afkDue(state, me.id, ctx)) {
      const a = this.bot(state, me.id, ctx);
      if (a) this.act(state, me.id, a, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over) return null;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return null;
    const free = freeEdges(state);
    if (!free.length) return null;
    const maxSides = (e) => Math.max(0, ...boxesTouching(state.n, e.k, e.i).map(([r, c]) => sidesClaimed(state, r, c)));
    const closing = free.filter((e) => maxSides(e) === 3);
    if (closing.length) { const e = ctx.rng.pick(closing); return { t: 'edge', k: e.k, i: e.i }; }
    const safe = free.filter((e) => maxSides(e) < 2);
    const pool = safe.length ? safe : free;
    const e = ctx.rng.pick(pool);
    return { t: 'edge', k: e.k, i: e.i };
  },

  board(state, ctx) {
    const me = ctx.players[state.turn];
    return V.col([
      scoreRow(state, ctx),
      boardGrid(state, ctx, null, 'md'),
      V.row([V.players([{ name: me.name, color: me.color }]), V.text(state.justScored === me.id ? `${me.name} closed a box and goes again!` : `${me.name}'s turn`, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true }),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = ctx.players[state.turn];
    const myTurn = me.id === pid;
    return V.col([
      V.text(myTurn ? (state.justScored === pid ? 'Box closed! Draw another line' : 'Your turn: tap a free line') : `Waiting for ${me.name}…`, { size: 'lg', center: true, bold: true }),
      V.row([scoreRow(state, ctx), V.timer(state.deadline)], { center: true, wrap: true }),
      boardGrid(state, ctx, myTurn ? pid : null, 'sm'),
    ], { center: true });
  },
};

function scoreRow(state, ctx) {
  const count = {};
  for (const o of state.boxes) if (o != null) count[o] = (count[o] || 0) + 1;
  return V.row(ctx.players.map((p) => V.badge(`${p.name}: ${count[p.id] || 0}`, p.color)), { center: true, gap: 6, wrap: true });
}
function boardGrid(state, ctx, tapperPid, size) {
  const n = state.n, b = n - 1, cols = 2 * n - 1;
  const cells = [];
  const last = state.last;
  for (let gr = 0; gr < cols; gr++) for (let gc = 0; gc < cols; gc++) {
    const evenR = gr % 2 === 0, evenC = gc % 2 === 0;
    if (evenR && evenC) { cells.push({ label: '•', bg: 'transparent', textColor: DOT }); continue; }
    if (!evenR && !evenC) {
      const owner = state.boxes[((gr - 1) / 2) * b + (gc - 1) / 2];
      cells.push(owner != null ? { label: '', bg: ctx.color(owner) } : { label: '', bg: EMPTY_BOX, dim: true });
      continue;
    }
    const k = evenR ? 'h' : 'v';
    const i = evenR ? (gr / 2) * b + (gc - 1) / 2 : ((gr - 1) / 2) * n + gc / 2;
    const owner = state.edges[k][i];
    if (owner != null) cells.push({ label: '', bg: ctx.color(owner), outline: !!(last && last.k === k && last.i === i) });
    else if (tapperPid) cells.push({ label: '', bg: EDGE_FREE, action: { t: 'edge', k, i }, color: ctx.color(tapperPid) });
    else cells.push({ label: '', bg: EDGE_FREE, dim: true });
  }
  return V.grid(cols, cells, { size, gap: 2 });
}
