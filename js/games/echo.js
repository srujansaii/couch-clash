import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 10;
const START_LEN = 3;
const MAX_LEN = 12;
const STEP_MS = 700;       // one tile per 700 ms
const LIT_MS = 500;        // lit for 500 ms, then a 200 ms gap
const LEAD_IN_MS = 1000;   // pause before the first tile
const REVEAL_MS = 3000;
const FASTEST_BONUS = 50;

const DIM = ['#7a1f1f', '#1f3a7a', '#1f6b35', '#7a6a1f'];
const LIT = ['red', 'blue', 'green', 'yellow'];
const NAMES = ['red', 'blue', 'green', 'yellow'];

const mustAct = (p) => p.bot || p.connected !== false;
const roundLen = (round) => Math.min(MAX_LEN, START_LEN + round);
const inputMs = (len) => 20000 + 2000 * len;

export default {
  id: 'echo',
  name: 'Echo',
  emoji: '🔁',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 6,
  blurb: 'Watch the tiles light up, then tap the same sequence back. It gets longer every round.',
  howTo: [
    'Four coloured tiles on the TV light up one after another. Memorise the order.',
    'When the sequence ends, tap the tiles on your phone in the same order.',
    'One wrong tap and you are out for the round. Finishing scores 10 points per tile, plus 50 for the fastest.',
    'The sequence starts at 3 tiles and grows by one each round, up to 12. Ten rounds, highest total wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const state = { round: 0, scores, phase: 'show', seq: [], showStart: 0, lit: -1, shown: 0, inputStart: 0, deadline: 0, progress: {}, done: {}, gained: {}, fastest: null, botPlan: {} };
    startRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'tile' || state.phase !== 'input') return;
    if (state.done[pid] || !ctx.player(pid)) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i > 3) return;
    const at = state.progress[pid] || 0;
    if (state.seq[at] === i) {
      state.progress[pid] = at + 1;
      if (at + 1 >= state.seq.length) {
        state.done[pid] = { ok: true, at: ctx.now };
        if (state.fastest == null) state.fastest = pid;
      }
    } else {
      state.done[pid] = { ok: false, at: ctx.now, step: at };
    }
    if (ctx.players.every((p) => state.done[p.id] || !mustAct(p))) endRound(state, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'show') {
      const elapsed = ctx.now - state.showStart - LEAD_IN_MS;
      if (elapsed < 0) { state.lit = -1; state.shown = 0; return; }
      const step = Math.floor(elapsed / STEP_MS);
      if (step >= state.seq.length) { beginInput(state, ctx); return; }
      state.lit = (elapsed % STEP_MS) < LIT_MS ? step : -1;
      state.shown = step + 1;
      return;
    }
    if (ctx.now < state.deadline) return;
    if (state.phase === 'input') endRound(state, ctx);
    else nextRound(state, ctx);
  },

  bot(state, pid, ctx) {
    if (state.over || state.phase !== 'input' || state.done[pid]) return null;
    const plan = state.botPlan[pid];
    if (!plan || ctx.now < plan.at) return null;
    const at = state.progress[pid] || 0;
    if (plan.failAt != null && at >= plan.failAt) return { t: 'tile', i: (state.seq[at] + 1 + ctx.rng.int(3)) % 4 };
    return { t: 'tile', i: state.seq[at] };
  },

  board(state, ctx) {
    const len = state.seq.length;
    if (state.phase === 'show') {
      return V.col([
        V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.badge(`${len} tiles`, 'gray')], { center: true }),
        V.text('Watch closely…', { size: 'lg', center: true, bold: true }),
        tileGrid(state.lit, null, 'lg'),
        V.text(`${state.shown} of ${len}`, { muted: true, center: true }),
      ], { center: true });
    }
    if (state.phase === 'input') {
      const finished = ctx.players.filter((p) => state.done[p.id]);
      return V.col([
        V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.badge(`${len} tiles`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
        V.text('Repeat the sequence on your phone', { size: 'lg', center: true, bold: true }),
        tileGrid(-1, null, 'lg'),
        V.players(finished.map((p) => ({ name: p.name, color: p.color, status: state.done[p.id].ok ? 'done ✓' : 'out ✗' }))),
        V.text(`${finished.length} of ${ctx.players.length} finished`, { muted: true, center: true, size: 'sm' }),
      ], { center: true });
    }
    return V.col([
      V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(`The sequence was: ${state.seq.map((i) => NAMES[i]).join(' → ')}`, { center: true, muted: true, size: 'sm' }),
      V.scores(scoreRows(state, ctx)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const len = state.seq.length;
    const top = V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'show') {
      return V.col([
        top,
        V.text('Watch the TV and memorise the order', { size: 'lg', center: true, bold: true }),
        tileGrid(state.lit, null, 'md'),
        V.text(`${len} tiles this round`, { muted: true, center: true, size: 'sm' }),
      ], { center: true });
    }
    if (state.phase === 'input') {
      const mine = state.done[pid];
      const prog = state.progress[pid] || 0;
      let say;
      if (!mine) say = `Tap the sequence: ${prog} of ${len} done`;
      else if (mine.ok) say = '✓ Sequence complete! Waiting for the others…';
      else say = `✗ Wrong tile at step ${mine.step + 1}. Out this round.`;
      return V.col([
        V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true }),
        V.text(say, { size: 'lg', center: true, bold: !mine, color: mine ? (mine.ok ? 'green' : 'red') : undefined }),
        V.progress(Math.min(prog, len), len),
        tileGrid(-1, mine ? null : (i) => ({ t: 'tile', i }), 'lg'),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    const mine = state.done[pid];
    return V.col([
      V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(g ? `✓ +${g}${pid === state.fastest ? ' (fastest!)' : ''}` : (mine ? '✗ Wrong tile' : '⏰ Ran out of time'), { size: 'xl', center: true, color: g ? 'green' : 'red' }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function tileGrid(lit, actionFor, size) {
  return V.grid(2, [0, 1, 2, 3].map((i) => ({
    label: ' ',
    bg: lit === i ? LIT[i] : DIM[i],
    outline: lit === i,
    action: actionFor ? actionFor(i) : undefined,
  })), { size, gap: 10 });
}
function startRound(state, ctx) {
  const len = roundLen(state.round);
  state.seq = Array.from({ length: len }, () => ctx.rng.int(4));
  state.phase = 'show';
  state.showStart = ctx.now;
  state.lit = -1;
  state.shown = 0;
  state.progress = {};
  state.done = {};
  state.gained = {};
  state.fastest = null;
  state.botPlan = {};
  state.deadline = ctx.now + LEAD_IN_MS + STEP_MS * len + inputMs(len); // safety net; beginInput resets it
}
function beginInput(state, ctx) {
  state.phase = 'input';
  state.lit = -1;
  state.inputStart = ctx.now;
  state.deadline = ctx.now + inputMs(state.seq.length);
  for (const p of ctx.players) {
    if (!p.bot) continue;
    // ~60% of bots get the whole thing right; the rest slip somewhere along the way
    const ok = ctx.rng.chance(0.6);
    state.botPlan[p.id] = { at: ctx.now + 1200 + ctx.rng.int(2500), failAt: ok ? null : ctx.rng.int(state.seq.length) };
  }
}
function endRound(state, ctx) {
  state.gained = {};
  const len = state.seq.length;
  for (const p of ctx.players) {
    const d = state.done[p.id];
    if (d && d.ok) {
      const pts = len * 10 + (p.id === state.fastest ? FASTEST_BONUS : 0);
      state.gained[p.id] = pts;
      state.scores[p.id] += pts;
    }
  }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function nextRound(state, ctx) {
  if (state.round + 1 >= ROUNDS) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} had the sharpest memory with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.round++;
  startRound(state, ctx);
}
function scoreRows(state, ctx) {
  return ctx.players.map((p) => {
    const d = state.done[p.id];
    const note = d ? (d.ok ? `+${state.gained[p.id]}${p.id === state.fastest ? ' fastest' : ''}` : `✗ at step ${d.step + 1}`) : 'out of time';
    return { name: p.name, color: p.color, score: state.scores[p.id], note, highlight: !!state.gained[p.id] };
  }).sort((a, b) => b.score - a.score);
}
