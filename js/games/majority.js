import { V } from '../core/view.js';
import { PAIRS } from '../data/thisorthat.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 10;
const PICK_MS = 20000;
const REVEAL_MS = 4000;
const COLORS = ['blue', 'orange'];

const active = (p) => p.bot || p.connected !== false;

export default {
  id: 'majority',
  name: 'Majority Rules',
  emoji: '🗳️',
  category: 'party',
  players: [3, 16],
  bots: true,
  minutes: 6,
  blurb: 'This or that? Pick the side you think most players will pick.',
  howTo: ['The TV shows two options. Tap the one you think MOST players will choose.', 'Everyone on the majority side scores a point. A tie scores nobody.', 'Ten rounds. Most points wins.'],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    return { pairs: ctx.rng.shuffle(PAIRS).slice(0, ROUNDS), i: 0, phase: 'pick', deadline: ctx.now + PICK_MS, startedAt: ctx.now, picks: {}, winSide: null, scores };
  },
  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'pick' || !action || action.t !== 'pick') return;
    if (state.picks[pid] != null) return;
    const side = Number(action.side);
    if (side !== 0 && side !== 1) return;
    state.picks[pid] = side;
    if (ctx.players.every((p) => !active(p) || state.picks[p.id] != null)) reveal(state, ctx);
  },
  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'pick') reveal(state, ctx);
    else next(state, ctx);
  },
  bot(state, pid, ctx) {
    if (state.phase !== 'pick' || state.picks[pid] != null) return null;
    if (ctx.now - state.startedAt < 1500 + ctx.rng.int(5000)) return null;
    return { t: 'pick', side: ctx.rng.int(2) };
  },
  board(state, ctx) {
    const pair = state.pairs[state.i];
    const head = V.row([V.badge(`Round ${state.i + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined })], { center: true });
    if (state.phase === 'pick') {
      const picked = ctx.players.filter((p) => state.picks[p.id] != null).length;
      return V.col([
        head,
        V.text('Which will MOST players pick?', { muted: true, center: true }),
        V.grid(2, pair.map((o, i) => ({ label: o, bg: COLORS[i], textColor: '#0b0f1a' })), { size: 'lg', gap: 16, maxWidth: 900 }),
        V.text(`${picked} of ${ctx.players.length} have picked`, { muted: true, center: true }),
      ], { center: true });
    }
    const counts = [0, 1].map((s) => ctx.players.filter((p) => state.picks[p.id] === s).length);
    const total = counts[0] + counts[1];
    const pct = (s) => (total ? Math.round((counts[s] / total) * 100) : 0);
    const names = (s) => ctx.players.filter((p) => state.picks[p.id] === s).map((p) => ({ name: p.name, color: p.color }));
    const top = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id] })).sort((a, b) => b.score - a.score).slice(0, 6);
    return V.col([
      head,
      V.grid(2, pair.map((o, i) => ({ label: `${o}  ${pct(i)}%${state.winSide === i ? ' ✓' : ''}`, bg: COLORS[i], textColor: '#0b0f1a', dim: state.winSide != null && state.winSide !== i })), { size: 'lg', gap: 16, maxWidth: 900 }),
      V.row([V.players(names(0)), V.players(names(1))], { gap: 24 }),
      V.text(state.winSide == null ? 'A tie! Nobody scores.' : `${pair[state.winSide]} wins the round: +1 each`, { size: 'lg', center: true, color: state.winSide == null ? 'red' : 'green' }),
      V.scores(top),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const pair = state.pairs[state.i];
    const head = V.row([V.badge(`R${state.i + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    const mine = state.picks[pid];
    if (state.phase === 'pick') {
      return V.col([
        head,
        V.text(mine != null ? `You picked ${pair[mine]}. Waiting…` : 'Tap what MOST players will pick', { size: 'lg', center: true }),
        mine == null ? V.grid(1, pair.map((o, i) => ({ label: o, bg: COLORS[i], textColor: '#0b0f1a', action: { t: 'pick', side: i } })), { size: 'lg', gap: 12 }) : null,
      ], { center: true });
    }
    const won = state.winSide != null && mine === state.winSide;
    return V.col([
      head,
      V.text(won ? '✓ With the majority! +1' : (state.winSide == null ? 'Tie — no points' : (mine == null ? '⏰ You did not pick' : '✗ Outnumbered')), { size: 'xl', center: true, color: won ? 'green' : 'red' }),
      state.winSide != null ? V.text(`Most picked ${pair[state.winSide]}`, { center: true, muted: true }) : null,
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function reveal(state, ctx) {
  const counts = [0, 1].map((s) => ctx.players.filter((p) => state.picks[p.id] === s).length);
  state.winSide = counts[0] === counts[1] ? null : (counts[0] > counts[1] ? 0 : 1);
  if (state.winSide != null) for (const p of ctx.players) if (state.picks[p.id] === state.winSide) state.scores[p.id] += 1;
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function next(state, ctx) {
  if (state.i + 1 >= state.pairs.length) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} read the room best with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.i++;
  state.phase = 'pick';
  state.picks = {};
  state.winSide = null;
  state.startedAt = ctx.now;
  state.deadline = ctx.now + PICK_MS;
}
