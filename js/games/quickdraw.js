import { V } from '../core/view.js';
import { DRAW_WORDS } from '../data/drawwords.js';
import { normalizeText, fmtList } from '../core/util.js';
import { doodleStroke } from '../core/botart.js';

const CHOOSE_MS = 15000;
const DRAW_MS = 60000;
const GUESS_MS = 45000;
const REVEAL_MS = 4000;
const MAX_ROUNDS = 10;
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
function stem(s) {
  s = normalizeText(s);
  if (s.length > 4 && s.endsWith('ies')) return s.slice(0, -3) + 'y';
  if (s.length > 4 && /(s|x|z|ch|sh)es$/.test(s)) return s.slice(0, -2);
  if (s.length > 3 && s.endsWith('s') && !s.endsWith('ss')) return s.slice(0, -1);
  return s;
}
const sameWord = (a, b) => normalizeText(a) === normalizeText(b) || stem(a) === stem(b);
const activeHumans = (ctx) => ctx.players.filter((p) => !p.bot && p.connected !== false);
const BOT_STROKES = 7;
const artistOf = (state, ctx) => ctx.players[state.round];

export default {
  id: 'quickdraw',
  name: 'Quick Draw',
  emoji: '🎨',
  category: 'party',
  players: [3, 12],
  bots: true,
  minutes: 10,
  blurb: 'One player draws a secret word, everyone else races to guess it.',
  howTo: [
    'The artist picks one of three words and has a minute to draw it. The sketch shows on the TV as it grows.',
    'Everyone else types guesses on their phone as soon as the first line appears.',
    'First correct guess scores 3, the artist gets 2, later correct guesses score 1.',
    'Everyone is the artist once. Highest score wins.',
  ],

  setup(ctx) {
    const rounds = Math.min(ctx.players.length, MAX_ROUNDS);
    const words = ctx.rng.shuffle(DRAW_WORDS);
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const options = [];
    for (let r = 0; r < rounds; r++) options.push(words.slice(r * 3, r * 3 + 3));
    return {
      phase: 'choose', round: 0, rounds, options, word: null, strokes: null,
      correct: [], wrong: [], guessed: {}, gained: {}, note: '',
      scores, deadline: ctx.now + CHOOSE_MS,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const artist = artistOf(state, ctx);
    if (state.phase === 'choose') {
      if (pid !== artist.id || action.t !== 'pick') return;
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= state.options[state.round].length) return;
      startDrawing(state, ctx, state.options[state.round][i]);
    } else if (state.phase === 'draw' && pid === artist.id) {
      if (action.t !== 'draw' || action.round !== state.round) return;
      const strokes = cleanStrokes(action.strokes);
      if (!strokes) return;
      state.strokes = strokes;
      if (action.live) return; // streamed while drawing: the TV updates, guessing stays open
      state.phase = 'guess';
      state.deadline = ctx.now + GUESS_MS;
    } else if (state.phase === 'draw' || state.phase === 'guess') {
      if (pid === artist.id || action.t !== 'guess' || action.round !== state.round) return;
      if (state.guessed[pid] || !state.strokes) return;
      const text = cleanText(action.text);
      if (!text) return;
      if (sameWord(text, state.word)) {
        state.guessed[pid] = true;
        const first = state.correct.length === 0;
        const pts = first ? 3 : 1;
        state.correct.push(pid);
        state.scores[pid] += pts;
        state.gained[pid] = (state.gained[pid] || 0) + pts;
        if (first) { state.scores[artist.id] += 2; state.gained[artist.id] = (state.gained[artist.id] || 0) + 2; }
        const everyone = activeHumans(ctx).filter((p) => p.id !== artist.id).every((p) => state.guessed[p.id]);
        if (everyone) reveal(state, ctx, 'Everyone got it!');
      } else {
        state.wrong.push({ pid, text });
        if (state.wrong.length > 30) state.wrong.shift();
      }
    }
  },

  bot(state, pid, ctx) {
    if (state.over) return null;
    const artist = artistOf(state, ctx);
    if (pid === artist.id) {
      if (state.phase === 'choose') return { t: 'pick', i: ctx.rng.int(state.options[state.round].length) };
      if (state.phase === 'draw') {
        // Add one stroke per call so the sketch grows on the TV, then send the finished drawing.
        const strokes = (state.strokes || []).slice();
        if (strokes.length >= BOT_STROKES) return { t: 'draw', round: state.round, strokes };
        strokes.push(doodleStroke(ctx.rng, strokes.length));
        return { t: 'draw', round: state.round, strokes, live: true };
      }
      return null;
    }
    if ((state.phase === 'draw' || state.phase === 'guess') && state.strokes && !state.guessed[pid]) {
      // Chance of the right answer grows as the sketch fills in; wrong guesses are other draw words.
      const seen = state.strokes.length;
      const mine = state.wrong.filter((w) => w.pid === pid).length;
      if (mine >= 3 && !ctx.rng.chance(0.25)) return null;
      const pRight = state.phase === 'guess' ? 0.3 : Math.min(0.22, 0.03 * seen);
      if (ctx.rng.chance(pRight)) return { t: 'guess', round: state.round, text: state.word };
      if (ctx.rng.chance(0.45)) return null;
      const others = DRAW_WORDS.filter((w) => w !== state.word);
      return { t: 'guess', round: state.round, text: ctx.rng.pick(others) };
    }
    return null;
  },
  tick(state, ctx) {
    if (state.over) return;
    const artist = artistOf(state, ctx);
    if ((state.phase === 'choose' || state.phase === 'draw') && artist.connected === false) {
      reveal(state, ctx, `${artist.name} is away, round skipped.`);
      return;
    }
    if (ctx.now < state.deadline) return;
    if (state.phase === 'choose') startDrawing(state, ctx, state.options[state.round][0]);
    else if (state.phase === 'draw') reveal(state, ctx, `${artist.name} ran out of time. No drawing this round.`);
    else if (state.phase === 'guess') reveal(state, ctx, state.correct.length ? 'Time is up!' : 'Nobody guessed it.');
    else nextRound(state, ctx);
  },

  board(state, ctx) {
    const artist = artistOf(state, ctx);
    const head = V.row([V.badge(`Round ${state.round + 1} of ${state.rounds}`), V.players([{ name: artist.name, color: artist.color, status: 'artist' }]), V.timer(state.deadline)], { center: true, wrap: true });
    if (state.phase === 'choose') {
      return V.col([head, V.title(`${artist.name} is choosing a word…`), scoreboard(state, ctx)], { center: true });
    }
    if (state.phase === 'draw' && !state.strokes) {
      return V.col([head, V.title(`${artist.name} is drawing…`, 'The sketch shows up here as they draw'), scoreboard(state, ctx)], { center: true });
    }
    if (state.phase === 'draw' || state.phase === 'guess') {
      const recent = state.wrong.slice(-4).map((w) => `${ctx.name(w.pid)}: ${w.text}`);
      return V.col([
        head,
        V.text(blanks(state.word), { size: 'lg', center: true, muted: true }),
        V.sketch(state.strokes, { size: 'lg' }),
        V.players(ctx.players.filter((p) => p.id !== artist.id).map((p) => ({ name: p.name, color: p.color, status: state.guessed[p.id] ? 'got it' : '', dim: !state.guessed[p.id] }))),
        recent.length ? V.text(recent.join('  ·  '), { muted: true, center: true, size: 'sm' }) : null,
      ], { center: true });
    }
    return V.col([
      V.row([V.badge(`Round ${state.round + 1} of ${state.rounds}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(`The word was: ${state.word || '—'}`, { size: 'xl', center: true, color: 'green' }),
      state.strokes ? V.sketch(state.strokes) : null,
      V.text(state.note, { muted: true, center: true }),
      scoreboard(state, ctx),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const artist = artistOf(state, ctx);
    const me = pid === artist.id;
    const head = V.row([V.badge(`R${state.round + 1}/${state.rounds}`), V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'choose') {
      if (!me) return V.col([head, V.title(`Waiting for ${artist.name}…`, 'They are choosing a word')], { center: true });
      return V.col([
        head,
        V.title('Pick a word to draw'),
        ...state.options[state.round].map((w, i) => V.button(w, { t: 'pick', i }, { variant: 'primary', wide: true })),
      ], { center: true });
    }
    if (state.phase === 'draw' && me) {
      return V.col([
        head,
        V.title(`Draw: ${state.word}`, `${state.correct.length ? state.correct.length + ' guessed it · ' : ''}It shows live on the TV. Tap Done when finished`),
        V.draw({ t: 'draw', round: state.round }, { key: 'd' + state.round, seconds: DRAW_MS / 1000, live: true }),
      ], { center: true });
    }
    if (state.phase === 'draw' && !state.strokes) return V.col([head, V.title(`${artist.name} is drawing…`, 'Get ready to guess')], { center: true });
    if (state.phase === 'draw' || state.phase === 'guess') {
      if (me) return V.col([head, V.title(`They are guessing: ${state.word}`, `${state.correct.length} correct so far`), V.sketch(state.strokes, { size: 'sm' })], { center: true });
      if (state.guessed[pid]) return V.col([head, V.title(`Correct! +${state.gained[pid] || 0}`, 'Waiting for the others…')], { center: true });
      return V.col([
        head,
        V.title('Guess the drawing', blanks(state.word)),
        V.sketch(state.strokes, { size: 'sm' }),
        V.input({ t: 'guess', round: state.round }, { key: 'q' + state.round, placeholder: 'Type a guess', maxLen: MAX_TEXT, submitLabel: 'Guess', keepFocus: true }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    return V.col([
      V.row([V.badge(`R${state.round + 1}/${state.rounds}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.title(g ? `+${g} points` : (me ? 'Round over' : 'Not this time'), `The word was: ${state.word || '—'}`),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function blanks(word) {
  return String(word || '').split(' ').map((w) => '_ '.repeat(w.length).trim()).join('   ');
}
function scoreboard(state, ctx) {
  const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.gained[p.id] ? `+${state.gained[p.id]}` : '', highlight: !!state.gained[p.id] })).sort((a, b) => b.score - a.score);
  return V.scores(rows.slice(0, 8));
}
function startDrawing(state, ctx, word) {
  state.word = word;
  state.phase = 'draw';
  state.deadline = ctx.now + DRAW_MS;
}
function reveal(state, ctx, note) {
  state.phase = 'reveal';
  state.note = note;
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
  state.phase = 'choose';
  state.word = null;
  state.strokes = null;
  state.correct = [];
  state.wrong = [];
  state.guessed = {};
  state.gained = {};
  state.note = '';
  state.deadline = ctx.now + CHOOSE_MS;
}
