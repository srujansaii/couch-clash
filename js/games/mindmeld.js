import { V } from '../core/view.js';
import { CATEGORIES } from '../data/categories.js';
import { fmtList, winnersByScore, normalizeText } from '../core/util.js';

const ROUNDS = 8;
const ANSWER_MS = 30000;
const REVEAL_MS = 5000;
const MAX_LEN = 40;

const clean = (t) => (typeof t === 'string' ? t.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_LEN) : '');
const active = (p) => p.bot || p.connected !== false;
function key(text) {
  let k = normalizeText(text).replace(/^(a|an|the) /, '');
  if (k.length > 3 && k.endsWith('s')) k = k.slice(0, -1);
  return k;
}

export default {
  id: 'mindmeld',
  name: 'Mind Meld',
  emoji: '🧠',
  category: 'party',
  players: [2, 16],
  bots: false,
  minutes: 8,
  blurb: 'Think like the group: score when your answer matches other players.',
  howTo: ['The TV shows a category. Everyone types one answer within 30 seconds.', 'You score one point for every other player who gave the same answer.', 'Spelling and plurals are forgiven, but be quick!', 'Eight rounds. Highest total wins.'],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    return { cats: ctx.rng.shuffle(CATEGORIES).slice(0, ROUNDS), i: 0, phase: 'answer', deadline: ctx.now + ANSWER_MS, answers: {}, groups: [], gained: {}, scores };
  },
  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'answer' || !action || action.t !== 'answer') return;
    if (state.answers[pid] != null) return;
    const text = clean(action.text);
    if (!text) return;
    state.answers[pid] = text;
    if (ctx.players.every((p) => !active(p) || state.answers[p.id] != null)) reveal(state, ctx);
  },
  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'answer') reveal(state, ctx);
    else next(state, ctx);
  },
  board(state, ctx) {
    const cat = state.cats[state.i];
    const head = V.row([V.badge(`Round ${state.i + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined })], { center: true });
    if (state.phase === 'answer') {
      return V.col([
        head,
        V.text('Name…', { muted: true, center: true }),
        V.text(cat, { size: 'xl', center: true, bold: true }),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.answers[p.id] != null ? 'done' : 'thinking…', dim: !active(p) }))),
      ], { center: true });
    }
    const rows = state.groups.map((g) => ({ name: g.text, color: g.pids.length > 1 ? 'green' : 'gray', score: g.pids.length, note: fmtList(g.pids.map((id) => ctx.name(id))), highlight: g.pids.length > 1 }));
    const top = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.gained[p.id] ? `+${state.gained[p.id]}` : '' })).sort((a, b) => b.score - a.score).slice(0, 6);
    return V.col([
      head,
      V.text(cat, { size: 'lg', center: true, muted: true }),
      rows.length ? V.scores(rows) : V.text('Nobody answered!', { center: true, muted: true }),
      V.spacer('sm'),
      V.text('Leaderboard', { muted: true, size: 'sm' }),
      V.scores(top),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const cat = state.cats[state.i];
    const head = V.row([V.badge(`R${state.i + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'answer') {
      const mine = state.answers[pid];
      return V.col([
        head,
        V.text(mine != null ? 'Sent! Waiting for the others…' : 'Type what most people will say', { size: 'lg', center: true }),
        V.text(cat, { size: 'xl', center: true, bold: true }),
        mine != null ? V.text(`✓ ${mine}`, { center: true, color: 'green' }) : V.input({ t: 'answer' }, { key: `a${state.i}`, placeholder: 'One answer…', maxLen: MAX_LEN, submitLabel: 'Send' }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    const mine = state.answers[pid];
    return V.col([
      head,
      V.text(g > 0 ? `🧠 Mind meld! +${g}` : (mine ? 'No match this time' : '⏰ No answer'), { size: 'xl', center: true, color: g > 0 ? 'green' : 'red' }),
      mine ? V.text(`You said: ${mine}`, { center: true, muted: true }) : null,
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function reveal(state, ctx) {
  const map = {};
  for (const p of ctx.players) {
    const a = state.answers[p.id];
    if (a == null) continue;
    const k = key(a);
    if (!k) continue;
    if (!map[k]) map[k] = { text: a, pids: [] };
    map[k].pids.push(p.id);
  }
  state.groups = Object.values(map).sort((a, b) => b.pids.length - a.pids.length);
  state.gained = {};
  for (const g of state.groups) for (const id of g.pids) { state.gained[id] = g.pids.length - 1; state.scores[id] += g.pids.length - 1; }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function next(state, ctx) {
  if (state.i + 1 >= state.cats.length) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} melded minds best with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.i++;
  state.phase = 'answer';
  state.answers = {};
  state.groups = [];
  state.gained = {};
  state.deadline = ctx.now + ANSWER_MS;
}
