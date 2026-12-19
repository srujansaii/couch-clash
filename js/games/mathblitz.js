import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 12;
const ANSWER_MS = 15000;
const REVEAL_MS = 3000;
const FIRST_PTS = 300;
const SPEED_BONUS = 200;
const OTHER_PTS = 100;
const BTN_COLORS = ['red', 'blue', 'yellow', 'green'];

const mustAct = (p) => p.bot || p.connected !== false;

export default {
  id: 'mathblitz',
  name: 'Math Blitz',
  emoji: '➕',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 6,
  blurb: 'Quick-fire sums on the TV, four answers on your phone. Fastest correct tap takes the round.',
  howTo: [
    'Twelve rounds of mental arithmetic: adding, subtracting, small multiplication and "which is largest".',
    'The problem is on the TV. Your phone shows four answers; only one is right.',
    'First correct tap scores 300 plus a speed bonus. Everyone else who is right gets 100.',
    'A wrong tap locks you out for the round. Highest total after twelve rounds wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    // every problem type appears three times, in a shuffled order
    const kinds = ctx.rng.shuffle([0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3]);
    const state = { round: 0, scores, phase: 'answer', q: null, kinds, startedAt: 0, deadline: 0, taps: {}, gained: {}, firstPid: null, botAt: {} };
    startRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'answer' || state.phase !== 'answer') return;
    if (state.taps[pid] || !ctx.player(pid)) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i > 3) return;
    const ok = i === state.q.answer;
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
    return { t: 'answer', i: ctx.rng.chance(0.6) ? state.q.answer : ctx.rng.int(4) };
  },

  board(state, ctx) {
    const q = state.q;
    if (state.phase === 'answer') {
      const done = ctx.players.filter((p) => state.taps[p.id]).length;
      return V.col([
        V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.badge(q.kind, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
        V.text(q.prompt, { size: 'xl', center: true, bold: true }),
        V.grid(4, q.options.map((o, i) => ({ label: o, bg: BTN_COLORS[i], textColor: '#0b0f1a' })), { size: 'lg', gap: 12 }),
        V.text(`${done} of ${ctx.players.length} have answered`, { muted: true, center: true, size: 'sm' }),
      ], { center: true });
    }
    return V.col([
      V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(q.prompt, { size: 'lg', center: true, muted: true }),
      V.text(`✓ ${q.options[q.answer]}`, { size: 'xl', center: true, color: 'green', bold: true }),
      V.scores(scoreRows(state, ctx)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const q = state.q;
    const mine = state.taps[pid];
    if (state.phase === 'answer') {
      let say;
      if (!mine) say = 'Tap the right answer';
      else if (mine.ok) say = `✓ Correct! +${mine.points}. Waiting for the others…`;
      else say = '✗ Not that one. Locked out this round.';
      return V.col([
        V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true }),
        V.text(say, { size: 'lg', center: true, bold: !mine, color: mine ? (mine.ok ? 'green' : 'red') : undefined }),
        V.text(q.prompt, { size: 'lg', center: true }),
        V.grid(2, q.options.map((o, i) => ({ label: o, bg: BTN_COLORS[i], textColor: '#0b0f1a', action: mine ? undefined : { t: 'answer', i }, disabled: !!mine, dim: !!mine && i !== mine.i })), { size: 'md', gap: 10 }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    return V.col([
      V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(g ? `✓ +${g}` : (mine ? '✗ Wrong answer' : '⏰ Too slow'), { size: 'xl', center: true, color: g ? 'green' : 'red' }),
      V.text(`${q.prompt}  →  ${q.options[q.answer]}`, { center: true, muted: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

// ---- problem generators ------------------------------------------------------
function numericOptions(rng, answer) {
  const set = new Set([answer]);
  const nudges = [1, -1, 2, -2, 10, -10, 3, -3, 5, -5, 11, -9, 20];
  const pool = rng.shuffle(nudges);
  for (const d of pool) {
    if (set.size >= 4) break;
    const v = answer + d;
    if (v >= 0 && !set.has(v)) set.add(v);
  }
  let guard = 0;
  while (set.size < 4 && guard++ < 50) { const v = answer + 1 + rng.int(30); if (!set.has(v)) set.add(v); }
  const opts = rng.shuffle([...set]);
  return { options: opts.map(String), answer: opts.indexOf(answer) };
}
function genAdd(rng) {
  const a = 10 + rng.int(90), b = 10 + rng.int(90);
  return { kind: 'addition', prompt: `${a} + ${b} = ?`, ...numericOptions(rng, a + b) };
}
function genSub(rng) {
  const a = 20 + rng.int(80), b = 10 + rng.int(a - 10);
  return { kind: 'subtraction', prompt: `${a} − ${b} = ?`, ...numericOptions(rng, a - b) };
}
function genMul(rng) {
  const a = 2 + rng.int(11), b = 2 + rng.int(11);
  return { kind: 'multiplication', prompt: `${a} × ${b} = ?`, ...numericOptions(rng, a * b) };
}
function genLargest(rng) {
  // four small products or sums; exactly one is the largest
  let guard = 0;
  while (guard++ < 40) {
    const items = [];
    for (let i = 0; i < 4; i++) {
      if (rng.chance(0.5)) { const a = 2 + rng.int(8), b = 2 + rng.int(8); items.push({ label: `${a} × ${b}`, v: a * b }); }
      else { const a = 10 + rng.int(40), b = 10 + rng.int(40); items.push({ label: `${a} + ${b}`, v: a + b }); }
    }
    const max = Math.max(...items.map((x) => x.v));
    if (items.filter((x) => x.v === max).length !== 1) continue;
    if (new Set(items.map((x) => x.label)).size !== 4) continue;
    return { kind: 'which is largest', prompt: 'Which is the largest?', options: items.map((x) => x.label), answer: items.findIndex((x) => x.v === max) };
  }
  return genAdd(rng);
}
const GENS = [genAdd, genSub, genMul, genLargest];

function startRound(state, ctx) {
  state.phase = 'answer';
  state.taps = {};
  state.gained = {};
  state.firstPid = null;
  state.q = GENS[state.kinds[state.round % state.kinds.length]](ctx.rng);
  state.startedAt = ctx.now;
  state.deadline = ctx.now + ANSWER_MS;
  state.botAt = {};
  for (const p of ctx.players) if (p.bot) state.botAt[p.id] = ctx.now + 1500 + ctx.rng.int(5000);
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
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} crunched the numbers best with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.round++;
  startRound(state, ctx);
}
function scoreRows(state, ctx) {
  return ctx.players.map((p) => {
    const t = state.taps[p.id];
    const note = t ? (t.ok ? `+${t.points}${p.id === state.firstPid ? ' first!' : ''}` : '✗ wrong') : 'no answer';
    return { name: p.name, color: p.color, score: state.scores[p.id], note, highlight: !!state.gained[p.id] };
  }).sort((a, b) => b.score - a.score);
}
