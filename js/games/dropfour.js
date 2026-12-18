import { V } from '../core/view.js';

const COLS = 7, ROWS = 6;

function winner(board) {
  const at = (c, r) => (c < 0 || c >= COLS || r < 0 || r >= ROWS) ? null : board[c][r];
  for (let c = 0; c < COLS; c++) for (let r = 0; r < ROWS; r++) {
    const v = at(c, r); if (!v) continue;
    for (const [dc, dr] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const cells = [[c, r]];
      for (let k = 1; k < 4; k++) { if (at(c + dc * k, r + dr * k) === v) cells.push([c + dc * k, r + dr * k]); else break; }
      if (cells.length === 4) return { pid: v, cells };
    }
  }
  return null;
}
function drop(board, col, pid) {
  const r = board[col].length;
  if (r >= ROWS) return -1;
  board[col].push(pid);
  return r;
}
function legal(board) { const out = []; for (let c = 0; c < COLS; c++) if (board[c].length < ROWS) out.push(c); return out; }

export default {
  id: 'dropfour',
  name: 'Drop Four',
  emoji: '🔴',
  category: 'board',
  players: [2, 2],
  bots: true,
  minutes: 5,
  blurb: 'Drop discs, line up four in a row before your rival does.',
  howTo: ['Take turns dropping a disc into one of seven columns. It falls to the lowest empty spot.', 'First to connect four of their discs in a line (across, down or diagonal) wins.', 'If the board fills up with no line, it is a draw.', 'Tap a column on your phone when it is your turn.'],

  setup(ctx) {
    return { board: Array.from({ length: COLS }, () => []), turn: 0, last: null, win: null, moves: 0 };
  },
  act(state, pid, action, ctx) {
    if (state.over) return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    if (action.t !== 'drop') return;
    const col = Number(action.col);
    if (!Number.isInteger(col) || col < 0 || col >= COLS) return;
    const r = drop(state.board, col, pid);
    if (r < 0) return;
    state.last = [col, r];
    state.moves++;
    const w = winner(state.board);
    if (w) { state.win = w; state.over = { winners: [w.pid], summary: `${ctx.name(w.pid)} connected four in ${Math.ceil(state.moves / 2)} moves.` }; return; }
    if (state.moves >= COLS * ROWS) { state.over = { winners: [], summary: 'The board is full. It\'s a draw!' }; return; }
    state.turn = 1 - state.turn;
  },
  bot(state, pid, ctx) {
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return null;
    const opp = ctx.players[1 - state.turn].id;
    const cols = legal(state.board);
    const tryWin = (who) => {
      for (const c of cols) { const b = state.board.map((x) => x.slice()); drop(b, c, who); if (winner(b)) return c; }
      return null;
    };
    let col = tryWin(pid);
    if (col == null) col = tryWin(opp);
    if (col == null) {
      // avoid giving the opponent a win on top of our move
      const safe = cols.filter((c) => { const b = state.board.map((x) => x.slice()); drop(b, c, pid); if (b[c].length >= ROWS) return true; drop(b, c, opp); return !winner(b); });
      const pool = safe.length ? safe : cols;
      const weights = pool.map((c) => 4 - Math.abs(c - 3) + ctx.rng.int(2));
      let best = pool[0], bw = -1;
      pool.forEach((c, i) => { if (weights[i] > bw) { bw = weights[i]; best = c; } });
      col = best;
    }
    return { t: 'drop', col };
  },
  board(state, ctx) {
    return V.col([
      gridView(state, ctx, false),
      turnLine(state, ctx),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const myTurn = ctx.players[state.turn].id === pid;
    return V.col([
      turnLine(state, ctx, pid),
      myTurn ? V.grid(COLS, Array.from({ length: COLS }, (_, c) => ({ label: '▼', action: { t: 'drop', col: c }, disabled: state.board[c].length >= ROWS, color: ctx.color(pid) })), { size: 'sm', gap: 4 }) : null,
      gridView(state, ctx, true),
    ], { center: true });
  },
};

function turnLine(state, ctx, pid) {
  const p = ctx.players[state.turn];
  const text = pid ? (p.id === pid ? 'Your turn: pick a column' : `${p.name} is thinking…`) : `${p.name}'s turn`;
  return V.row([V.players([{ name: p.name, color: p.color }]), V.text(text, { size: 'lg' })], { center: true, wrap: true });
}
function gridView(state, ctx, small) {
  const cells = [];
  const winCells = state.win ? new Set(state.win.cells.map(([c, r]) => c + ',' + r)) : null;
  for (let r = ROWS - 1; r >= 0; r--) for (let c = 0; c < COLS; c++) {
    const who = state.board[c][r];
    const isLast = state.last && state.last[0] === c && state.last[1] === r;
    cells.push({ round: true, bg: who ? ctx.color(who) : '#1f2b45', outline: !!(isLast || (winCells && winCells.has(c + ',' + r))), label: '' });
  }
  return V.grid(COLS, cells, { size: small ? 'sm' : 'lg', gap: small ? 4 : 8 });
}
