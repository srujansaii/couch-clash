import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

// Castle Roads: lay square tiles with road / castle / field edges onto a shared
// 9x9 board, park meeples on features, score roads and castles at the end.
const SIZE = 9, MEEPLES = 6, TURN_MS = 45000, AFK_MS = 120000;
// Edge order N, E, S, W. Each entry: [edges, copies]. 60 tiles in total.
const TILE_SET = [
  ['CCCC', 1], ['CCCF', 3], ['CCFF', 4], ['CFCF', 3], ['CFFF', 5], ['FFFF', 2],
  ['RRRR', 1], ['RRRF', 4], ['RFRF', 8], ['RRFF', 9], ['RFFF', 2],
  ['CRFR', 4], ['CFRR', 4], ['CRRF', 4], ['CRRR', 3], ['CCRR', 3],
];
const GLYPH = { R: '🛤️', C: '🏰', F: '🌿' };
const FEAT_NAME = { R: 'road', C: 'castle', F: 'field' };
const DIRS = ['north', 'east', 'south', 'west'];

const edgesOf = (def, rot) => [0, 1, 2, 3].map((i) => def[(i - rot + 4) % 4]);
const tileEdges = (t) => edgesOf(t.d, t.rot);
function neighbour(cell, dir) {
  const r = Math.floor(cell / SIZE), c = cell % SIZE;
  if (dir === 0) return r > 0 ? cell - SIZE : -1;
  if (dir === 1) return c < SIZE - 1 ? cell + 1 : -1;
  if (dir === 2) return r < SIZE - 1 ? cell + SIZE : -1;
  return c > 0 ? cell - 1 : -1;
}
function fits(board, cell, edges) {
  if (board[cell]) return false;
  let touching = false;
  for (let d = 0; d < 4; d++) {
    const n = neighbour(cell, d);
    if (n < 0 || !board[n]) continue;
    touching = true;
    if (tileEdges(board[n])[(d + 2) % 4] !== edges[d]) return false;
  }
  return touching;
}
function legalCells(board, def, rot) {
  const e = edgesOf(def, rot), out = [];
  for (let c = 0; c < SIZE * SIZE; c++) if (fits(board, c, e)) out.push(c);
  return out;
}
const placeable = (board, def) => [0, 1, 2, 3].some((r) => legalCells(board, def, r).length > 0);

// Union-find over (cell, edge) nodes for roads and castles.
function components(board) {
  const par = {};
  const find = (x) => { if (par[x] == null) par[x] = x; return par[x] === x ? x : (par[x] = find(par[x])); };
  const union = (a, b) => { par[find(a)] = find(b); };
  board.forEach((t, cell) => {
    if (!t) return;
    const e = tileEdges(t);
    const roads = e.filter((x) => x === 'R').length;
    for (let i = 0; i < 4; i++) {
      if (e[i] === 'F') continue;
      find(cell * 4 + i);
      if (e[i] === 'R' && roads >= 3) continue; // junction: each road ends here
      for (let j = i + 1; j < 4; j++) if (e[j] === e[i]) union(cell * 4 + i, cell * 4 + j);
    }
    for (const d of [1, 2]) {
      const n = neighbour(cell, d);
      if (n < 0 || !board[n] || e[d] === 'F') continue;
      union(cell * 4 + d, n * 4 + (d + 2) % 4);
    }
  });
  return find;
}
// Features on a freshly placed tile that a meeple could sit on.
function featureOptions(board, cell) {
  const t = board[cell], e = tileEdges(t), find = components(board);
  const claimed = new Set();
  board.forEach((x, c) => { if (x && x.meeple && x.meeple.feat !== 'F') claimed.add(find(x.meeple.node)); });
  const out = [];
  const roads = e.filter((x) => x === 'R').length;
  const ci = e.indexOf('C');
  if (ci >= 0 && !claimed.has(find(cell * 4 + ci))) out.push({ node: cell * 4 + ci, feat: 'C', label: '🏰 Castle' });
  if (roads >= 3) {
    e.forEach((x, i) => { if (x === 'R' && !claimed.has(find(cell * 4 + i))) out.push({ node: cell * 4 + i, feat: 'R', label: `🛤️ Road ${DIRS[i]}` }); });
  } else {
    const ri = e.indexOf('R');
    if (ri >= 0 && !claimed.has(find(cell * 4 + ri))) out.push({ node: cell * 4 + ri, feat: 'R', label: '🛤️ Road' });
  }
  const fi = e.indexOf('F');
  if (fi >= 0) out.push({ node: cell * 4 + fi, feat: 'F', label: '🌿 Field (no points)' });
  return out;
}
function score(state, ctx) {
  const find = components(state.board);
  const groups = {};
  state.board.forEach((t, cell) => {
    if (!t) return;
    const e = tileEdges(t);
    e.forEach((x, i) => {
      if (x === 'F') return;
      const root = find(cell * 4 + i);
      const g = groups[root] || (groups[root] = { feat: x, cells: new Set(), meeples: {} });
      g.cells.add(cell);
    });
    if (t.meeple && t.meeple.feat !== 'F') {
      const g = groups[find(t.meeple.node)];
      if (g) g.meeples[t.meeple.pid] = (g.meeples[t.meeple.pid] || 0) + 1;
    }
  });
  const scores = {};
  for (const p of ctx.players) scores[p.id] = 0;
  for (const g of Object.values(groups)) {
    const owners = Object.entries(g.meeples);
    if (!owners.length) continue;
    const top = Math.max(...owners.map(([, n]) => n));
    const pts = g.cells.size * (g.feat === 'C' ? 2 : 1);
    for (const [pid, n] of owners) if (n === top && scores[pid] != null) scores[pid] += pts;
  }
  return scores;
}
function finish(state, ctx, why) {
  const scores = score(state, ctx);
  const top = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === top).map((p) => p.id);
  state.over = { winners, scores, summary: `${why} ${fmtList(winners.map((w) => ctx.name(w)))} scored ${top}.` };
}
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && (p.connected === false || p.bot)) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
// Pull the next placeable tile; discard the rest. Ends the game when none is left.
function drawNext(state, ctx) {
  state.current = null; state.rot = 0; state.placed = null; state.phase = 'place';
  while (state.stack.length) {
    const d = state.stack.shift();
    if (placeable(state.board, d)) { state.current = d; break; }
    state.discarded++;
  }
  if (!state.current) { finish(state, ctx, state.stack.length ? 'No tile fits anywhere.' : 'The tile stack is empty.'); return; }
  startTurn(state, ctx);
}
function endTurn(state, ctx) {
  state.turnCount++;
  state.turn = (state.turn + 1) % ctx.players.length;
  drawNext(state, ctx);
}

export default {
  id: 'castleroads',
  name: 'Castle Roads',
  emoji: '🏰',
  category: 'board',
  players: [2, 5],
  bots: true,
  minutes: 20,
  blurb: 'Lay tiles to grow roads and castles across a shared board, then stake your meeples on the biggest ones.',
  howTo: [
    'Each tile has four edges: road, castle or field. On your turn one tile is drawn; rotate it and tap a highlighted cell where every touching edge matches its neighbour.',
    'After placing you may stand one of your 6 meeples on a road or castle of that tile, but only if no meeple already stands anywhere on that connected feature. Fields never score.',
    'Scoring happens at the end: every finished-or-not castle is worth 2 points per tile and every road 1 point per tile, paid to whoever has the most meeples on it (ties share).',
    'The game ends when the stack of 60 tiles runs out or a tile fits nowhere (unplaceable tiles are discarded).',
  ],

  setup(ctx) {
    const all = TILE_SET.flatMap(([d, n]) => Array(n).fill(d));
    const stack = ctx.rng.shuffle(all);
    const board = Array(SIZE * SIZE).fill(null);
    const first = stack.findIndex((d) => d !== 'FFFF');
    const [start] = stack.splice(first < 0 ? 0 : first, 1);
    board[Math.floor(SIZE * SIZE / 2)] = { d: start, rot: 0, meeple: null };
    const meeples = {};
    for (const p of ctx.players) meeples[p.id] = MEEPLES;
    const state = { board, stack, current: null, rot: 0, phase: 'place', placed: null, turn: 0, turnCount: 0, discarded: 0, meeples, log: [], turnStart: ctx.now, deadline: ctx.now + TURN_MS };
    drawNext(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (ctx.players[state.turn].id !== pid) return;
    if (state.phase === 'place') {
      if (!state.current) return;
      if (action.t === 'rot') {
        const r = Number(action.r);
        if ([0, 1, 2, 3].includes(r)) state.rot = r;
        return;
      }
      if (action.t !== 'place') return;
      const c = Number(action.c);
      const r = action.r == null ? state.rot : Number(action.r);
      if (!Number.isInteger(c) || c < 0 || c >= SIZE * SIZE || ![0, 1, 2, 3].includes(r)) return;
      if (!fits(state.board, c, edgesOf(state.current, r))) return;
      state.board[c] = { d: state.current, rot: r, meeple: null };
      state.placed = c;
      state.rot = r;
      state.phase = 'meeple';
      if (state.meeples[pid] <= 0 || !featureOptions(state.board, c).length) endTurn(state, ctx);
      else startTurn(state, ctx);
      return;
    }
    if (state.phase === 'meeple') {
      if (action.t === 'skip') { endTurn(state, ctx); return; }
      if (action.t !== 'meeple' || state.meeples[pid] <= 0) return;
      const node = Number(action.node);
      const opt = featureOptions(state.board, state.placed).find((o) => o.node === node);
      if (!opt) return;
      state.board[state.placed].meeple = { pid, node, feat: opt.feat };
      state.meeples[pid]--;
      state.log.push(`${ctx.name(pid)} claimed a ${FEAT_NAME[opt.feat]}.`);
      if (state.log.length > 4) state.log.shift();
      endTurn(state, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const pid = ctx.players[state.turn].id;
    if (afkDue(state, pid, ctx)) {
      const a = this.bot(state, pid, ctx);
      if (a) this.act(state, pid, a, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over || ctx.players[state.turn].id !== pid) return null;
    if (state.phase === 'place') {
      if (!state.current) return null;
      for (let r = 0; r < 4; r++) {
        const cells = legalCells(state.board, state.current, r);
        if (cells.length) return { t: 'place', c: cells[0], r };
      }
      return null;
    }
    const opts = featureOptions(state.board, state.placed);
    const castle = opts.find((o) => o.feat === 'C');
    if (castle && state.meeples[pid] > 0) return { t: 'meeple', node: castle.node };
    const road = opts.find((o) => o.feat === 'R');
    if (road && state.meeples[pid] > 2) return { t: 'meeple', node: road.node };
    return { t: 'skip' };
  },

  board(state, ctx) {
    const cur = ctx.players[state.turn];
    const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.meeples[p.id], note: 'meeples left', highlight: p.id === cur.id }));
    return V.col([
      V.row([V.badge(`${state.stack.length} tiles left`), state.discarded ? V.badge(`${state.discarded} discarded`, 'gray') : null, V.timer(state.deadline)], { center: true, wrap: true }),
      V.text(state.phase === 'place' ? `${cur.name} is placing a tile` : `${cur.name} may place a meeple`, { size: 'lg', center: true }),
      state.current ? V.col([V.text('Drawn tile (north on top)', { muted: true, size: 'sm' }), tilePreview(state.current, state.rot, 'sm')], { center: true, gap: 4 }) : null,
      boardGrid(state, ctx, 'md', new Set(), null),
      V.scores(rows),
      state.log.length ? V.text(state.log[state.log.length - 1], { muted: true, center: true, size: 'sm' }) : null,
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = ctx.players[state.turn];
    const myTurn = cur.id === pid;
    const head = (text) => V.row([V.text(text, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true });
    const mine = V.text(`You have ${state.meeples[pid]} meeple${state.meeples[pid] === 1 ? '' : 's'} left · ${state.stack.length} tiles in the stack`, { muted: true, center: true, size: 'sm' });
    if (!myTurn) {
      return V.col([head(`Waiting for ${cur.name}…`), mine, state.current ? tilePreview(state.current, state.rot, 'sm') : null, boardGrid(state, ctx, 'sm', new Set(), null)], { center: true });
    }
    if (state.phase === 'place' && state.current) {
      const legal = new Set(legalCells(state.board, state.current, state.rot));
      return V.col([
        head(legal.size ? 'Your turn: rotate the tile, then tap a highlighted cell' : 'Your turn: rotate the tile until it fits somewhere'),
        mine,
        tilePreview(state.current, state.rot, 'md'),
        V.row([V.button('↺ Rotate left', { t: 'rot', r: (state.rot + 3) % 4 }, { small: true }), V.button('Rotate right ↻', { t: 'rot', r: (state.rot + 1) % 4 }, { small: true })], { center: true }),
        boardGrid(state, ctx, 'sm', legal, ctx.color(pid)),
      ], { center: true });
    }
    const opts = featureOptions(state.board, state.placed);
    return V.col([
      head('Your turn: place a meeple on the new tile, or skip'),
      mine,
      V.row(opts.map((o) => V.button(o.label, { t: 'meeple', node: o.node }, { small: true })), { center: true, wrap: true }),
      V.button('Skip', { t: 'skip' }, { variant: 'primary', wide: true }),
      boardGrid(state, ctx, 'sm', new Set(), null),
    ], { center: true });
  },
};

function tilePreview(def, rot, size) {
  const e = edgesOf(def, rot);
  const blank = { label: '', dim: true };
  const edge = (i) => ({ emoji: GLYPH[e[i]], bg: '#1f2b45' });
  return V.grid(3, [blank, edge(0), blank, edge(3), { label: 'tile', bg: '#2a3550' }, edge(1), blank, edge(2), blank], { size, gap: 3, maxWidth: size === 'sm' ? 150 : 220 });
}
function boardGrid(state, ctx, size, legal, myColor) {
  const cells = state.board.map((t, c) => {
    if (t) {
      const e = tileEdges(t);
      const label = size === 'sm' ? e.join('') : e.map((x) => GLYPH[x]).join('');
      if (t.meeple) return { label: label + (t.meeple.feat === 'C' ? ' ♜' : t.meeple.feat === 'R' ? ' ⚑' : ' ✿'), bg: ctx.color(t.meeple.pid), textColor: '#0b0f1a', outline: c === state.placed };
      return { label, bg: e.includes('C') ? '#3a3250' : '#1f2b45', outline: c === state.placed };
    }
    if (legal.has(c)) return { label: '+', action: { t: 'place', c }, color: myColor, outline: true };
    return { label: '', dim: true };
  });
  return V.grid(SIZE, cells, { size, gap: 2, maxWidth: size === 'sm' ? 420 : 760 });
}
