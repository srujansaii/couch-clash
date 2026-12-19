import { V } from '../core/view.js';
import { PROMPTS } from '../data/prompts.js';
import { fmtList, winnersByScore } from '../core/util.js';
import { BOT_QUIPS } from '../data/botquips.js';

const ROUNDS = 3;
const WRITE_MS = 90000;
const VOTE_MS = 25000;
const REVEAL_MS = 4000;
const MAX_LEN = 60;
const NO_ANSWER = '(no answer)';
const LETTERS = ['A', 'B'];
const COLORS = ['blue', 'orange'];

const clean = (t) => (typeof t === 'string' ? t.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_LEN) : '');
const active = (p) => p.bot || p.connected !== false;

export default {
  id: 'quipclash',
  name: 'Quip Clash',
  emoji: '😂',
  category: 'party',
  players: [3, 12],
  bots: true,
  minutes: 15,
  blurb: 'Write funny answers to silly prompts, then vote for the best quip.',
  howTo: ['Each round you get two fill-in-the-blank prompts on your phone. Type the funniest answer you can.', 'Each prompt goes to two players. The TV shows both answers and everyone else votes for their favourite.', '100 points per vote, plus 50 if the vote is unanimous.', 'Three rounds. Most points wins.'],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const pool = ctx.rng.shuffle(PROMPTS.map((_, i) => i));
    return { round: 0, phase: 'write', deadline: ctx.now + WRITE_MS, vi: 0, scores, quips: ctx.rng.shuffle(BOT_QUIPS.map((_, i) => i)), ...dealRound(ctx, pool) };
  },
  act(state, pid, action, ctx) {
    if (state.over || !action) return;
    if (state.phase === 'write' && action.t === 'answer') {
      const k = Number(action.k);
      if (!Number.isInteger(k) || k < 0 || k > 1) return;
      const mine = state.assign[pid];
      if (!mine) return;
      const pr = state.prompts[mine[k]];
      if (!pr || pr.answers[pid] != null) return;
      const text = clean(action.text);
      if (!text) return;
      pr.answers[pid] = text;
      if (ctx.players.every((p) => !active(p) || state.assign[p.id].every((i) => state.prompts[i].answers[p.id] != null))) startVoting(state, ctx);
      return;
    }
    if (state.phase === 'vote' && action.t === 'vote') {
      const pr = state.prompts[state.vi];
      if (!pr || pr.authors.includes(pid) || pr.votes[pid] != null) return;
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i > 1) return;
      pr.votes[pid] = i;
      const voters = ctx.players.filter((p) => active(p) && !pr.authors.includes(p.id));
      if (voters.every((p) => pr.votes[p.id] != null)) revealPrompt(state, ctx);
    }
  },
  bot(state, pid, ctx) {
    if (state.over) return null;
    if (state.phase === 'write') {
      const mine = state.assign[pid] || [];
      const k = mine.findIndex((i) => state.prompts[i].answers[pid] == null);
      if (k < 0) return null;
      if (!state.quips.length) state.quips = ctx.rng.shuffle(BOT_QUIPS.map((_, i) => i));
      return { t: 'answer', k, text: BOT_QUIPS[state.quips.shift()] };
    }
    if (state.phase === 'vote') {
      const pr = state.prompts[state.vi];
      if (!pr || pr.authors.includes(pid) || pr.votes[pid] != null) return null;
      // Bots never vote for a blank; otherwise a slight lean toward the shorter quip.
      const a = pr.answers[pr.authors[0]], b = pr.answers[pr.authors[1]];
      if (a === NO_ANSWER && b !== NO_ANSWER) return { t: 'vote', i: 1 };
      if (b === NO_ANSWER && a !== NO_ANSWER) return { t: 'vote', i: 0 };
      return { t: 'vote', i: ctx.rng.chance(a.length <= b.length ? 0.6 : 0.4) ? 0 : 1 };
    }
    return null;
  },
  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'write') startVoting(state, ctx);
    else if (state.phase === 'vote') revealPrompt(state, ctx);
    else if (state.phase === 'reveal') nextPrompt(state, ctx);
  },
  board(state, ctx) {
    const head = V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined })], { center: true, wrap: true });
    if (state.phase === 'write') {
      return V.col([
        head,
        V.title('Write your answers!', 'Two prompts are waiting on your phone'),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.assign[p.id].every((i) => state.prompts[i].answers[p.id] != null) ? 'done' : 'writing…', dim: !active(p) }))),
      ], { center: true });
    }
    const pr = state.prompts[state.vi];
    const voted = Object.keys(pr.votes).length;
    const voters = ctx.players.filter((p) => !pr.authors.includes(p.id)).length;
    const cells = pr.authors.map((a, i) => ({ label: `${LETTERS[i]}. ${pr.answers[a] || NO_ANSWER}`, bg: COLORS[i], textColor: '#0b0f1a' }));
    if (state.phase === 'vote') {
      return V.col([
        head,
        V.badge(`Prompt ${state.vi + 1} of ${state.prompts.length}`, 'gray'),
        V.text(pr.text, { size: 'xl', center: true }),
        V.grid(2, cells, { size: 'lg', gap: 12, maxWidth: 900 }),
        V.text(`${voted} of ${voters} voted`, { muted: true, center: true }),
      ], { center: true });
    }
    const tally = tallyVotes(pr);
    const rows = pr.authors.map((a, i) => ({ name: `${LETTERS[i]}. ${ctx.name(a)}`, color: ctx.color(a), score: pr.gained ? pr.gained[a] : 0, note: `${tally[i]} vote${tally[i] === 1 ? '' : 's'}`, highlight: tally[i] > tally[1 - i] }));
    const top = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id] })).sort((a, b) => b.score - a.score).slice(0, 6);
    return V.col([
      head,
      V.text(pr.text, { size: 'lg', center: true, muted: true }),
      V.grid(2, cells, { size: 'md', gap: 12, maxWidth: 900 }),
      V.scores(rows),
      V.spacer('sm'),
      V.text('Leaderboard', { muted: true, size: 'sm' }),
      V.scores(top),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const head = V.row([V.badge(`R${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'write') {
      const mine = state.assign[pid];
      const items = mine.map((pi, k) => {
        const pr = state.prompts[pi];
        const done = pr.answers[pid];
        return V.col([
          V.text(pr.text, { size: 'md', bold: true }),
          done ? V.text(`✓ ${done}`, { color: 'green' }) : V.input({ t: 'answer', k }, { key: `q${state.round}-${k}`, placeholder: 'Your answer…', maxLen: MAX_LEN, submitLabel: 'Send' }),
        ], { gap: 6 });
      });
      const allDone = mine.every((pi) => state.prompts[pi].answers[pid] != null);
      return V.col([head, V.text(allDone ? 'All sent! Waiting for the others…' : 'Fill in the blanks', { size: 'lg', center: true }), ...items], { gap: 14 });
    }
    const pr = state.prompts[state.vi];
    const author = pr.authors.includes(pid);
    if (state.phase === 'vote') {
      if (author) return V.col([head, V.text('You wrote one of these. Sit tight while the others vote!', { size: 'lg', center: true }), V.text(pr.text, { muted: true, center: true })], { center: true });
      if (pr.votes[pid] != null) return V.col([head, V.text(`You voted ${LETTERS[pr.votes[pid]]}. Waiting for the others…`, { size: 'lg', center: true })], { center: true });
      return V.col([
        head,
        V.text('Vote for the funnier answer', { size: 'lg', center: true }),
        V.text(pr.text, { muted: true, center: true }),
        V.grid(1, pr.authors.map((a, i) => ({ label: `${LETTERS[i]}. ${pr.answers[a] || NO_ANSWER}`, bg: COLORS[i], textColor: '#0b0f1a', action: { t: 'vote', i } })), { size: 'md', gap: 10 }),
      ], { center: true });
    }
    const gained = pr.gained && pr.gained[pid];
    return V.col([
      head,
      V.text(author ? (gained ? `You scored +${gained}!` : 'No votes this time') : 'Results on the TV', { size: 'xl', center: true, color: author && gained ? 'green' : undefined }),
      V.text(`Written by ${pr.authors.map((a) => `${ctx.name(a)} (${LETTERS[pr.authors.indexOf(a)]})`).join(' and ')}`, { muted: true, center: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

// Prompt k goes to seats k and k+1; every seat gets two prompts, every prompt two authors.
function dealRound(ctx, pool) {
  const n = ctx.players.length;
  const prompts = [], assign = {};
  for (const p of ctx.players) assign[p.id] = [];
  for (let k = 0; k < n; k++) {
    const idx = pool.length ? pool.shift() : ctx.rng.int(PROMPTS.length);
    const a = ctx.players[k].id, b = ctx.players[(k + 1) % n].id;
    prompts.push({ text: PROMPTS[idx], authors: [a, b], answers: {}, votes: {}, gained: null });
    assign[a].push(k); assign[b].push(k);
  }
  return { prompts, assign, pool };
}
function startVoting(state, ctx) {
  for (const pr of state.prompts) for (const a of pr.authors) if (pr.answers[a] == null) pr.answers[a] = NO_ANSWER;
  state.phase = 'vote';
  state.vi = 0;
  state.deadline = ctx.now + VOTE_MS;
}
function tallyVotes(pr) {
  const t = [0, 0];
  for (const v of Object.values(pr.votes)) t[v]++;
  return t;
}
function revealPrompt(state, ctx) {
  const pr = state.prompts[state.vi];
  const t = tallyVotes(pr);
  const cast = t[0] + t[1];
  const eligible = ctx.players.filter((p) => active(p) && !pr.authors.includes(p.id)).length;
  pr.gained = {};
  pr.authors.forEach((a, i) => {
    let pts = t[i] * 100;
    if (t[i] > 0 && t[i] === cast && cast >= Math.max(1, eligible)) pts += 50;
    pr.gained[a] = pts;
    state.scores[a] += pts;
  });
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function nextPrompt(state, ctx) {
  if (state.vi + 1 < state.prompts.length) {
    state.vi++;
    state.phase = 'vote';
    state.deadline = ctx.now + VOTE_MS;
    return;
  }
  if (state.round + 1 >= ROUNDS) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} had the funniest quips with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.round++;
  Object.assign(state, dealRound(ctx, state.pool));
  state.vi = 0;
  state.phase = 'write';
  state.deadline = ctx.now + WRITE_MS;
}
