import { V } from '../core/view.js';
import { STATEMENTS } from '../data/truefalse.js';
import { fmtList } from '../core/util.js';

const ROUNDS = 15;
const ANSWER_MS = 10000;
const REVEAL_MS = 3000;
const STREAK_BONUS = 100;

export default {
  id: 'truefalse',
  name: 'True or False',
  emoji: '✅',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 6,
  blurb: 'Fifteen quick statements. Fact or fib? Answer fast, keep a streak.',
  howTo: [
    'A statement appears on the TV. Tap TRUE or FALSE on your phone within 10 seconds.',
    'A correct answer scores 100 points plus a speed bonus of up to 50.',
    'Every third correct answer in a row earns an extra 100 points.',
    'Highest total after 15 statements wins.',
  ],

  setup(ctx) {
    const qs = ctx.rng.shuffle(STATEMENTS).slice(0, ROUNDS).map((q) => ({ s: q.s, v: !!q.v }));
    const scores = {}, streaks = {};
    for (const p of ctx.players) { scores[p.id] = 0; streaks[p.id] = 0; }
    return { qs, i: 0, phase: 'answer', deadline: ctx.now + ANSWER_MS, startedAt: ctx.now, answers: {}, scores, streaks, gained: {}, botAt: {} };
  },

  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'answer' || !action || action.t !== 'answer') return;
    if (state.answers[pid] != null) return;
    if (typeof action.v !== 'boolean') return;
    state.answers[pid] = { v: action.v, at: ctx.now };
    const everyone = ctx.players.every((p) => state.answers[p.id] != null || (!p.connected && !p.bot));
    if (everyone) reveal(state, ctx);
  },

  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'answer') reveal(state, ctx);
    else next(state, ctx);
  },

  bot(state, pid, ctx) {
    if (state.phase !== 'answer' || state.answers[pid] != null) return null;
    if (state.botAt[pid] == null) state.botAt[pid] = state.startedAt + 1000 + ctx.rng.int(5000);
    if (ctx.now < state.botAt[pid]) return null;
    const q = state.qs[state.i];
    return { t: 'answer', v: ctx.rng.chance(0.65) ? q.v : !q.v };
  },

  board(state, ctx) {
    const q = state.qs[state.i];
    const head = V.row([V.badge(`${state.i + 1} of ${state.qs.length}`), V.timer(state.deadline, { label: state.phase === 'answer' ? undefined : 'next' })], { center: true });
    if (state.phase === 'answer') {
      const answered = ctx.players.filter((p) => state.answers[p.id] != null).length;
      return V.col([
        head,
        V.spacer(),
        V.text(q.s, { size: 'xl', center: true, bold: true }),
        V.spacer(),
        V.row([V.badge('TRUE', 'green'), V.text('or', { muted: true }), V.badge('FALSE', 'red')], { center: true }),
        V.text(`${answered} of ${ctx.players.length} have answered`, { muted: true, center: true }),
      ], { center: true });
    }
    const right = ctx.players.filter((p) => state.answers[p.id] && state.answers[p.id].v === q.v);
    const rows = ctx.players.map((p) => ({
      name: p.name, color: p.color, score: state.scores[p.id],
      note: state.gained[p.id] ? `+${state.gained[p.id]}${state.streaks[p.id] >= 2 ? ` 🔥${state.streaks[p.id]}` : ''}` : (state.answers[p.id] ? '✗' : 'no answer'),
      highlight: !!state.gained[p.id],
    })).sort((a, b) => b.score - a.score);
    return V.col([
      head,
      V.text(q.s, { size: 'lg', center: true, muted: true }),
      V.text(q.v ? '✅ TRUE' : '❌ FALSE', { size: 'xl', center: true, color: q.v ? 'green' : 'red', bold: true }),
      V.text(right.length ? `Got it: ${fmtList(right.map((p) => p.name))}` : 'Nobody got that one!', { center: true }),
      V.scores(rows.slice(0, 8)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const q = state.qs[state.i];
    const mine = state.answers[pid];
    const head = V.row([V.badge(`${state.i + 1}/${state.qs.length}`), V.timer(state.deadline, { label: state.phase === 'answer' ? undefined : 'next' }), V.badge(`${state.scores[pid]} pts`, 'gray'), state.streaks[pid] >= 2 ? V.badge(`🔥 ${state.streaks[pid]} streak`, 'orange') : null], { center: true, wrap: true });
    if (state.phase === 'answer') {
      return V.col([
        head,
        V.text(mine ? `You said ${mine.v ? 'TRUE' : 'FALSE'}. Waiting for the others…` : 'True or false? Tap your answer', { size: 'md', center: true, bold: !mine, muted: !!mine }),
        V.text(q.s, { size: 'lg', center: true }),
        mine ? null : V.col([
          V.button('✅ TRUE', { t: 'answer', v: true }, { variant: 'primary', color: 'green', wide: true }),
          V.button('❌ FALSE', { t: 'answer', v: false }, { variant: 'primary', color: 'red', wide: true }),
        ], { gap: 12 }),
      ], { center: true });
    }
    const right = mine && mine.v === q.v;
    return V.col([
      head,
      V.text(right ? `✓ Correct! +${state.gained[pid]}` : (mine ? '✗ Wrong' : '⏰ No answer'), { size: 'xl', center: true, color: right ? 'green' : 'red' }),
      V.text(`It was ${q.v ? 'TRUE' : 'FALSE'}.`, { center: true, muted: true }),
      right && state.streaks[pid] > 0 && state.streaks[pid] % 3 === 0 ? V.text(`🔥 Streak bonus +${STREAK_BONUS}!`, { center: true, color: 'orange' }) : null,
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function reveal(state, ctx) {
  const q = state.qs[state.i];
  state.gained = {};
  for (const p of ctx.players) {
    const a = state.answers[p.id];
    if (a && a.v === q.v) {
      const elapsed = Math.max(0, a.at - state.startedAt);
      const bonus = Math.round(50 * Math.max(0, 1 - elapsed / ANSWER_MS));
      let g = 100 + bonus;
      state.streaks[p.id] += 1;
      if (state.streaks[p.id] % 3 === 0) g += STREAK_BONUS;
      state.gained[p.id] = g;
      state.scores[p.id] += g;
    } else {
      state.streaks[p.id] = 0;
    }
  }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}

function next(state, ctx) {
  if (state.i + 1 >= state.qs.length) {
    const top = Math.max(...Object.values(state.scores));
    const winners = ctx.players.filter((p) => state.scores[p.id] === top).map((p) => p.id);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} finished with ${top} points.` };
    return;
  }
  state.i++;
  state.phase = 'answer';
  state.answers = {};
  state.gained = {};
  state.botAt = {};
  state.startedAt = ctx.now;
  state.deadline = ctx.now + ANSWER_MS;
}
