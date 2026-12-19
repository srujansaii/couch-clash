import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

const CLUE_MS = 30000;
const PICK_MS = 30000;
const REVEAL_MS = 4000;
const MAX_ROUNDS = 8;
const SIZE = 5;
const MAX_TEXT = 60;

function cleanClue(t) {
  if (typeof t !== 'string') return '';
  const s = t.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  return s.split(' ').slice(0, 2).join(' ');
}
function hslToHex(h, s, l) {
  s /= 100; l /= 100;
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return `#${to(f(0))}${to(f(8))}${to(f(4))}`;
}
function makeBoard(offset) {
  const cells = [];
  for (let r = 0; r < SIZE; r++) {
    for (let c = 0; c < SIZE; c++) {
      const hue = (offset + c * 72 + r * 14) % 360;
      const light = 28 + r * 12; // 28..76
      cells.push(hslToHex(hue, 78, light));
    }
  }
  return cells;
}
const adjacent = (a, b) => {
  const ar = Math.floor(a / SIZE), ac = a % SIZE, br = Math.floor(b / SIZE), bc = b % SIZE;
  return a !== b && Math.abs(ar - br) <= 1 && Math.abs(ac - bc) <= 1;
};
const activeHumans = (ctx) => ctx.players.filter((p) => !p.bot && p.connected !== false);
const giverOf = (state, ctx) => ctx.players[state.round];

export default {
  id: 'huehints',
  name: 'Hue Hints',
  emoji: '🎨',
  category: 'party',
  players: [3, 10],
  bots: false,
  minutes: 8,
  blurb: 'Describe a colour in two words. Can your friends find the exact swatch?',
  howTo: [
    'The TV shows 25 colour swatches. The clue-giver secretly sees one of them.',
    'They type a one- or two-word clue. Everyone else taps the swatch they think it is.',
    'Exact swatch scores 3, a neighbouring swatch scores 1. The clue-giver scores 1 per exact hit.',
    'Everyone gives one clue. Highest score wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const rounds = Math.min(ctx.players.length, MAX_ROUNDS);
    const secrets = ctx.rng.shuffle(Array.from({ length: SIZE * SIZE }, (_, i) => i)).slice(0, rounds);
    return {
      board: makeBoard(ctx.rng.int(360)), rounds, round: 0, secrets, phase: 'clue', clue: '',
      picks: {}, gained: {}, scores, deadline: ctx.now + CLUE_MS, note: '',
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const giver = giverOf(state, ctx);
    if (state.phase === 'clue') {
      if (pid !== giver.id || action.t !== 'clue' || action.round !== state.round) return;
      const clue = cleanClue(action.text);
      if (!clue) return;
      state.clue = clue;
      state.phase = 'pick';
      state.deadline = ctx.now + PICK_MS;
    } else if (state.phase === 'pick') {
      if (pid === giver.id || action.t !== 'pick' || action.round !== state.round) return;
      if (state.picks[pid] != null) return;
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= SIZE * SIZE) return;
      state.picks[pid] = i;
      const everyone = activeHumans(ctx).filter((p) => p.id !== giver.id).every((p) => state.picks[p.id] != null);
      if (everyone) reveal(state, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const giver = giverOf(state, ctx);
    if (state.phase === 'clue' && giver.connected === false) { voidRound(state, ctx, `${giver.name} is away, round skipped.`); return; }
    if (ctx.now < state.deadline) return;
    if (state.phase === 'clue') voidRound(state, ctx, `${giver.name} did not give a clue.`);
    else if (state.phase === 'pick') reveal(state, ctx);
    else nextRound(state, ctx);
  },

  board(state, ctx) {
    const giver = giverOf(state, ctx);
    const secret = state.secrets[state.round];
    const head = V.row([V.badge(`Round ${state.round + 1} of ${state.rounds}`), V.players([{ name: giver.name, color: giver.color, status: 'clue-giver' }]), V.timer(state.deadline, state.phase === 'reveal' ? { label: 'next' } : {})], { center: true, wrap: true });
    if (state.phase === 'clue') {
      return V.col([head, V.title(`${giver.name} is thinking of a clue…`), swatchGrid(state, null, null, 'lg'), scoreboard(state, ctx)], { center: true });
    }
    if (state.phase === 'pick') {
      const picked = Object.keys(state.picks).length;
      return V.col([
        head,
        V.title(`Clue: “${state.clue}”`, 'Tap the matching swatch on your phone'),
        swatchGrid(state, null, null, 'lg'),
        V.text(`${picked} of ${ctx.players.length - 1} have picked`, { muted: true, center: true }),
      ], { center: true });
    }
    // reveal: show secret and everyone's picks
    const labels = {};
    for (const p of ctx.players) { const i = state.picks[p.id]; if (i != null) labels[i] = (labels[i] ? labels[i] + ', ' : '') + p.name; }
    return V.col([
      head,
      V.title(state.clue ? `“${state.clue}” was this one` : 'No clue this round', state.note),
      swatchGrid(state, state.clue ? secret : null, labels, 'lg'),
      scoreboard(state, ctx),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const giver = giverOf(state, ctx);
    const me = pid === giver.id;
    const secret = state.secrets[state.round];
    const head = V.row([V.badge(`R${state.round + 1}/${state.rounds}`), V.timer(state.deadline, state.phase === 'reveal' ? { label: 'next' } : {}), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'clue') {
      if (!me) return V.col([head, V.title(`Waiting for ${giver.name}…`, 'They are writing a colour clue'), swatchGrid(state, null, null, 'sm')], { center: true });
      return V.col([
        head,
        V.title('Describe the outlined colour', 'One or two words. Keep it secret!'),
        swatchGrid(state, secret, null, 'sm'),
        V.input({ t: 'clue', round: state.round }, { key: 'c' + state.round, placeholder: 'e.g. ripe mango', maxLen: MAX_TEXT, submitLabel: 'Send clue' }),
      ], { center: true });
    }
    if (state.phase === 'pick') {
      if (me) return V.col([head, V.title(`Your clue: “${state.clue}”`, `${Object.keys(state.picks).length} of ${ctx.players.length - 1} have picked`), swatchGrid(state, secret, null, 'sm')], { center: true });
      if (state.picks[pid] != null) return V.col([head, V.title('Pick locked in', 'Waiting for the others…'), swatchGrid(state, state.picks[pid], null, 'sm')], { center: true });
      return V.col([
        head,
        V.title(`Which swatch is “${state.clue}”?`, 'Tap one'),
        V.grid(SIZE, state.board.map((hex, i) => ({ bg: hex, label: '', action: { t: 'pick', i, round: state.round } })), { size: 'md', gap: 6 }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    const mine = state.picks[pid];
    const sub = me ? state.note : (mine == null ? 'You did not pick' : (mine === secret ? 'Exact hit!' : adjacent(mine, secret) ? 'Right next to it' : 'Not close'));
    return V.col([
      head,
      V.title(g ? `+${g} points` : 'No points this round', sub),
      swatchGrid(state, state.clue ? secret : null, mine != null ? { [mine]: 'you' } : null, 'sm'),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function swatchGrid(state, outline, labels, size) {
  return V.grid(SIZE, state.board.map((hex, i) => ({ bg: hex, outline: outline === i, label: labels && labels[i] ? labels[i] : '', textColor: '#0b0f1a' })), { size, gap: size === 'lg' ? 10 : 4 });
}
function scoreboard(state, ctx) {
  const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.gained[p.id] ? `+${state.gained[p.id]}` : '', highlight: !!state.gained[p.id] })).sort((a, b) => b.score - a.score);
  return V.scores(rows.slice(0, 8));
}
function reveal(state, ctx) {
  const giver = giverOf(state, ctx);
  const secret = state.secrets[state.round];
  let exact = 0;
  for (const p of ctx.players) {
    if (p.id === giver.id) continue;
    const i = state.picks[p.id];
    if (i == null) continue;
    let pts = 0;
    if (i === secret) { pts = 3; exact++; } else if (adjacent(i, secret)) pts = 1;
    if (pts) { state.scores[p.id] += pts; state.gained[p.id] = pts; }
  }
  if (exact) { state.scores[giver.id] += exact; state.gained[giver.id] = exact; }
  state.note = exact ? `${exact} exact hit${exact > 1 ? 's' : ''}.` : 'Nobody found the exact swatch.';
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function voidRound(state, ctx, note) {
  state.clue = '';
  state.note = note;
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
  state.phase = 'clue';
  state.clue = '';
  state.picks = {};
  state.gained = {};
  state.note = '';
  state.deadline = ctx.now + CLUE_MS;
}
