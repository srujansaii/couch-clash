import { V } from '../core/view.js';
import { HOT_PROMPTS } from '../data/hotseat.js';
import { normalizeText, fmtList } from '../core/util.js';

const ANSWER_MS = 45000;
const VOTE_MS = 20000;
const REVEAL_MS = 5000;
const MAX_ROUNDS = 10;
const MAX_TEXT = 60;

function cleanText(t) {
  if (typeof t !== 'string') return '';
  return t.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}
function stem(s) {
  s = normalizeText(s);
  if (s.length > 4 && s.endsWith('ies')) return s.slice(0, -3) + 'y';
  if (s.length > 4 && /(s|x|z|ch|sh)es$/.test(s)) return s.slice(0, -2);
  if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1);
  return s;
}
const sameText = (a, b) => normalizeText(a) === normalizeText(b) || stem(a) === stem(b);
const activeHumans = (ctx) => ctx.players.filter((p) => !p.bot && p.connected !== false);
const hotOf = (state, ctx) => ctx.players[state.round];

export default {
  id: 'hotseat',
  name: 'Hot Seat',
  emoji: '🔥',
  category: 'party',
  players: [3, 12],
  bots: false,
  minutes: 10,
  blurb: 'One player answers a personal question. Everyone else predicts what they will say.',
  howTo: [
    'Each round one player takes the Hot Seat and gets a personal prompt. They type their honest answer.',
    'At the same time everyone else types what they think the Hot Seat player will say.',
    'Matching the real answer scores 3. If nobody matches, the Hot Seat player scores 2 for being unpredictable.',
    'The Hot Seat player then picks the funniest wrong guess for a bonus point. Everyone sits in the Hot Seat once.',
  ],

  setup(ctx) {
    const rounds = Math.min(ctx.players.length, MAX_ROUNDS);
    const prompts = ctx.rng.shuffle(HOT_PROMPTS).slice(0, rounds);
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    return {
      phase: 'answer', round: 0, rounds, prompts, answer: null, guesses: {}, matched: [], funny: null,
      gained: {}, scores, deadline: ctx.now + ANSWER_MS, note: '',
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const hot = hotOf(state, ctx);
    if (!ctx.player(pid)) return;
    if (state.phase === 'answer') {
      if (action.t !== 'say' || action.round !== state.round) return;
      const text = cleanText(action.text);
      if (!text) return;
      if (pid === hot.id) { if (state.answer != null) return; state.answer = text; }
      else { if (state.guesses[pid] != null) return; state.guesses[pid] = text; }
      const everyone = activeHumans(ctx).every((p) => (p.id === hot.id ? state.answer != null : state.guesses[p.id] != null));
      if (everyone) score(state, ctx);
    } else if (state.phase === 'vote') {
      if (pid !== hot.id || action.t !== 'funny') return;
      const who = action.pid;
      if (typeof who !== 'string' || who === hot.id || state.guesses[who] == null || state.matched.includes(who)) return;
      state.funny = who;
      state.scores[who] += 1;
      state.gained[who] = (state.gained[who] || 0) + 1;
      reveal(state, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const hot = hotOf(state, ctx);
    if (state.phase === 'vote' && hot.connected === false) { reveal(state, ctx); return; }
    if (ctx.now < state.deadline) return;
    if (state.phase === 'answer') score(state, ctx);
    else if (state.phase === 'vote') reveal(state, ctx);
    else nextRound(state, ctx);
  },

  board(state, ctx) {
    const hot = hotOf(state, ctx);
    const prompt = state.prompts[state.round];
    const head = V.row([V.badge(`Round ${state.round + 1} of ${state.rounds}`), V.players([{ name: hot.name, color: hot.color, status: 'hot seat' }]), V.timer(state.deadline, state.phase === 'reveal' ? { label: 'next' } : {})], { center: true, wrap: true });
    if (state.phase === 'answer') {
      const done = ctx.players.filter((p) => (p.id === hot.id ? state.answer != null : state.guesses[p.id] != null));
      return V.col([
        head,
        V.text(`${hot.name}:`, { muted: true, center: true }),
        V.text(prompt, { size: 'xl', center: true, bold: true }),
        V.text(`${hot.name} is typing the real answer. Everyone else: predict it!`, { muted: true, center: true }),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: done.includes(p) ? 'done' : '', dim: !done.includes(p) }))),
      ], { center: true });
    }
    if (state.phase === 'vote') {
      return V.col([
        head,
        V.text(prompt, { size: 'lg', center: true, bold: true }),
        V.title(`${hot.name} is picking the funniest wrong guess…`),
        ...wrongGuesses(state, ctx).map((g) => V.text(`${ctx.name(g.pid)}: “${g.text}”`, { center: true, size: 'lg' })),
      ], { center: true });
    }
    const rows = ctx.players.filter((p) => p.id !== hot.id).map((p) => {
      const g = state.guesses[p.id];
      const note = g == null ? 'no guess' : state.matched.includes(p.id) ? '✓ match' : state.funny === p.id ? '😂 funniest' : '';
      return { name: `${p.name}: ${g == null ? '—' : g}`, color: p.color, score: state.gained[p.id] || 0, note, highlight: !!state.gained[p.id] };
    });
    return V.col([
      head,
      V.text(prompt, { size: 'lg', center: true, muted: true }),
      V.text(state.answer != null ? `${hot.name} said: “${state.answer}”` : `${hot.name} gave no answer`, { size: 'xl', center: true, color: 'green' }),
      V.text(state.note, { muted: true, center: true }),
      V.scores(rows),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const hot = hotOf(state, ctx);
    const me = pid === hot.id;
    const prompt = state.prompts[state.round];
    const head = V.row([V.badge(`R${state.round + 1}/${state.rounds}`), V.timer(state.deadline, state.phase === 'reveal' ? { label: 'next' } : {}), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'answer') {
      const sent = me ? state.answer != null : state.guesses[pid] != null;
      if (sent) return V.col([head, V.title('Answer sent', 'Waiting for the others…')], { center: true });
      return V.col([
        head,
        V.title(me ? 'You are in the Hot Seat!' : `What will ${hot.name} say?`, prompt),
        V.input({ t: 'say', round: state.round }, { key: (me ? 'a' : 'g') + state.round, placeholder: me ? 'Your honest answer' : `Predict ${hot.name}'s answer`, maxLen: MAX_TEXT, submitLabel: me ? 'Answer' : 'Predict' }),
      ], { center: true });
    }
    if (state.phase === 'vote') {
      if (!me) return V.col([head, V.title(`${hot.name} is judging…`, 'Who had the funniest wrong guess?')], { center: true });
      return V.col([
        head,
        V.title('Pick the funniest wrong guess', 'They get a bonus point'),
        ...wrongGuesses(state, ctx).map((g) => V.button(`${g.text} — ${ctx.name(g.pid)}`, { t: 'funny', pid: g.pid }, { wide: true, variant: 'soft' })),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    return V.col([
      head,
      V.title(g ? `+${g} points` : 'No points this round', state.answer != null ? `${hot.name} said: ${state.answer}` : `${hot.name} gave no answer`),
      !me && state.guesses[pid] != null ? V.text(`You guessed: ${state.guesses[pid]}`, { center: true, muted: true }) : null,
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function wrongGuesses(state, ctx) {
  return ctx.players.filter((p) => state.guesses[p.id] != null && !state.matched.includes(p.id)).map((p) => ({ pid: p.id, text: state.guesses[p.id] }));
}
function score(state, ctx) {
  const hot = hotOf(state, ctx);
  state.matched = [];
  if (state.answer != null) {
    for (const p of ctx.players) {
      if (p.id === hot.id) continue;
      const g = state.guesses[p.id];
      if (g != null && sameText(g, state.answer)) { state.matched.push(p.id); state.scores[p.id] += 3; state.gained[p.id] = 3; }
    }
    if (!state.matched.length) { state.scores[hot.id] += 2; state.gained[hot.id] = 2; state.note = `Nobody saw that coming. ${hot.name} scores 2.`; }
    else state.note = `${fmtList(state.matched.map((m) => ctx.name(m)))} called it!`;
  } else {
    state.note = `${hot.name} did not answer in time.`;
  }
  if (wrongGuesses(state, ctx).length && hot.connected !== false) {
    state.phase = 'vote';
    state.deadline = ctx.now + VOTE_MS;
  } else reveal(state, ctx);
}
function reveal(state, ctx) {
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function nextRound(state, ctx) {
  if (state.round + 1 >= state.rounds) {
    const top = Math.max(0, ...Object.values(state.scores));
    const winners = top > 0 ? ctx.players.filter((p) => state.scores[p.id] === top).map((p) => p.id) : [];
    state.over = { winners, scores: { ...state.scores }, summary: winners.length ? `${fmtList(winners.map((w) => ctx.name(w)))} scored ${top}.` : 'Nobody scored a point!' };
    return;
  }
  state.round++;
  state.phase = 'answer';
  state.answer = null;
  state.guesses = {};
  state.matched = [];
  state.funny = null;
  state.gained = {};
  state.note = '';
  state.deadline = ctx.now + ANSWER_MS;
}
