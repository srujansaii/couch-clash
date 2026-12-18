import { V } from '../core/view.js';

// Flip Disc: outflank enemy discs on an 8x8 board to flip them; most discs wins.
const N = 8;
const TURN_MS = 45000;
const AFK_MS = 120000;
const DIRS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
const CORNERS = [0, N - 1, N * (N - 1), N * N - 1];
// X-squares: the diagonal neighbour of each corner (bad while the corner is empty).
const X_OF = { [N + 1]: 0, [2 * N - 2]: N - 1, [N * (N - 2) + 1]: N * (N - 1), [N * (N - 1) - 2]: N * N - 1 };

function flipsFor(board, idx, me) {
  if (board[idx] != null) return [];
  const r0 = Math.floor(idx / N), c0 = idx % N, out = [];
  for (const [dr, dc] of DIRS) {
    const line = [];
    let r = r0 + dr, c = c0 + dc;
    while (r >= 0 && r < N && c >= 0 && c < N && board[r * N + c] === 1 - me) { line.push(r * N + c); r += dr; c += dc; }
    if (line.length && r >= 0 && r < N && c >= 0 && c < N && board[r * N + c] === me) out.push(...line);
  }
  return out;
}
function legalMoves(board, me) {
  const moves = {};
  for (let i = 0; i < N * N; i++) { const f = flipsFor(board, i, me); if (f.length) moves[i] = f; }
  return moves;
}
function counts(board) {
  const c = [0, 0];
  for (const v of board) if (v != null) c[v]++;
  return c;
}
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && p.connected === false) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function finish(state, ctx) {
  const c = counts(state.board);
  const winners = c[0] === c[1] ? [] : [ctx.players[c[0] > c[1] ? 0 : 1].id];
  state.over = { winners, scores: { [ctx.players[0].id]: c[0], [ctx.players[1].id]: c[1] }, summary: winners.length ? `${ctx.name(winners[0])} wins ${Math.max(c[0], c[1])} discs to ${Math.min(c[0], c[1])}.` : `Dead heat: ${c[0]} discs each.` };
}
// Hand the turn to the next player who can move; auto-pass or end as needed.
function advance(state, ctx) {
  const next = 1 - state.turn;
  state.pass = null;
  if (Object.keys(legalMoves(state.board, next)).length) { state.turn = next; startTurn(state, ctx); return; }
  if (Object.keys(legalMoves(state.board, state.turn)).length) {
    state.pass = ctx.players[next].id; // same player moves again
    startTurn(state, ctx);
    return;
  }
  finish(state, ctx);
}

export default {
  id: 'flipdisc',
  name: 'Flip Disc',
  emoji: '⚫',
  category: 'board',
  players: [2, 2],
  bots: true,
  minutes: 10,
  blurb: 'Trap enemy discs between yours to flip them. Own the most discs when the board is full.',
  howTo: [
    'Place a disc so that one or more enemy discs sit in a straight line between it and another disc of yours. Every trapped disc flips to your colour.',
    'You must flip at least one disc each turn. If you have no such move, your turn is skipped automatically.',
    'The game ends when the board is full or neither player can move. The player with more discs wins.',
    'Legal squares are outlined on your phone. Corners are gold: once taken they can never be flipped.',
  ],

  setup(ctx) {
    const board = Array(N * N).fill(null);
    board[27] = 1; board[28] = 0; board[35] = 0; board[36] = 1;
    return { board, turn: 0, turnStart: ctx.now, deadline: ctx.now + TURN_MS, last: null, pass: null, moves: 0 };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object' || action.t !== 'place') return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    const idx = Number(action.i);
    if (!Number.isInteger(idx) || idx < 0 || idx >= N * N) return;
    const flips = flipsFor(state.board, idx, state.turn);
    if (!flips.length) return;
    state.board[idx] = state.turn;
    for (const f of flips) state.board[f] = state.turn;
    state.last = { idx, flipped: flips };
    state.moves++;
    if (state.board.every((v) => v != null)) { finish(state, ctx); return; }
    advance(state, ctx);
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
    const moves = legalMoves(state.board, state.turn);
    const idxs = Object.keys(moves).map(Number);
    if (!idxs.length) return null;
    const score = (i) => {
      let s = moves[i].length;
      if (CORNERS.includes(i)) s += 100;
      else if (X_OF[i] != null && state.board[X_OF[i]] == null) s -= 50;
      else {
        const r = Math.floor(i / N), c = i % N;
        if (r === 0 || r === N - 1 || c === 0 || c === N - 1) s += 5; // edges are sturdy
      }
      return s + ctx.rng.int(2);
    };
    let best = idxs[0], bs = -Infinity;
    for (const i of idxs) { const s = score(i); if (s > bs) { bs = s; best = i; } }
    return { t: 'place', i: best };
  },

  board(state, ctx) {
    const me = ctx.players[state.turn];
    return V.col([
      countsRow(state, ctx),
      boardGrid(state, ctx, null, 'lg'),
      state.pass ? V.text(`${ctx.name(state.pass)} has no legal move and passes.`, { color: 'orange', center: true }) : null,
      V.row([V.players([{ name: me.name, color: me.color }]), V.text(`${me.name}'s turn`, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true }),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = ctx.players[state.turn];
    const myTurn = me.id === pid;
    const other = ctx.players.find((p) => p.id !== pid);
    return V.col([
      V.text(myTurn ? 'Your turn: tap an outlined square' : `Waiting for ${other.name}…`, { size: 'lg', center: true, bold: true }),
      state.pass ? V.text(state.pass === pid ? 'You had no legal move, so you pass.' : `${ctx.name(state.pass)} has no moves and passes.`, { color: 'orange', center: true, size: 'sm' }) : null,
      V.row([countsRow(state, ctx), V.timer(state.deadline)], { center: true, wrap: true }),
      boardGrid(state, ctx, myTurn ? pid : null, 'md'),
    ], { center: true });
  },
};

function countsRow(state, ctx) {
  const c = counts(state.board);
  return V.row(ctx.players.map((p, i) => V.badge(`${p.name}: ${c[i]}`, p.color)), { center: true, gap: 8 });
}
function boardGrid(state, ctx, tapperPid, size) {
  const legal = tapperPid ? legalMoves(state.board, state.turn) : {};
  const flipped = state.last ? new Set(state.last.flipped) : new Set();
  const cells = [];
  for (let i = 0; i < N * N; i++) {
    const v = state.board[i];
    if (v != null) cells.push({ label: '', round: true, bg: ctx.players[v].color, outline: !!(state.last && (state.last.idx === i || flipped.has(i))) });
    else if (legal[i]) cells.push({ label: '', bg: '#2a3550', outline: true, action: { t: 'place', i }, color: ctx.color(tapperPid) });
    else cells.push({ label: '', bg: '#1f2b45', dim: true });
  }
  return V.grid(N, cells, { size, gap: 3 });
}
