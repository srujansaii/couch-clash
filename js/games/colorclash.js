import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 10;
const ANSWER_MS = 15000;
const REVEAL_MS = 3000;
const FIRST_PTS = 300;
const SPEED_BONUS = 200;
const OTHER_PTS = 100;
const COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange'];
const LABELS = ['RED', 'BLUE', 'GREEN', 'YELLOW', 'PURPLE', 'ORANGE'];

const mustAct = (p) => p.bot || p.connected !== false;
const instruction = (state) => (state.mode === 'ink' ? 'Tap the INK colour' : 'Tap the WORD');

export default {
  id: 'colorclash',
  name: 'Colour Clash',
  emoji: '🎨',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 5,
  blurb: 'A colour word painted in the wrong colour. Tap what you are told, not what you see.',
  howTo: [
    'The TV shows a colour word, like BLUE, painted in a different ink, like red.',
    'The instruction alternates each round: tap the INK colour, or tap the WORD.',
    'Your phone has six colour buttons. First correct tap scores 300 plus a speed bonus; later correct taps score 100.',
    'One wrong tap locks you out of the round. Ten rounds, highest total wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const state = { round: 0, scores, phase: 'answer', word: 0, ink: 1, mode: 'ink', startedAt: 0, deadline: 0, taps: {}, gained: {}, firstPid: null, botAt: {} };
    startRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'pick' || state.phase !== 'answer') return;
    if (state.taps[pid] || !ctx.player(pid)) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i >= COLORS.length) return;
    const answer = state.mode === 'ink' ? state.ink : state.word;
    const ok = i === answer;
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
    const answer = state.mode === 'ink' ? state.ink : state.word;
    if (ctx.rng.chance(0.6)) return { t: 'pick', i: answer };
    // the classic slip: tapping the other half of the clash
    const slip = state.mode === 'ink' ? state.word : state.ink;
    return { t: 'pick', i: ctx.rng.chance(0.7) ? slip : ctx.rng.int(COLORS.length) };
  },

  board(state, ctx) {
    if (state.phase === 'answer') {
      const done = ctx.players.filter((p) => state.taps[p.id]).length;
      return V.col([
        V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline)], { center: true }),
        V.text(instruction(state), { size: 'lg', center: true, bold: true }),
        V.spacer(),
        V.text(LABELS[state.word], { size: 'xl', center: true, color: COLORS[state.ink], bold: true }),
        V.spacer(),
        V.text(`${done} of ${ctx.players.length} have tapped`, { muted: true, center: true, size: 'sm' }),
      ], { center: true });
    }
    const answer = state.mode === 'ink' ? state.ink : state.word;
    return V.col([
      V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(`${instruction(state)}: ${LABELS[answer]}`, { size: 'lg', center: true, color: COLORS[answer], bold: true }),
      V.scores(scoreRows(state, ctx)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const mine = state.taps[pid];
    if (state.phase === 'answer') {
      let say;
      if (!mine) say = instruction(state);
      else if (mine.ok) say = `✓ Correct! +${mine.points}. Waiting for the others…`;
      else say = '✗ Wrong colour. Locked out this round.';
      return V.col([
        V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true }),
        V.text(say, { size: 'lg', center: true, bold: !mine, color: mine ? (mine.ok ? 'green' : 'red') : undefined }),
        V.text(`The TV says: ${LABELS[state.word]}`, { center: true, muted: true, size: 'sm' }),
        V.grid(2, COLORS.map((c, i) => ({ label: ' ', bg: c, action: mine ? undefined : { t: 'pick', i }, disabled: !!mine, dim: !!mine && i !== mine.i })), { size: 'lg', gap: 10 }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    const answer = state.mode === 'ink' ? state.ink : state.word;
    return V.col([
      V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(g ? `✓ +${g}` : (mine ? '✗ Wrong colour' : '⏰ Too slow'), { size: 'xl', center: true, color: g ? 'green' : 'red' }),
      V.text(`Answer: ${LABELS[answer]}`, { center: true, color: COLORS[answer] }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function startRound(state, ctx) {
  state.phase = 'answer';
  state.taps = {};
  state.gained = {};
  state.firstPid = null;
  state.word = ctx.rng.int(COLORS.length);
  state.ink = (state.word + 1 + ctx.rng.int(COLORS.length - 1)) % COLORS.length;
  state.mode = state.round % 2 === 0 ? 'ink' : 'word';
  state.startedAt = ctx.now;
  state.deadline = ctx.now + ANSWER_MS;
  state.botAt = {};
  for (const p of ctx.players) if (p.bot) state.botAt[p.id] = ctx.now + 900 + ctx.rng.int(4000);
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
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} saw through the clash with ${state.scores[winners[0]]} points.` };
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
