import { V } from '../core/view.js';

// Draughts: 8x8 checkers with mandatory captures, multi-jumps and one-step kings.
const N = 8;
const TURN_MS = 45000;
const AFK_MS = 120000;
const QUIET_LIMIT = 60;   // plies without a capture -> draw
const PLY_CAP = 600;      // absolute safety cap
const DARK = '#1f2b45', LIGHT = '#3a4660', TARGET = '#2a3550';

const isDark = (r, c) => (r + c) % 2 === 1;
const inside = (r, c) => r >= 0 && r < N && c >= 0 && c < N;
const forwardOf = (seat) => (seat === 0 ? 1 : -1);

function pieceMoves(board, idx) {
  const pc = board[idx];
  const r0 = Math.floor(idx / N), c0 = idx % N;
  const dirs = pc.k ? [[1, -1], [1, 1], [-1, -1], [-1, 1]] : [[forwardOf(pc.p), -1], [forwardOf(pc.p), 1]];
  const simple = [], jumps = [];
  for (const [dr, dc] of dirs) {
    const r1 = r0 + dr, c1 = c0 + dc;
    if (!inside(r1, c1)) continue;
    const mid = board[r1 * N + c1];
    if (mid == null) { simple.push({ from: idx, to: r1 * N + c1 }); continue; }
    if (mid.p === pc.p) continue;
    const r2 = r1 + dr, c2 = c1 + dc;
    if (inside(r2, c2) && board[r2 * N + c2] == null) jumps.push({ from: idx, to: r2 * N + c2, over: r1 * N + c1 });
  }
  return { simple, jumps };
}
// Every legal move for `seat`. With a chain lock only that piece's jumps count.
function legalMoves(board, seat, chain) {
  if (chain != null) return board[chain] ? pieceMoves(board, chain).jumps : [];
  const jumps = [], simple = [];
  for (let i = 0; i < N * N; i++) {
    const pc = board[i];
    if (!pc || pc.p !== seat) continue;
    const m = pieceMoves(board, i);
    jumps.push(...m.jumps); simple.push(...m.simple);
  }
  return jumps.length ? jumps : simple;
}
function applyMove(board, m) {
  const pc = board[m.from];
  board[m.to] = pc; board[m.from] = null;
  if (m.over != null) board[m.over] = null;
  const r = Math.floor(m.to / N);
  const promoted = !pc.k && ((pc.p === 0 && r === N - 1) || (pc.p === 1 && r === 0));
  if (promoted) board[m.to] = { p: pc.p, k: true };
  return promoted;
}
function countPieces(board, seat) { let n = 0; for (const pc of board) if (pc && pc.p === seat) n++; return n; }
// Best-case number of captures a jump sequence can reach (greedy depth search).
function chainValue(board, m) {
  const b = board.slice();
  const promoted = applyMove(b, m);
  if (m.over == null) return 0;
  if (promoted) return 1;
  let best = 0;
  for (const nm of pieceMoves(b, m.to).jumps) best = Math.max(best, chainValue(b, nm));
  return 1 + best;
}
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && p.connected === false) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function endTurn(state, ctx) {
  state.chain = null; state.sel = null;
  const next = 1 - state.turn;
  const nextPid = ctx.players[next].id, mePid = ctx.players[state.turn].id;
  if (countPieces(state.board, next) === 0) { state.over = { winners: [mePid], summary: `${ctx.name(mePid)} captured every piece.` }; return; }
  if (!legalMoves(state.board, next, null).length) { state.over = { winners: [mePid], summary: `${ctx.name(nextPid)} has no legal move. ${ctx.name(mePid)} wins.` }; return; }
  if (state.quiet >= QUIET_LIMIT) { state.over = { winners: [], summary: `${QUIET_LIMIT} moves without a capture. It's a draw.` }; return; }
  if (state.plies >= PLY_CAP) {
    const a = countPieces(state.board, 0), b = countPieces(state.board, 1);
    const winners = a === b ? [] : [ctx.players[a > b ? 0 : 1].id];
    state.over = { winners, summary: winners.length ? `Long game: ${ctx.name(winners[0])} wins on pieces left.` : 'Long game with no winner: draw.' };
    return;
  }
  state.turn = next;
  startTurn(state, ctx);
}

export default {
  id: 'draughts',
  name: 'Draughts',
  emoji: '🔴⚪',
  category: 'board',
  players: [2, 2],
  bots: true,
  minutes: 12,
  blurb: 'Classic checkers: jump to capture, capture when you can, crown your men into kings.',
  howTo: [
    'Men slide one square diagonally forward. Capture an enemy piece by jumping over it onto the empty square beyond.',
    'If a capture is available you must take one. After a jump, if the same piece can jump again you keep going with it.',
    'A man that reaches the far row is crowned a king and may move and capture backwards too (one square at a time).',
    'Win by removing all enemy pieces or leaving your opponent with no legal move. 60 moves without a capture is a draw.',
    'On your phone, tap one of your pieces to see where it can go, then tap the destination.',
  ],

  setup(ctx) {
    const board = Array(N * N).fill(null);
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (!isDark(r, c)) continue;
      if (r < 3) board[r * N + c] = { p: 0, k: false };
      else if (r > 4) board[r * N + c] = { p: 1, k: false };
    }
    return { board, turn: 0, chain: null, sel: null, quiet: 0, plies: 0, last: null, turnStart: ctx.now, deadline: ctx.now + TURN_MS };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    const moves = legalMoves(state.board, state.turn, state.chain);
    if (action.t === 'sel') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= N * N) return;
      if (state.chain != null) return; // locked onto the jumping piece
      if (!moves.some((m) => m.from === i)) return;
      state.sel = state.sel === i ? null : i;
      return;
    }
    if (action.t !== 'mv') return;
    const from = Number(action.from), to = Number(action.to);
    if (!Number.isInteger(from) || !Number.isInteger(to)) return;
    const m = moves.find((x) => x.from === from && x.to === to);
    if (!m) return;
    const promoted = applyMove(state.board, m);
    state.plies++;
    state.last = { from, to, over: m.over ?? null };
    if (m.over != null) {
      state.quiet = 0;
      if (!promoted && pieceMoves(state.board, to).jumps.length) {
        state.chain = to; state.sel = to;
        startTurn(state, ctx);
        return;
      }
    } else state.quiet++;
    endTurn(state, ctx);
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
    const moves = legalMoves(state.board, state.turn, state.chain);
    if (!moves.length) return null;
    let pool;
    if (moves[0].over != null) {
      let best = -1; const scored = moves.map((m) => ({ m, v: chainValue(state.board, m) }));
      for (const s of scored) best = Math.max(best, s.v);
      pool = scored.filter((s) => s.v === best).map((s) => s.m);
    } else {
      const promo = moves.filter((m) => { const b = state.board.slice(); return applyMove(b, m); });
      const safe = moves.filter((m) => {
        const b = state.board.slice(); applyMove(b, m);
        return !legalMoves(b, 1 - state.turn, null).some((em) => em.over != null);
      });
      pool = promo.length ? promo : (safe.length ? safe : moves);
    }
    const m = ctx.rng.pick(pool);
    return { t: 'mv', from: m.from, to: m.to };
  },

  board(state, ctx) {
    const me = ctx.players[state.turn];
    return V.col([
      V.row(ctx.players.map((p, i) => V.badge(`${p.name}: ${countPieces(state.board, i)} pieces`, p.color)), { center: true, gap: 8 }),
      boardGrid(state, ctx, null, 'lg'),
      V.row([V.players([{ name: me.name, color: me.color }]), V.text(state.chain != null ? `${me.name} keeps jumping…` : `${me.name}'s turn`, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true }),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = ctx.players[state.turn];
    const myTurn = me.id === pid;
    const other = ctx.players.find((p) => p.id !== pid);
    const mySeat = Math.max(0, ctx.players.findIndex((p) => p.id === pid));
    const moves = myTurn ? legalMoves(state.board, state.turn, state.chain) : [];
    const mustCapture = myTurn && moves.length && moves[0].over != null;
    let prompt;
    if (!myTurn) prompt = `Waiting for ${other.name}…`;
    else if (state.chain != null) prompt = 'Your turn: keep jumping with the same piece';
    else if (state.sel != null) prompt = 'Your turn: tap a destination (or tap the piece again to cancel)';
    else prompt = 'Your turn: tap one of your pieces';
    return V.col([
      V.text(prompt, { size: 'lg', center: true, bold: true }),
      V.row([
        mustCapture ? V.badge('Capture required', 'orange') : null,
        V.timer(state.deadline),
        V.badge(`${countPieces(state.board, mySeat)} vs ${countPieces(state.board, 1 - mySeat)}`, 'gray'),
      ], { center: true, wrap: true }),
      boardGrid(state, ctx, myTurn ? { pid, moves } : null, 'md'),
    ], { center: true });
  },
};

function boardGrid(state, ctx, tap, size) {
  const sel = state.sel;
  const dests = tap && sel != null ? tap.moves.filter((m) => m.from === sel) : [];
  const movable = tap ? new Set(tap.moves.map((m) => m.from)) : new Set();
  const last = state.last;
  const cells = [];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const i = r * N + c;
    if (!isDark(r, c)) { cells.push({ label: '', bg: LIGHT, dim: true }); continue; }
    const pc = state.board[i];
    if (pc) {
      const cell = { label: pc.k ? '♛' : '', round: true, bg: ctx.players[pc.p].color, textColor: '#0b0f1a', outline: sel === i || !!(last && last.to === i) };
      if (tap && movable.has(i) && state.chain == null) cell.action = { t: 'sel', i };
      cells.push(cell);
      continue;
    }
    const d = dests.find((m) => m.to === i);
    if (d) cells.push({ label: '•', bg: TARGET, outline: true, textColor: '#fff', action: { t: 'mv', from: sel, to: i } });
    else cells.push({ label: '', bg: DARK, outline: !!(last && (last.from === i || last.over === i)) });
  }
  return V.grid(N, cells, { size, gap: 2 });
}
