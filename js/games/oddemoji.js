import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 10;
const ANSWER_MS = 20000;
const REVEAL_MS = 3000;
const FIRST_PTS = 300;
const SPEED_BONUS = 200;
const OTHER_PTS = 100;

const PAIRS = [
  ['😀', '😃'], ['🐶', '🐺'], ['🍎', '🍅'], ['🔵', '🟣'], ['⭐', '🌟'],
  ['🙂', '🙃'], ['🐢', '🐊'], ['🍩', '🥯'], ['⬛', '◼️'], ['🟩', '🟢'],
  ['🐱', '🐯'], ['🍋', '🍈'], ['🌝', '🌚'], ['🦆', '🐤'], ['🧁', '🍰'],
  ['🐭', '🐹'], ['🌲', '🌳'], ['🍊', '🥭'], ['🔶', '🔸'], ['😺', '😸'],
];

const mustAct = (p) => p.bot || p.connected !== false;
const gridSize = (round) => (round < 3 ? 5 : round < 7 ? 6 : 7);

export default {
  id: 'oddemoji',
  name: 'Odd Emoji',
  emoji: '👀',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 5,
  blurb: 'A wall of identical emoji with one impostor. Spot it and tap it before anyone else.',
  howTo: [
    'The TV fills a grid with one emoji. Exactly one cell is a lookalike that does not match.',
    'Your phone shows the same grid. Tap the odd one out.',
    'First correct tap scores 300 plus a speed bonus; later correct taps score 100.',
    'A wrong tap locks you out of the round. The grid grows from 5×5 to 7×7 over ten rounds.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const order = ctx.rng.shuffle(PAIRS.map((_, i) => i));
    const state = { round: 0, scores, phase: 'answer', order, base: '', odd: '', n: 5, oddIdx: 0, startedAt: 0, deadline: 0, taps: {}, gained: {}, firstPid: null, botAt: {} };
    startRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'pick' || state.phase !== 'answer') return;
    if (state.taps[pid] || !ctx.player(pid)) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i >= state.n * state.n) return;
    const ok = i === state.oddIdx;
    let points = 0;
    if (ok) {
      if (state.firstPid == null) {
        state.firstPid = pid;
        const elapsed = Math.max(0, ctx.now - state.startedAt);
        points = FIRST_PTS + Math.round(SPEED_BONUS * Math.max(0, 1 - elapsed / ANSWER_MS) / 10) * 10;
      } else points = OTHER_PTS;
    }
    state.taps[pid] = { i, ok, points, at: ctx.now };
    if (ctx.players.every((p) => state.taps[p.id] || !mustAct(p))) endRound(state, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now < state.deadline) return;
    if (state.phase === 'answer') endRound(state, ctx);
    else nextRound(state, ctx);
  },

  bot(state, pid, ctx) {
    if (state.over || state.phase !== 'answer' || state.taps[pid]) return null;
    const at = state.botAt[pid];
    if (at == null || ctx.now < at) return null;
    if (ctx.rng.chance(0.6)) return { t: 'pick', i: state.oddIdx };
    const total = state.n * state.n;
    return { t: 'pick', i: (state.oddIdx + 1 + ctx.rng.int(total - 1)) % total };
  },

  board(state, ctx) {
    if (state.phase === 'answer') {
      const done = ctx.players.filter((p) => state.taps[p.id]).length;
      return V.col([
        V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.badge(`${state.n}×${state.n}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
        V.text('Find the odd one out', { size: 'lg', center: true, bold: true }),
        emojiGrid(state, null, state.n >= 7 ? 'md' : 'lg', null),
        V.text(`${done} of ${ctx.players.length} have tapped`, { muted: true, center: true, size: 'sm' }),
      ], { center: true });
    }
    return V.col([
      V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(`The odd one was ${state.odd} among the ${state.base}`, { size: 'lg', center: true }),
      emojiGrid(state, null, 'sm', state.oddIdx),
      V.scores(scoreRows(state, ctx)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const mine = state.taps[pid];
    if (state.phase === 'answer') {
      let say;
      if (!mine) say = 'Tap the odd emoji';
      else if (mine.ok) say = `✓ Found it! +${mine.points}. Waiting for the others…`;
      else say = '✗ Not that one. Locked out this round.';
      return V.col([
        V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true }),
        V.text(say, { size: 'lg', center: true, bold: !mine, color: mine ? (mine.ok ? 'green' : 'red') : undefined }),
        emojiGrid(state, mine ? null : (i) => ({ t: 'pick', i }), 'sm', mine ? mine.i : null),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    return V.col([
      V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(g ? `✓ +${g}` : (mine ? '✗ Wrong cell' : '⏰ Too slow'), { size: 'xl', center: true, color: g ? 'green' : 'red' }),
      V.text(`The odd one was ${state.odd}`, { center: true, muted: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function emojiGrid(state, actionFor, size, outlineIdx) {
  const total = state.n * state.n;
  const cells = [];
  for (let i = 0; i < total; i++) {
    cells.push({
      emoji: i === state.oddIdx ? state.odd : state.base,
      action: actionFor ? actionFor(i) : undefined,
      outline: outlineIdx != null && i === outlineIdx,
    });
  }
  return V.grid(state.n, cells, { size, gap: size === 'sm' ? 4 : 6 });
}
function startRound(state, ctx) {
  const pair = PAIRS[state.order[state.round % state.order.length]];
  const flip = ctx.rng.chance(0.5);
  state.base = flip ? pair[1] : pair[0];
  state.odd = flip ? pair[0] : pair[1];
  state.n = gridSize(state.round);
  state.oddIdx = ctx.rng.int(state.n * state.n);
  state.phase = 'answer';
  state.taps = {};
  state.gained = {};
  state.firstPid = null;
  state.startedAt = ctx.now;
  state.deadline = ctx.now + ANSWER_MS;
  state.botAt = {};
  for (const p of ctx.players) if (p.bot) state.botAt[p.id] = ctx.now + 2000 + ctx.rng.int(7000);
}
function endRound(state, ctx) {
  state.gained = {};
  for (const p of ctx.players) {
    const t = state.taps[p.id];
    if (t && t.points > 0) { state.gained[p.id] = t.points; state.scores[p.id] += t.points; }
  }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function nextRound(state, ctx) {
  if (state.round + 1 >= ROUNDS) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} had the sharpest eyes with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.round++;
  startRound(state, ctx);
}
function scoreRows(state, ctx) {
  return ctx.players.map((p) => {
    const t = state.taps[p.id];
    const note = t ? (t.ok ? `+${t.points}${p.id === state.firstPid ? ' first!' : ''}` : '✗ wrong') : 'no tap';
    return { name: p.name, color: p.color, score: state.scores[p.id], note, highlight: !!state.gained[p.id] };
  }).sort((a, b) => b.score - a.score);
}
