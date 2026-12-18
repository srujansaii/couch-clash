import { V } from '../core/view.js';
import { TRIVIA } from '../data/trivia.js';
import { fmtList } from '../core/util.js';

const QUESTIONS_PER_GAME = 10;
const ANSWER_MS = 20000;
const REVEAL_MS = 4000;

export default {
  id: 'buzzquiz',
  name: 'Buzz Quiz',
  emoji: '🔔',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 10,
  blurb: 'Ten multiple-choice questions. Faster correct answers score more.',
  howTo: ['A question appears on the TV with four options. Tap your answer on your phone.', 'Correct answers score 100 points plus a speed bonus of up to 100.', 'Everyone answers every question. After 20 seconds the answer is revealed.', 'Highest total after 10 questions wins.'],

  setup(ctx) {
    const qs = ctx.rng.shuffle(TRIVIA).slice(0, QUESTIONS_PER_GAME).map((q) => {
      const options = ctx.rng.shuffle(q.options.map((o, i) => ({ o, correct: i === 0 })));
      return { q: q.q, options: options.map((x) => x.o), answer: options.findIndex((x) => x.correct), category: q.category || '' };
    });
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    return { qs, i: 0, phase: 'answer', deadline: ctx.now + ANSWER_MS, startedAt: ctx.now, answers: {}, scores, gained: {} };
  },
  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'answer' || action.t !== 'answer') return;
    if (state.answers[pid] != null) return;
    const idx = Number(action.i);
    if (!Number.isInteger(idx) || idx < 0 || idx > 3) return;
    state.answers[pid] = { i: idx, at: ctx.now };
    const everyone = ctx.players.every((p) => state.answers[p.id] != null || (!p.connected && !p.bot));
    if (everyone) reveal(state, ctx);
  },
  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now < state.deadline) return;
    if (state.phase === 'answer') reveal(state, ctx);
    else next(state, ctx);
  },
  bot(state, pid, ctx) {
    if (state.phase !== 'answer' || state.answers[pid] != null) return null;
    // bots answer after a few seconds, right about 60% of the time
    if (ctx.now - state.startedAt < 2000 + ctx.rng.int(6000)) return null;
    const q = state.qs[state.i];
    return { t: 'answer', i: ctx.rng.chance(0.6) ? q.answer : ctx.rng.int(4) };
  },
  board(state, ctx) {
    const q = state.qs[state.i];
    const answered = ctx.players.filter((p) => state.answers[p.id] != null).length;
    const letters = ['A', 'B', 'C', 'D'];
    const colors = ['red', 'blue', 'yellow', 'green'];
    if (state.phase === 'answer') {
      return V.col([
        V.row([V.badge(`Question ${state.i + 1} of ${state.qs.length}`), q.category ? V.badge(q.category, 'gray') : null, V.timer(state.deadline)], { center: true, wrap: true }),
        V.text(q.q, { size: 'xl', center: true }),
        V.grid(2, q.options.map((o, i) => ({ label: `${letters[i]}. ${o}`, bg: colors[i], textColor: '#0b0f1a' })), { size: 'lg', gap: 12, maxWidth: 900 }),
        V.text(`${answered} of ${ctx.players.length} answered`, { muted: true, center: true }),
      ], { center: true });
    }
    const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.gained[p.id] ? `+${state.gained[p.id]}` : (state.answers[p.id] ? '✗' : 'no answer'), highlight: !!state.gained[p.id] })).sort((a, b) => b.score - a.score);
    return V.col([
      V.row([V.badge(`Question ${state.i + 1} of ${state.qs.length}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(q.q, { size: 'lg', center: true, muted: true }),
      V.text(`✓ ${letters[q.answer]}. ${q.options[q.answer]}`, { size: 'xl', center: true, color: 'green' }),
      V.scores(rows.slice(0, 8)),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const q = state.qs[state.i];
    const letters = ['A', 'B', 'C', 'D'];
    const colors = ['red', 'blue', 'yellow', 'green'];
    const mine = state.answers[pid];
    if (state.phase === 'answer') {
      return V.col([
        V.row([V.badge(`Q${state.i + 1}/${state.qs.length}`), V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true }),
        V.text(q.q, { size: 'lg', center: true }),
        mine ? V.text(`You picked ${letters[mine.i]}. Waiting for the others…`, { center: true, muted: true })
          : V.grid(2, q.options.map((o, i) => ({ label: `${letters[i]}. ${o}`, bg: colors[i], textColor: '#0b0f1a', action: { t: 'answer', i } })), { size: 'md', gap: 10 }),
      ], { center: true });
    }
    const right = mine && mine.i === q.answer;
    return V.col([
      V.row([V.badge(`Q${state.i + 1}/${state.qs.length}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(right ? `✓ Correct! +${state.gained[pid]}` : (mine ? '✗ Not this time' : '⏰ Too slow'), { size: 'xl', center: true, color: right ? 'green' : 'red' }),
      V.text(`Answer: ${q.options[q.answer]}`, { center: true, muted: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function reveal(state, ctx) {
  const q = state.qs[state.i];
  state.gained = {};
  for (const p of ctx.players) {
    const a = state.answers[p.id];
    if (a && a.i === q.answer) {
      const elapsed = Math.max(0, a.at - state.startedAt);
      const bonus = Math.round(100 * Math.max(0, 1 - elapsed / ANSWER_MS));
      state.gained[p.id] = 100 + bonus;
      state.scores[p.id] += 100 + bonus;
    }
  }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function next(state, ctx) {
  if (state.i + 1 >= state.qs.length) {
    const top = Math.max(...Object.values(state.scores));
    const winners = ctx.players.filter((p) => state.scores[p.id] === top).map((p) => p.id);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} scored ${top}.` };
    return;
  }
  state.i++;
  state.phase = 'answer';
  state.answers = {};
  state.gained = {};
  state.startedAt = ctx.now;
  state.deadline = ctx.now + ANSWER_MS;
}
