import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

const SLOTS = 4;
const COLORS = [
  { name: 'red', emoji: '🔴', hex: '#ff6b6b' },
  { name: 'orange', emoji: '🟠', hex: '#ff9f43' },
  { name: 'yellow', emoji: '🟡', hex: '#feca57' },
  { name: 'green', emoji: '🟢', hex: '#8ddc4a' },
  { name: 'blue', emoji: '🔵', hex: '#54a0ff' },
  { name: 'purple', emoji: '🟣', hex: '#a55eea' },
];
const MAX_GUESSES = 10;
const GAME_MS = 180000;
const REVEAL_MS = 6000;
const GRACE_MS = 30000;   // once someone cracks it, the rest get at most this long

const codeStr = (g) => g.map((c) => COLORS[c].emoji).join(' ');
const pegStr = (b, w) => '●'.repeat(b) + '○'.repeat(w) + '·'.repeat(SLOTS - b - w);

function feedback(guess, code) {
  let b = 0, w = 0;
  const cc = [0, 0, 0, 0, 0, 0], gc = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < SLOTS; i++) {
    if (guess[i] === code[i]) b++;
    else { cc[code[i]]++; gc[guess[i]]++; }
  }
  for (let c = 0; c < 6; c++) w += Math.min(cc[c], gc[c]);
  return { b, w };
}

function validGuess(g) {
  return Array.isArray(g) && g.length === SLOTS && g.every((c) => Number.isInteger(c) && c >= 0 && c < 6);
}

function consistent(code, history) {
  for (const h of history) { const f = feedback(h.g, code); if (f.b !== h.b || f.w !== h.w) return false; }
  return true;
}

function solverGuess(history, rng) {
  // Naive consistent solver: enumerate all 1296 codes, keep those matching every clue, pick one at random.
  const options = [];
  for (let n = 0; n < 1296; n++) {
    const code = [Math.floor(n / 216) % 6, Math.floor(n / 36) % 6, Math.floor(n / 6) % 6, n % 6];
    if (consistent(code, history)) options.push(code);
  }
  return options.length ? rng.pick(options) : [rng.int(6), rng.int(6), rng.int(6), rng.int(6)];
}

const GAME = {
  id: 'codebreaker',
  name: 'Code Breaker',
  emoji: '🔐',
  category: 'board',
  players: [1, 8],
  bots: true,
  minutes: 8,
  blurb: 'Everyone races to crack the same four-colour code from black-and-white peg clues.',
  howTo: [
    `A secret code of ${SLOTS} colours is set (6 colours, repeats allowed). Everyone guesses at the same time.`,
    'Build a guess by tapping colours into the four slots, then Submit. Tap a slot to clear it.',
    'Each guess earns pegs: a black peg for a right colour in the right place, a white peg for a right colour in the wrong place.',
    `You have ${MAX_GUESSES} guesses and ${GAME_MS / 60000} minutes. Fewest guesses to crack it wins; ties go to whoever cracked it first.`,
  ],

  setup(ctx) {
    const code = Array.from({ length: SLOTS }, () => ctx.rng.int(6));
    const players = {};
    for (const p of ctx.players) {
      players[p.id] = { history: [], draft: [null, null, null, null], done: null, crackedAt: null, nextAt: ctx.now + 4000 + ctx.rng.int(6000) };
    }
    return { code, players, phase: 'play', deadline: ctx.now + GAME_MS, startedAt: ctx.now };
  },

  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'play') return;
    const me = state.players[pid];
    if (!me || me.done) return;
    if (action.t === 'color') {
      const c = Number(action.c);
      if (!Number.isInteger(c) || c < 0 || c >= 6) return;
      const slot = me.draft.indexOf(null);
      if (slot < 0) return;
      me.draft[slot] = c;
      return;
    }
    if (action.t === 'slot') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= SLOTS) return;
      me.draft[i] = null;
      return;
    }
    if (action.t === 'clear') { me.draft = [null, null, null, null]; return; }
    if (action.t === 'submit') {
      if (me.draft.some((c) => c == null)) return;
      submit(state, pid, me.draft.slice(), ctx);
      return;
    }
    if (action.t === 'guess') {
      if (!validGuess(action.g)) return;
      submit(state, pid, action.g.slice(), ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'reveal') { if (ctx.now >= state.deadline) finish(state, ctx); return; }
    if (ctx.now >= state.deadline) { for (const p of ctx.players) { const me = state.players[p.id]; if (!me.done) me.done = 'timeout'; } startReveal(state, ctx); return; }
    checkEnd(state, ctx);
  },

  bot(state, pid, ctx) {
    if (state.over || state.phase !== 'play') return null;
    const me = state.players[pid];
    if (!me || me.done || ctx.now < me.nextAt) return null;
    me.nextAt = ctx.now + 8000 + ctx.rng.int(7000);
    return { t: 'guess', g: solverGuess(me.history, ctx.rng) };
  },

  board(state, ctx) {
    if (state.phase === 'reveal') {
      const cracked = ctx.players.filter((p) => state.players[p.id].done === 'cracked').sort((a, b) => cmp(state, a.id, b.id));
      return V.col([
        V.title('The code was', codeStr(state.code)),
        cracked.length ? V.scores(cracked.map((p, i) => ({ name: p.name, color: p.color, score: state.players[p.id].history.length, note: i === 0 ? 'guesses · cracked first' : 'guesses', highlight: i === 0 }))) : V.text('Nobody cracked it this time.', { center: true, muted: true, size: 'lg' }),
        V.timer(state.deadline, { label: 'results' }),
      ], { center: true });
    }
    const rows = ctx.players.map((p) => {
      const me = state.players[p.id];
      const last = me.history[me.history.length - 1];
      const status = me.done === 'cracked' ? '🔓 cracked!' : me.done === 'failed' ? 'out of guesses' : (p.connected === false && !p.bot ? 'away' : (last ? pegStr(last.b, last.w) : 'thinking…'));
      return { name: p.name, color: p.color, score: me.history.length, note: status, highlight: me.done === 'cracked' };
    });
    return V.col([
      V.row([V.badge('Crack the code'), V.badge(`${SLOTS} slots · 6 colours`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      V.text(`${'🔒 '.repeat(SLOTS).trim()}`, { size: 'xl', center: true }),
      V.text('● right colour, right place   ○ right colour, wrong place', { muted: true, center: true, size: 'sm' }),
      V.text('Guesses made and latest clue', { muted: true, size: 'sm', center: true }),
      V.scores(rows),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = state.players[pid];
    const items = [V.row([V.timer(state.deadline, state.phase === 'reveal' ? { label: 'results' } : undefined), V.badge(`Guess ${Math.min(me.history.length + 1, MAX_GUESSES)}/${MAX_GUESSES}`, 'gray')], { center: true, wrap: true })];
    if (state.phase === 'reveal') {
      items.push(V.text(me.done === 'cracked' ? `You cracked it in ${me.history.length}!` : 'Time to see the code', { size: 'lg', center: true, bold: true }));
      items.push(V.text(codeStr(state.code), { size: 'xl', center: true }));
    } else if (me.done === 'cracked') {
      items.push(V.text(`🔓 Cracked in ${me.history.length} guesses! Waiting for the others…`, { size: 'lg', center: true, color: 'green' }));
    } else if (me.done) {
      items.push(V.text('Out of guesses. The code will be revealed at the end.', { size: 'lg', center: true, muted: true }));
    } else {
      const full = me.draft.every((c) => c != null);
      items.push(V.text(full ? 'Submit your guess, or tap a slot to change it' : 'Build your guess: tap colours to fill the slots', { size: 'lg', center: true, bold: true }));
      items.push(V.grid(SLOTS, me.draft.map((c, i) => ({ emoji: c == null ? '▫️' : COLORS[c].emoji, label: c == null ? `slot ${i + 1}` : COLORS[c].name, action: { t: 'slot', i }, bg: c == null ? '#1f2b45' : undefined })), { size: 'md', gap: 6 }));
      items.push(V.grid(6, COLORS.map((col, c) => ({ emoji: col.emoji, action: { t: 'color', c }, disabled: full, dim: full })), { size: 'sm', gap: 6 }));
      items.push(V.row([
        V.button('Submit guess', { t: 'submit' }, { variant: 'primary', wide: true, disabled: !full }),
        V.button('Clear', { t: 'clear' }, { variant: 'ghost', small: true }),
      ], { center: true }));
    }
    if (me.history.length) {
      items.push(V.hr());
      items.push(V.text('Your guesses  (● right place · ○ wrong place)', { muted: true, size: 'sm' }));
      me.history.slice().reverse().forEach((h, k) => items.push(V.text(`${me.history.length - k}. ${codeStr(h.g)}   ${pegStr(h.b, h.w)}`, { size: 'md' })));
    }
    return V.col(items, { center: true });
  },
};
export default GAME;

function submit(state, pid, g, ctx) {
  const me = state.players[pid];
  if (me.history.length >= MAX_GUESSES) { me.done = 'failed'; return; }
  const { b, w } = feedback(g, state.code);
  me.history.push({ g, b, w, at: ctx.now });
  me.draft = [null, null, null, null];
  if (b === SLOTS) {
    me.done = 'cracked';
    me.crackedAt = ctx.now;
    state.deadline = Math.min(state.deadline, ctx.now + GRACE_MS);
  } else if (me.history.length >= MAX_GUESSES) me.done = 'failed';
  checkEnd(state, ctx);
}

// Order crackers: fewer guesses first, then earlier crack.
function cmp(state, a, b) {
  const A = state.players[a], B = state.players[b];
  return (A.history.length - B.history.length) || (A.crackedAt - B.crackedAt);
}

function checkEnd(state, ctx) {
  if (state.over || state.phase !== 'play') return;
  const active = ctx.players.filter((p) => !state.players[p.id].done && (p.bot || p.connected !== false));
  if (!active.length) { startReveal(state, ctx); return; }
  // Someone cracked it: end once nobody still playing could beat (or tie) their guess count.
  const crackers = ctx.players.filter((p) => state.players[p.id].done === 'cracked');
  if (crackers.length) {
    const best = Math.min(...crackers.map((p) => state.players[p.id].history.length));
    if (active.every((p) => state.players[p.id].history.length >= best)) startReveal(state, ctx);
  }
}

function startReveal(state, ctx) {
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}

function finish(state, ctx) {
  const crackers = ctx.players.filter((p) => state.players[p.id].done === 'cracked').sort((a, b) => cmp(state, a.id, b.id));
  const scores = {};
  for (const p of ctx.players) scores[p.id] = state.players[p.id].done === 'cracked' ? MAX_GUESSES + 1 - state.players[p.id].history.length : 0;
  if (!crackers.length) {
    // No scores here: the room would otherwise crown everyone on a 0-0 tie.
    state.over = { winners: [], summary: `Nobody cracked it. The code was ${codeStr(state.code)}.` };
    return;
  }
  const w = crackers[0];
  const n = state.players[w.id].history.length;
  const tied = crackers.filter((p) => state.players[p.id].history.length === n);
  state.over = {
    winners: [w.id], scores,
    summary: `${ctx.name(w.id)} cracked ${codeStr(state.code)} in ${n} guess${n === 1 ? '' : 'es'}${tied.length > 1 ? `, just ahead of ${fmtList(tied.slice(1).map((p) => p.name))}` : ''}.`,
  };
}
