import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const COLS = 6, ROWS = 4;
const CELLS = COLS * ROWS;
const PAIRS = CELLS / 2;
const FLIP_BACK_MS = 1500;
const TURN_MS = 30000;
const EMOJI = ['🍎', '🚀', '🐸', '🎸', '🌵', '🍕', '⚽', '🦊', '🎈', '🐙', '🍩', '🌙', '🦋', '🎲', '🐢', '🍓', '🎩', '🐝', '🧁', '🦄', '🎯', '🐧', '🌻', '🧩'];

const active = (p) => p.bot || p.connected !== false;

export default {
  id: 'memorymatch',
  name: 'Memory Match',
  emoji: '🧩',
  category: 'board',
  players: [1, 8],
  bots: true,
  minutes: 8,
  blurb: 'Flip two cards at a time and remember where the pairs hide.',
  howTo: ['Twenty-four cards lie face down: twelve matching pairs.', 'On your turn, tap two cards. If they match, you keep the pair and go again.', 'If they do not match, they flip back after a moment and the next player goes.', 'Most pairs when the board is cleared wins.'],

  setup(ctx) {
    const picks = ctx.rng.shuffle(EMOJI).slice(0, PAIRS);
    const cards = ctx.rng.shuffle([...picks, ...picks]);
    const pairsWon = {};
    for (const p of ctx.players) pairsWon[p.id] = 0;
    return { cards, matched: Array(CELLS).fill(null), faceUp: [], turn: 0, flipBackAt: null, turnDeadline: ctx.now + TURN_MS, pairsWon, botMemory: {}, last: null, moves: 0 };
  },
  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'flip') return;
    if (state.flipBackAt != null || state.faceUp.length >= 2) return;
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i >= CELLS) return;
    if (state.matched[i] != null || state.faceUp.includes(i)) return;
    state.faceUp.push(i);
    state.botMemory[i] = state.cards[i];
    if (state.faceUp.length < 2) return;
    state.moves++;
    const [a, b] = state.faceUp;
    if (state.cards[a] === state.cards[b]) {
      state.matched[a] = pid; state.matched[b] = pid;
      state.pairsWon[pid]++;
      state.last = { cells: [a, b], match: true };
      state.faceUp = [];
      delete state.botMemory[a]; delete state.botMemory[b];
      state.turnDeadline = ctx.now + TURN_MS;
      if (state.matched.every((m) => m != null)) finish(state, ctx);
    } else {
      state.last = { cells: [a, b], match: false };
      state.flipBackAt = ctx.now + FLIP_BACK_MS;
    }
  },
  tick(state, ctx) {
    if (state.over) return;
    if (state.flipBackAt != null) {
      if (ctx.now >= state.flipBackAt) { state.faceUp = []; state.flipBackAt = null; passTurn(state, ctx); }
      return;
    }
    const me = ctx.players[state.turn];
    if (ctx.now >= state.turnDeadline || (me && !active(me))) { state.faceUp = []; passTurn(state, ctx); }
  },
  bot(state, pid, ctx) {
    const me = ctx.players[state.turn];
    if (!me || me.id !== pid || state.flipBackAt != null || state.faceUp.length >= 2) return null;
    const hidden = [];
    for (let i = 0; i < CELLS; i++) if (state.matched[i] == null && !state.faceUp.includes(i)) hidden.push(i);
    if (!hidden.length) return null;
    const known = hidden.filter((i) => state.botMemory[i] != null);
    if (state.faceUp.length === 1) {
      const want = state.cards[state.faceUp[0]];
      const j = known.find((i) => state.botMemory[i] === want);
      if (j != null) return { t: 'flip', i: j };
    } else {
      const seen = {};
      for (const i of known) { const e = state.botMemory[i]; if (seen[e] != null) return { t: 'flip', i: seen[e] }; seen[e] = i; }
    }
    const unknown = hidden.filter((i) => state.botMemory[i] == null);
    const pool = unknown.length ? unknown : hidden;
    return { t: 'flip', i: ctx.rng.pick(pool) };
  },
  board(state, ctx) {
    return V.col([
      turnLine(state, ctx),
      grid(state, ctx, false),
      V.scores(ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.pairsWon[p.id], note: 'pairs', highlight: ctx.players[state.turn].id === p.id }))),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const myTurn = ctx.players[state.turn].id === pid && state.flipBackAt == null;
    return V.col([
      turnLine(state, ctx, pid),
      grid(state, ctx, true, myTurn ? pid : null),
      V.text(`You have ${state.pairsWon[pid]} pair${state.pairsWon[pid] === 1 ? '' : 's'}`, { center: true, muted: true }),
    ], { center: true });
  },
};

function turnLine(state, ctx, pid) {
  const p = ctx.players[state.turn];
  let text;
  if (state.flipBackAt != null) text = state.last && state.last.match ? 'A match!' : 'No match…';
  else if (pid) text = p.id === pid ? (state.faceUp.length ? 'Your turn: pick a second card' : 'Your turn: flip a card') : `Waiting for ${p.name}…`;
  else text = `${p.name}'s turn`;
  return V.row([V.players([{ name: p.name, color: p.color }]), V.text(text, { size: 'lg' }), V.timer(state.flipBackAt != null ? state.flipBackAt : state.turnDeadline)], { center: true, wrap: true });
}
function grid(state, ctx, small, actorPid) {
  const cells = [];
  for (let i = 0; i < CELLS; i++) {
    const owner = state.matched[i];
    const up = owner != null || state.faceUp.includes(i);
    const flash = state.last && state.last.cells.includes(i) && state.flipBackAt != null;
    cells.push({
      emoji: up ? state.cards[i] : '❓',
      label: '',
      bg: owner != null ? ctx.color(owner) : (flash ? '#3b2f1a' : '#1f2b45'),
      dim: owner != null || (actorPid == null && !up),
      action: actorPid && !up ? { t: 'flip', i } : undefined,
      disabled: !actorPid || up,
    });
  }
  return V.grid(COLS, cells, { size: small ? 'sm' : 'lg', gap: small ? 4 : 8 });
}
function passTurn(state, ctx) {
  const n = ctx.players.length;
  for (let k = 1; k <= n; k++) {
    const idx = (state.turn + k) % n;
    if (active(ctx.players[idx])) { state.turn = idx; break; }
  }
  state.turnDeadline = ctx.now + TURN_MS;
}
function finish(state, ctx) {
  const winners = winnersByScore(state.pairsWon);
  state.over = { winners, scores: { ...state.pairsWon }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} found ${state.pairsWon[winners[0]]} pairs in ${state.moves} turns.` };
}
