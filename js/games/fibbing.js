import { V } from '../core/view.js';
import { FIBS } from '../data/fibs.js';
import { fmtList, winnersByScore, normalizeText } from '../core/util.js';

const ROUNDS = 6;
const WRITE_MS = 45000;
const PICK_MS = 30000;
const REVEAL_MS = 6000;
const MAX_LEN = 40;
const TRUTH_PTS = 1000;
const FOOL_PTS = 500;
const GUESSED_TRUTH_PTS = 500;

const clean = (t) => (typeof t === 'string' ? t.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, MAX_LEN) : '');
const active = (p) => p.bot || p.connected !== false;

export default {
  id: 'fibbing',
  name: 'Fibbing',
  emoji: '🤥',
  category: 'party',
  players: [3, 12],
  bots: true,
  minutes: 12,
  blurb: 'Invent a convincing fake answer to a strange fact, then spot the truth.',
  howTo: ['The TV shows an odd fact with a blank. Type a believable fake answer on your phone.', 'All the fakes and the real answer are shuffled. Pick the one you think is true (not your own).', 'Finding the truth earns 1000. Every player fooled by your fake earns you 500.', 'If your fake happens to be the truth, you get 500 straight away.', 'Six rounds. Most points wins.'],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    return { fibs: ctx.rng.shuffle(FIBS).slice(0, ROUNDS), i: 0, phase: 'write', deadline: ctx.now + WRITE_MS, fakes: {}, options: [], picks: {}, gained: {}, scores };
  },
  act(state, pid, action, ctx) {
    if (state.over || !action) return;
    if (state.phase === 'write' && action.t === 'fake') {
      if (state.fakes[pid] != null) return;
      const text = clean(action.text);
      if (!text) return;
      state.fakes[pid] = text;
      if (ctx.players.every((p) => !active(p) || state.fakes[p.id] != null)) startPicking(state, ctx);
      return;
    }
    if (state.phase === 'pick' && action.t === 'pick') {
      if (state.picks[pid] != null) return;
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= state.options.length) return;
      if (state.options[i].authors.includes(pid)) return;
      state.picks[pid] = i;
      if (ctx.players.every((p) => !active(p) || state.picks[p.id] != null)) reveal(state, ctx);
    }
  },
  bot(state, pid, ctx) {
    if (state.over) return null;
    const fib = state.fibs[state.i];
    if (state.phase === 'write') {
      if (state.fakes[pid] != null) return null;
      const taken = new Set(Object.values(state.fakes).map(normalizeText));
      const pool = (fib.fakes || []).filter((f) => !taken.has(normalizeText(f)));
      const text = pool.length ? ctx.rng.pick(pool) : ctx.rng.pick(fib.fakes || [String(ctx.rng.int(90) + 10)]);
      return { t: 'fake', text };
    }
    if (state.phase === 'pick') {
      if (state.picks[pid] != null) return null;
      const opts = state.options.map((o, i) => ({ o, i })).filter(({ o }) => !o.authors.includes(pid));
      if (!opts.length) return null;
      // Bots spot the truth about a third of the time; otherwise they fall for a fake.
      const truth = opts.find(({ o }) => o.truth);
      const fakes = opts.filter(({ o }) => !o.truth);
      const pick = truth && (ctx.rng.chance(0.35) || !fakes.length) ? truth : ctx.rng.pick(fakes);
      return { t: 'pick', i: pick.i };
    }
    return null;
  },
  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'write') startPicking(state, ctx);
    else if (state.phase === 'pick') reveal(state, ctx);
    else next(state, ctx);
  },
  board(state, ctx) {
    const fib = state.fibs[state.i];
    const head = V.row([V.badge(`Round ${state.i + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined })], { center: true });
    if (state.phase === 'write') {
      return V.col([
        head,
        V.text(fib.prompt, { size: 'xl', center: true }),
        V.text('Make up a believable answer on your phone', { muted: true, center: true }),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.fakes[p.id] != null ? 'done' : 'fibbing…', dim: !active(p) }))),
      ], { center: true });
    }
    if (state.phase === 'pick') {
      const picked = ctx.players.filter((p) => state.picks[p.id] != null).length;
      return V.col([
        head,
        V.text(fib.prompt, { size: 'lg', center: true }),
        V.grid(state.options.length > 4 ? 3 : 2, state.options.map((o, i) => ({ label: `${i + 1}. ${o.text}`, bg: '#1f2b45' })), { size: 'md', gap: 10, maxWidth: 1000 }),
        V.text(`${picked} of ${ctx.players.length} have chosen`, { muted: true, center: true }),
      ], { center: true });
    }
    const rows = state.options.map((o, i) => {
      const pickers = ctx.players.filter((p) => state.picks[p.id] === i).map((p) => p.name);
      return { name: `${i + 1}. ${o.text}${o.truth ? ' ✓' : ''}`, color: o.truth ? 'green' : (o.authors.length ? ctx.color(o.authors[0]) : 'gray'), score: pickers.length, note: o.truth ? 'THE TRUTH' : `by ${fmtList(o.authors.map((a) => ctx.name(a)))}${pickers.length ? ' — fooled ' + fmtList(pickers) : ''}`, highlight: o.truth };
    });
    const top = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.gained[p.id] ? `+${state.gained[p.id]}` : '' })).sort((a, b) => b.score - a.score).slice(0, 6);
    return V.col([
      head,
      V.text(fib.prompt.replace('___', fib.answer.toUpperCase()), { size: 'lg', center: true }),
      V.scores(rows),
      V.spacer('sm'),
      V.text('Leaderboard', { muted: true, size: 'sm' }),
      V.scores(top),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const fib = state.fibs[state.i];
    const head = V.row([V.badge(`R${state.i + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'write') {
      const mine = state.fakes[pid];
      return V.col([
        head,
        V.text(mine != null ? 'Fib sent! Waiting for the others…' : 'Write a convincing fake answer', { size: 'lg', center: true }),
        V.text(fib.prompt, { center: true }),
        mine != null ? V.text(`✓ ${mine}`, { center: true, color: 'green' }) : V.input({ t: 'fake' }, { key: `f${state.i}`, placeholder: 'Your fake answer…', maxLen: MAX_LEN, submitLabel: 'Send' }),
      ], { center: true });
    }
    if (state.phase === 'pick') {
      if (state.picks[pid] != null) return V.col([head, V.text(`You picked ${state.picks[pid] + 1}. Waiting for the others…`, { size: 'lg', center: true })], { center: true });
      return V.col([
        head,
        V.text('Which one is the truth?', { size: 'lg', center: true }),
        V.text(fib.prompt, { muted: true, center: true, size: 'sm' }),
        V.grid(1, state.options.map((o, i) => { const own = o.authors.includes(pid); return { label: `${i + 1}. ${o.text}${own ? ' (yours)' : ''}`, bg: own ? '#1f2b45' : 'blue', textColor: own ? undefined : '#0b0f1a', action: own ? undefined : { t: 'pick', i }, disabled: own, dim: own }; }), { size: 'md', gap: 8 }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    const pick = state.picks[pid];
    const gotTruth = pick != null && state.options[pick] && state.options[pick].truth;
    return V.col([
      head,
      V.text(g > 0 ? `+${g}` : 'No points this round', { size: 'xl', center: true, color: g > 0 ? 'green' : 'red' }),
      V.text(gotTruth ? '✓ You found the truth!' : (pick != null ? '✗ You fell for a fib' : '⏰ You did not pick'), { center: true }),
      V.text(`Truth: ${fib.answer}`, { center: true, muted: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function startPicking(state, ctx) {
  const fib = state.fibs[state.i];
  const truthKey = normalizeText(fib.answer);
  const byKey = {};
  state.gained = {};
  for (const p of ctx.players) {
    const text = state.fakes[p.id];
    if (text == null) continue;
    const k = normalizeText(text);
    if (!k) continue;
    if (k === truthKey) { state.gained[p.id] = GUESSED_TRUTH_PTS; state.scores[p.id] += GUESSED_TRUTH_PTS; continue; }
    if (!byKey[k]) byKey[k] = { text, authors: [], truth: false };
    byKey[k].authors.push(p.id);
  }
  const options = Object.values(byKey);
  options.push({ text: fib.answer, authors: [], truth: true });
  state.options = ctx.rng.shuffle(options);
  state.picks = {};
  state.phase = 'pick';
  state.deadline = ctx.now + PICK_MS;
}
function reveal(state, ctx) {
  for (const p of ctx.players) {
    const i = state.picks[p.id];
    if (i == null) continue;
    const o = state.options[i];
    if (!o) continue;
    if (o.truth) { state.gained[p.id] = (state.gained[p.id] || 0) + TRUTH_PTS; state.scores[p.id] += TRUTH_PTS; continue; }
    for (const a of o.authors) { state.gained[a] = (state.gained[a] || 0) + FOOL_PTS; state.scores[a] += FOOL_PTS; }
  }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function next(state, ctx) {
  if (state.i + 1 >= state.fibs.length) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} out-fibbed everyone with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.i++;
  state.phase = 'write';
  state.fakes = {};
  state.options = [];
  state.picks = {};
  state.gained = {};
  state.deadline = ctx.now + WRITE_MS;
}
