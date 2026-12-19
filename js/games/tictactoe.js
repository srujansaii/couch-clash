import { V } from '../core/view.js';

// Tic Tac Toe: best-of-five series of 3x3 rounds; loser of a round starts the next.
const TURN_MS = 45000;
const AFK_MS = 120000;
const PAUSE_MS = 3000;
const WINS_NEEDED = 3;
const MAX_ROUNDS = 9;
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const MARKS = ['✕', '◯'];

function lineWinner(cells) {
  for (const l of LINES) { const v = cells[l[0]]; if (v != null && v === cells[l[1]] && v === cells[l[2]]) return { seat: v, line: l }; }
  return null;
}
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && p.connected === false) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function seriesOver(state, ctx) {
  const [a, b] = state.wins;
  if (a >= WINS_NEEDED || b >= WINS_NEEDED || state.round >= MAX_ROUNDS) {
    const winners = a === b ? [] : [ctx.players[a > b ? 0 : 1].id];
    state.over = {
      winners,
      scores: { [ctx.players[0].id]: a, [ctx.players[1].id]: b },
      summary: winners.length ? `${ctx.name(winners[0])} takes the series ${Math.max(a, b)}–${Math.min(a, b)}${state.draws ? ` with ${state.draws} drawn round${state.draws > 1 ? 's' : ''}` : ''}.` : `All square at ${a}–${b} after ${state.round} rounds.`,
    };
    return true;
  }
  return false;
}
function nextRound(state, ctx) {
  state.round++;
  state.cells = Array(9).fill(null);
  state.turn = state.starter;
  state.phase = 'play';
  state.result = null;
  startTurn(state, ctx);
}

export default {
  id: 'tictactoe',
  name: 'Tic Tac Toe',
  emoji: '❌⭕',
  category: 'board',
  players: [2, 2],
  bots: true,
  minutes: 4,
  blurb: 'The schoolyard classic, played as a best-of-five series.',
  howTo: [
    'Take turns marking a square on the 3x3 board. Three of your marks in a row (any direction) wins the round.',
    'Whoever loses a round starts the next one. A drawn round counts for nobody.',
    'First to three round wins takes the series. After nine rounds the leader wins, or the series is drawn.',
  ],

  setup(ctx) {
    const starter = ctx.rng.int(2);
    const s = { cells: Array(9).fill(null), turn: starter, starter, round: 1, wins: [0, 0], draws: 0, phase: 'play', result: null, turnStart: ctx.now, deadline: ctx.now + TURN_MS };
    return s;
  },

  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'play' || !action || typeof action !== 'object' || action.t !== 'mark') return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i > 8 || state.cells[i] != null) return;
    state.cells[i] = state.turn;
    const w = lineWinner(state.cells);
    if (w) {
      state.wins[w.seat]++;
      state.result = { seat: w.seat, line: w.line };
      state.starter = 1 - w.seat;
    } else if (state.cells.every((c) => c != null)) {
      state.draws++;
      state.result = { seat: null, line: null };
      state.starter = 1 - state.starter;
    } else {
      state.turn = 1 - state.turn;
      startTurn(state, ctx);
      return;
    }
    if (seriesOver(state, ctx)) return;
    state.phase = 'pause';
    state.deadline = ctx.now + PAUSE_MS;
  },

  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'pause') { if (ctx.now >= state.deadline) nextRound(state, ctx); return; }
    const me = ctx.players[state.turn];
    if (me && afkDue(state, me.id, ctx)) {
      const a = this.bot(state, me.id, ctx);
      if (a) this.act(state, me.id, a, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over || state.phase !== 'play') return null;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return null;
    const free = [];
    state.cells.forEach((c, i) => { if (c == null) free.push(i); });
    if (!free.length) return null;
    const completes = (seat) => free.filter((i) => { const b = state.cells.slice(); b[i] = seat; return !!lineWinner(b); });
    let pool = completes(state.turn);
    if (!pool.length) pool = completes(1 - state.turn);
    if (!pool.length && free.includes(4)) pool = [4];
    if (!pool.length) pool = free.filter((i) => [0, 2, 6, 8].includes(i));
    if (!pool.length) pool = free;
    return { t: 'mark', i: ctx.rng.pick(pool) };
  },

  board(state, ctx) {
    const me = ctx.players[state.turn];
    return V.col([
      V.row([V.badge(`Round ${state.round}`), V.text('First to 3 wins', { muted: true, size: 'sm' })], { center: true }),
      boardGrid(state, ctx, null, 'lg'),
      statusLine(state, ctx),
      V.scores(ctx.players.map((p, i) => ({ name: `${MARKS[i]} ${p.name}`, color: p.color, score: state.wins[i], note: 'wins', highlight: state.phase === 'play' && state.turn === i }))),
      state.draws ? V.text(`${state.draws} drawn round${state.draws > 1 ? 's' : ''}`, { muted: true, size: 'sm' }) : null,
      state.phase === 'play' ? V.text(`${me.name} to move`, { muted: true, size: 'sm' }) : null,
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const mySeat = ctx.players.findIndex((p) => p.id === pid);
    const me = ctx.players[state.turn];
    const other = ctx.players.find((p) => p.id !== pid);
    const myTurn = state.phase === 'play' && me.id === pid;
    let prompt;
    if (state.phase === 'pause') {
      const r = state.result;
      prompt = r.seat == null ? 'Round drawn. Next round coming up…' : (r.seat === mySeat ? 'You won the round!' : `${other.name} won the round.`);
    } else prompt = myTurn ? `Your turn: place your ${MARKS[mySeat]}` : `Waiting for ${other.name}…`;
    return V.col([
      V.text(prompt, { size: 'lg', center: true, bold: true }),
      V.row([V.badge(`Round ${state.round}`), V.badge(`You ${state.wins[mySeat]} – ${state.wins[1 - mySeat]} ${other.name}`, 'gray'), V.timer(state.deadline, { label: state.phase === 'pause' ? 'next round' : undefined })], { center: true, wrap: true }),
      boardGrid(state, ctx, myTurn ? pid : null, 'lg'),
    ], { center: true });
  },
};

function statusLine(state, ctx) {
  if (state.phase === 'pause') {
    const r = state.result;
    return V.col([
      V.text(r.seat == null ? 'Round drawn' : `${ctx.players[r.seat].name} wins the round!`, { size: 'xl', center: true, color: r.seat == null ? undefined : ctx.players[r.seat].color }),
      V.timer(state.deadline, { label: 'next round' }),
    ], { center: true });
  }
  const me = ctx.players[state.turn];
  return V.row([V.players([{ name: me.name, color: me.color }]), V.text(`${me.name}'s turn`, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true });
}
function boardGrid(state, ctx, tapperPid, size) {
  const winLine = state.result && state.result.line ? new Set(state.result.line) : new Set();
  const cells = state.cells.map((v, i) => {
    if (v != null) return { label: MARKS[v], bg: '#1f2b45', textColor: ctx.players[v].color, outline: winLine.has(i) };
    if (tapperPid) return { label: '', bg: '#2a3550', action: { t: 'mark', i }, color: ctx.color(tapperPid) };
    return { label: '', bg: '#1f2b45', dim: true };
  });
  return V.grid(3, cells, { size, gap: 6, maxWidth: 360 });
}
