import { V } from '../core/view.js';
import { DRAW_WORDS } from '../data/drawwords.js';
import { fmtList } from '../core/util.js';
import { doodle } from '../core/botart.js';

const DRAW_MS = 60000;
const GUESS_MS = 40000;
const REVEAL_STEP_MS = 25000; // safety auto-advance if nobody taps Next
const VOTE_MS = 30000;
const MAX_STEPS = 8;
const MAX_TEXT = 60;

function cleanText(t) {
  if (typeof t !== 'string') return '';
  return t.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}
function cleanStrokes(s) {
  if (!Array.isArray(s)) return null;
  const out = [];
  for (const st of s.slice(0, 500)) {
    if (!st || typeof st !== 'object' || !Array.isArray(st.p)) continue;
    const p = [];
    for (const n of st.p.slice(0, 2000)) { if (typeof n === 'number' && Number.isFinite(n)) p.push(Math.round(n)); }
    if (p.length % 2) p.pop();
    if (p.length < 2) continue;
    const c = (typeof st.c === 'string' && /^(#[0-9a-f]{3,8}|[a-z]{3,20})$/i.test(st.c)) ? st.c : '#111';
    const w = (typeof st.w === 'number' && Number.isFinite(st.w)) ? Math.max(1, Math.min(40, Math.round(st.w))) : 6;
    out.push({ c, w, p });
  }
  return out;
}
const isDrawStep = (step) => step % 2 === 0;
// Chain i at step s is handled by the player seated (i + s) % N.
const handlerIndex = (chain, step, n) => (chain + step) % n;
const chainForPlayer = (seat, step, n) => ((seat - step) % n + n) % n;
const activeHumans = (ctx) => ctx.players.filter((p) => p.bot || p.connected !== false);

export default {
  id: 'sketchchain',
  name: 'Sketch Chain',
  emoji: '✏️',
  category: 'party',
  players: [4, 12],
  bots: true,
  minutes: 15,
  blurb: 'Draw a prompt, pass it on, guess what it was. Watch the chain fall apart.',
  howTo: [
    'Everyone gets a secret prompt and draws it on their phone.',
    'Your drawing passes to the next player, who guesses what it is. That guess passes on to be drawn again.',
    'When every chain is finished, the TV replays them one at a time. Anyone can tap Next.',
    'Vote for your favourite chain. Everyone who worked on a chain scores a point per vote it gets.',
  ],

  setup(ctx) {
    const n = ctx.players.length;
    const words = ctx.rng.shuffle(DRAW_WORDS);
    const chains = ctx.players.map((p, i) => ({ author: p.id, prompt: words[i % words.length], steps: [] }));
    return {
      phase: 'play', step: 0, totalSteps: Math.min(n, MAX_STEPS),
      chains, pending: {}, deadline: ctx.now + DRAW_MS,
      revealChain: 0, revealItem: 0, votes: {}, scores: null,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const seat = ctx.players.findIndex((p) => p.id === pid);
    if (seat < 0) return;
    if (state.phase === 'play') {
      if (state.pending[pid] != null) return;
      if (action.step !== state.step) return;
      if (isDrawStep(state.step)) {
        if (action.t !== 'draw') return;
        const strokes = cleanStrokes(action.strokes);
        if (!strokes) return;
        state.pending[pid] = { kind: 'draw', strokes };
      } else {
        if (action.t !== 'guess') return;
        const text = cleanText(action.text);
        if (!text) return;
        state.pending[pid] = { kind: 'guess', text };
      }
      if (activeHumans(ctx).every((p) => state.pending[p.id] != null)) commitStep(state, ctx);
    } else if (state.phase === 'reveal') {
      if (action.t !== 'next') return;
      advanceReveal(state, ctx);
    } else if (state.phase === 'vote') {
      if (action.t !== 'vote') return;
      const i = Number(action.chain);
      if (!Number.isInteger(i) || i < 0 || i >= state.chains.length) return;
      if (state.chains[i].author === pid) return;
      if (state.votes[pid] != null) return;
      state.votes[pid] = i;
      if (activeHumans(ctx).every((p) => state.votes[p.id] != null)) finish(state, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over) return null;
    const n = ctx.players.length;
    const seat = ctx.players.findIndex((p) => p.id === pid);
    if (state.phase === 'play') {
      if (seat < 0 || state.pending[pid] != null) return null;
      if (isDrawStep(state.step)) return { t: 'draw', step: state.step, strokes: doodle(ctx.rng, 4 + ctx.rng.int(5)) };
      // Bots "recognise" the subject sometimes; otherwise they guess another draw word.
      const chain = state.chains[chainForPlayer(seat, state.step, n)];
      const subject = state.step === 0 ? chain.prompt : (chain.steps[state.step - 2] ? (chain.steps[state.step - 2].text || chain.prompt) : chain.prompt);
      const text = ctx.rng.chance(0.4) ? subject : ctx.rng.pick(DRAW_WORDS.filter((w) => w !== subject));
      return { t: 'guess', step: state.step, text };
    }
    if (state.phase === 'vote') {
      if (state.votes[pid] != null) return null;
      const choices = state.chains.map((c, i) => i).filter((i) => state.chains[i].author !== pid);
      return choices.length ? { t: 'vote', chain: ctx.rng.pick(choices) } : null;
    }
    return null; // bots never tap Next during the replay; humans drive it (auto-advance covers the rest)
  },
  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now < state.deadline) return;
    if (state.phase === 'play') commitStep(state, ctx);
    else if (state.phase === 'reveal') advanceReveal(state, ctx);
    else if (state.phase === 'vote') finish(state, ctx);
  },

  board(state, ctx) {
    const n = ctx.players.length;
    if (state.phase === 'play') {
      const drawing = isDrawStep(state.step);
      return V.col([
        V.row([V.badge(`Step ${state.step + 1} of ${state.totalSteps}`), V.badge(drawing ? 'Drawing' : 'Guessing', drawing ? 'purple' : 'teal'), V.timer(state.deadline)], { center: true, wrap: true }),
        V.title(drawing ? (state.step === 0 ? 'Everyone draws their secret prompt' : 'Draw the guess you were handed') : 'Guess what the drawing shows'),
        V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.pending[p.id] ? 'done' : (p.connected === false ? 'away' : ''), dim: !state.pending[p.id] }))),
        V.text(`${Object.keys(state.pending).length} of ${n} finished`, { muted: true, center: true }),
      ], { center: true });
    }
    if (state.phase === 'reveal') {
      const chain = state.chains[state.revealChain];
      const items = [
        V.row([V.badge(`Chain ${state.revealChain + 1} of ${state.chains.length}`), V.timer(state.deadline, { label: 'auto next' })], { center: true }),
        V.text(`${ctx.name(chain.author)} started with:`, { muted: true, center: true }),
        V.text(chain.prompt, { size: 'xl', center: true, bold: true }),
      ];
      const shown = chain.steps.slice(0, state.revealItem);
      // Show the most recent few entries so the board does not overflow.
      const start = Math.max(0, shown.length - 2);
      shown.slice(start).forEach((s, k) => {
        const who = ctx.name(s.pid);
        const isLast = start + k === shown.length - 1;
        if (s.kind === 'draw') items.push(V.col([V.text(`${who} drew`, { muted: true, center: true, size: 'sm' }), V.sketch(s.strokes, { size: isLast ? 'lg' : 'sm' })], { center: true }));
        else items.push(V.text(`${who} guessed: “${s.text}”`, { size: isLast ? 'xl' : 'md', center: true, color: isLast ? 'yellow' : undefined }));
      });
      items.push(V.text(state.revealItem >= chain.steps.length ? 'End of chain. Anyone tap Next for the next chain.' : 'Anyone tap Next on their phone to continue.', { muted: true, center: true, size: 'sm' }));
      return V.col(items, { center: true });
    }
    if (state.phase === 'vote') {
      const rows = state.chains.map((c, i) => ({ name: `${i + 1}. ${c.prompt} → ${lastGuess(c)}`, color: ctx.color(c.author), score: Object.values(state.votes).filter((v) => v === i).length, note: 'votes' }));
      return V.col([
        V.row([V.title('Vote for your favourite chain'), V.timer(state.deadline)], { center: true, wrap: true }),
        V.scores(rows),
        V.text(`${Object.keys(state.votes).length} of ${n} voted`, { muted: true, center: true }),
      ], { center: true });
    }
    return V.col([V.title('Sketch Chain')]);
  },

  phone(state, pid, ctx) {
    const n = ctx.players.length;
    const seat = ctx.players.findIndex((p) => p.id === pid);
    if (state.phase === 'play') {
      const chainIdx = chainForPlayer(seat, state.step, n);
      const chain = state.chains[chainIdx];
      const waiting = activeHumans(ctx).filter((p) => !state.pending[p.id]).map((p) => p.name);
      if (state.pending[pid]) {
        return V.col([
          V.row([V.badge(`Step ${state.step + 1}/${state.totalSteps}`), V.timer(state.deadline)], { center: true }),
          V.title('Sent!', waiting.length ? `Waiting for ${fmtList(waiting.slice(0, 4))}${waiting.length > 4 ? ' and others' : ''}…` : 'Moving on…'),
        ], { center: true });
      }
      if (isDrawStep(state.step)) {
        const subject = state.step === 0 ? chain.prompt : chain.steps[state.step - 1].text;
        return V.col([
          V.row([V.badge(`Step ${state.step + 1}/${state.totalSteps}`), V.timer(state.deadline)], { center: true }),
          V.title(`Draw: ${subject}`, state.step === 0 ? 'Keep it secret!' : `${ctx.name(chain.steps[state.step - 1].pid)} guessed this`),
          V.draw({ t: 'draw', step: state.step }, { key: 'd' + state.step, seconds: DRAW_MS / 1000 }),
        ], { center: true });
      }
      const prev = chain.steps[state.step - 1];
      return V.col([
        V.row([V.badge(`Step ${state.step + 1}/${state.totalSteps}`), V.timer(state.deadline)], { center: true }),
        V.title('What is this?', `${ctx.name(prev.pid)} drew it`),
        V.sketch(prev.strokes),
        V.input({ t: 'guess', step: state.step }, { key: 'g' + state.step, placeholder: 'Your guess', maxLen: MAX_TEXT, submitLabel: 'Guess' }),
      ], { center: true });
    }
    if (state.phase === 'reveal') {
      const chain = state.chains[state.revealChain];
      const done = state.revealItem >= chain.steps.length;
      return V.col([
        V.title('Watch the TV', `Chain ${state.revealChain + 1} of ${state.chains.length}`),
        V.button(done ? (state.revealChain + 1 >= state.chains.length ? 'Go to voting' : 'Next chain') : 'Next', { t: 'next' }, { variant: 'primary', wide: true }),
        V.timer(state.deadline, { label: 'auto next' }),
      ], { center: true });
    }
    if (state.phase === 'vote') {
      if (state.votes[pid] != null) {
        return V.col([V.title('Vote cast', `You picked chain ${state.votes[pid] + 1}`), V.timer(state.deadline)], { center: true });
      }
      return V.col([
        V.row([V.title('Pick your favourite chain'), V.timer(state.deadline)], { center: true, wrap: true }),
        ...state.chains.map((c, i) => V.button(`${i + 1}. ${c.prompt} → ${lastGuess(c)}`, { t: 'vote', chain: i }, { wide: true, variant: 'soft', disabled: c.author === pid })),
      ], { center: true });
    }
    return V.col([V.title('Sketch Chain')]);
  },
};

function lastGuess(chain) {
  for (let i = chain.steps.length - 1; i >= 0; i--) if (chain.steps[i].kind === 'guess') return chain.steps[i].text;
  return '…';
}

function commitStep(state, ctx) {
  const n = ctx.players.length;
  const drawing = isDrawStep(state.step);
  state.chains.forEach((chain, i) => {
    const p = ctx.players[handlerIndex(i, state.step, n)];
    const sub = state.pending[p.id];
    if (drawing) chain.steps.push({ kind: 'draw', pid: p.id, strokes: sub && sub.kind === 'draw' ? sub.strokes : [] });
    else chain.steps.push({ kind: 'guess', pid: p.id, text: sub && sub.kind === 'guess' ? sub.text : '???' });
  });
  state.pending = {};
  state.step++;
  if (state.step >= state.totalSteps) {
    state.phase = 'reveal';
    state.revealChain = 0;
    state.revealItem = 0;
    state.deadline = ctx.now + REVEAL_STEP_MS;
    return;
  }
  state.deadline = ctx.now + (isDrawStep(state.step) ? DRAW_MS : GUESS_MS);
}

function advanceReveal(state, ctx) {
  const chain = state.chains[state.revealChain];
  if (state.revealItem < chain.steps.length) {
    state.revealItem++;
  } else if (state.revealChain + 1 < state.chains.length) {
    state.revealChain++;
    state.revealItem = 0;
  } else {
    state.phase = 'vote';
    state.votes = {};
    state.deadline = ctx.now + VOTE_MS;
    return;
  }
  state.deadline = ctx.now + REVEAL_STEP_MS;
}

function finish(state, ctx) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = 0;
  const tally = state.chains.map(() => 0);
  for (const v of Object.values(state.votes)) tally[v]++;
  state.chains.forEach((chain, i) => {
    if (!tally[i]) return;
    const crew = new Set([chain.author, ...chain.steps.map((s) => s.pid)]);
    for (const pid of crew) if (scores[pid] != null) scores[pid] += tally[i];
  });
  state.scores = scores;
  let best = 0, bestChain = -1;
  tally.forEach((t, i) => { if (t > best) { best = t; bestChain = i; } });
  const top = Math.max(0, ...Object.values(scores));
  const winners = top > 0 ? ctx.players.filter((p) => scores[p.id] === top).map((p) => p.id) : [];
  const summary = bestChain >= 0
    ? `Favourite chain: “${state.chains[bestChain].prompt}” became “${lastGuess(state.chains[bestChain])}”.`
    : 'No votes were cast.';
  state.over = { winners, scores, summary };
}
