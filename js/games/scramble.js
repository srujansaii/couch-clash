import { V } from '../core/view.js';
import { WORDS } from '../data/words.js';
import { fmtList, winnersByScore, normalizeText } from '../core/util.js';

const ROUNDS = 10;
const GUESS_MS = 30000;
const REVEAL_MS = 3000;
const MAX_LEN = 20;
const FIRST_PTS = 3;
const LATER_PTS = 1;

const active = (p) => p.bot || p.connected !== false;

export default {
  id: 'scramble',
  name: 'Scramble',
  emoji: '🔤',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 6,
  blurb: 'Unscramble the jumbled word before everyone else.',
  howTo: ['The TV shows a word with its letters shuffled. Type the real word on your phone.', 'The first correct answer scores 3 points; everyone else who gets it scores 1.', 'Wrong guesses cost nothing, so keep trying until the 30 seconds run out.', 'Ten words. Highest total wins.'],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const words = ctx.rng.shuffle(WORDS).slice(0, ROUNDS);
    const state = { words, i: 0, phase: 'guess', deadline: 0, startedAt: 0, scrambled: '', solved: {}, order: [], wrong: {}, botPlan: {}, scores };
    startRound(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'guess' || !action || action.t !== 'guess') return;
    if (state.solved[pid] != null) return;
    const text = typeof action.text === 'string' ? normalizeText(action.text.slice(0, MAX_LEN)) : '';
    if (!text) return;
    if (text === state.words[state.i]) {
      state.solved[pid] = ctx.now;
      state.order.push(pid);
      const pts = state.order.length === 1 ? FIRST_PTS : LATER_PTS;
      state.scores[pid] += pts;
      if (ctx.players.every((p) => !active(p) || state.solved[p.id] != null)) reveal(state, ctx);
    } else {
      state.wrong[pid] = (state.wrong[pid] || 0) + 1;
    }
  },
  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'guess') reveal(state, ctx);
    else next(state, ctx);
  },
  bot(state, pid, ctx) {
    if (state.phase !== 'guess' || state.solved[pid] != null || state.wrong[pid]) return null;
    const plan = state.botPlan[pid];
    if (!plan || ctx.now < plan.at) return null;
    return { t: 'guess', text: plan.correct ? state.words[state.i] : state.scrambled };
  },
  board(state, ctx) {
    const head = V.row([V.badge(`Word ${state.i + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined })], { center: true });
    const letters = (word) => V.row(word.split('').map((ch) => V.badge(ch.toUpperCase(), state.phase === 'reveal' ? 'green' : 'blue')), { center: true, wrap: true, gap: 6 });
    if (state.phase === 'guess') {
      return V.col([
        head,
        V.text('Unscramble this word', { muted: true, center: true }),
        letters(state.scrambled),
        V.text(`${state.words[state.i].length} letters`, { muted: true, center: true, size: 'sm' }),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.solved[p.id] != null ? (state.order[0] === p.id ? 'first!' : 'solved') : '', dim: !active(p) }))),
      ], { center: true });
    }
    const top = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.solved[p.id] != null ? (state.order[0] === p.id ? `+${FIRST_PTS} first!` : `+${LATER_PTS}`) : '', highlight: state.solved[p.id] != null })).sort((a, b) => b.score - a.score).slice(0, 8);
    return V.col([
      head,
      V.text(`The word was`, { muted: true, center: true }),
      letters(state.words[state.i]),
      state.order.length ? V.text(`${ctx.name(state.order[0])} got it first!`, { center: true, color: 'green' }) : V.text('Nobody got it!', { center: true, color: 'red' }),
      V.scores(top),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const head = V.row([V.badge(`W${state.i + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'guess') {
      if (state.solved[pid] != null) {
        return V.col([head, V.text(state.order[0] === pid ? `✓ First! +${FIRST_PTS}` : `✓ Solved! +${LATER_PTS}`, { size: 'xl', center: true, color: 'green' }), V.text('Waiting for the others…', { muted: true, center: true })], { center: true });
      }
      return V.col([
        head,
        V.text('Type the unscrambled word', { size: 'lg', center: true }),
        V.text(state.scrambled.toUpperCase().split('').join(' '), { size: 'xl', center: true, bold: true }),
        state.wrong[pid] ? V.text(`Nope, try again (${state.wrong[pid]})`, { center: true, color: 'red' }) : null,
        V.input({ t: 'guess' }, { key: `g${state.i}`, placeholder: 'Your guess…', maxLen: MAX_LEN, submitLabel: 'Guess', keepFocus: true }),
      ], { center: true });
    }
    const got = state.solved[pid] != null;
    return V.col([
      head,
      V.text(got ? (state.order[0] === pid ? `✓ First! +${FIRST_PTS}` : `✓ Solved! +${LATER_PTS}`) : '✗ Missed it', { size: 'xl', center: true, color: got ? 'green' : 'red' }),
      V.text(`The word was ${state.words[state.i].toUpperCase()}`, { center: true, muted: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function scramble(word, rng) {
  let s = word;
  for (let k = 0; k < 20 && s === word; k++) s = rng.shuffle(word.split('')).join('');
  if (s === word) s = word.slice(1) + word[0];
  return s;
}
function startRound(state, ctx) {
  state.phase = 'guess';
  state.scrambled = scramble(state.words[state.i], ctx.rng);
  state.solved = {};
  state.order = [];
  state.wrong = {};
  state.startedAt = ctx.now;
  state.deadline = ctx.now + GUESS_MS;
  state.botPlan = {};
  for (const p of ctx.players) if (p.bot) state.botPlan[p.id] = { at: ctx.now + 5000 + ctx.rng.int(10000), correct: ctx.rng.chance(0.3) };
}
function reveal(state, ctx) {
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function next(state, ctx) {
  if (state.i + 1 >= state.words.length) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} unscrambled their way to ${state.scores[winners[0]]} points.` };
    return;
  }
  state.i++;
  startRound(state, ctx);
}
