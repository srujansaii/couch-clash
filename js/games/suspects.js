import { V } from '../core/view.js';

const LINEUP = 24;
const TURN_MS = 60000;
const MAX_TURNS = 40;   // safety cap

const NAMES = ['Marlo', 'Tessa', 'Quill', 'Bram', 'Odile', 'Fenwick', 'Juniper', 'Castor', 'Delphine', 'Rook', 'Sable', 'Thaddeus', 'Wren', 'Ignatius', 'Lark', 'Perpetua', 'Osric', 'Verity', 'Hollis', 'Mabry', 'Zinnia', 'Leopold', 'Calla', 'Dorian', 'Fable', 'Greer', 'Hesper', 'Idris', 'Jonquil', 'Kerensa', 'Linus', 'Nerissa', 'Orla', 'Pim', 'Rafferty', 'Seren', 'Tobiah', 'Una', 'Vesper', 'Wilder'];

const ATTRS = [
  { id: 'hair', label: 'Hair', values: ['black', 'brown', 'blond', 'red', 'white', 'none'], icon: { black: '⚫', brown: '🟤', blond: '🟡', red: '🔴', white: '⚪', none: '🥚' } },
  { id: 'eyes', label: 'Eyes', values: ['brown', 'blue', 'green'], icon: { brown: '🟫', blue: '🔵', green: '🟢' } },
  { id: 'glasses', label: 'Glasses', values: [true, false], icon: { true: '👓' } },
  { id: 'hat', label: 'Hat', values: [true, false], icon: { true: '🎩' } },
  { id: 'beard', label: 'Facial hair', values: [true, false], icon: { true: '🧔' } },
  { id: 'earrings', label: 'Earrings', values: [true, false], icon: { true: '💎' } },
];
const ATTR_BY_ID = Object.fromEntries(ATTRS.map((a) => [a.id, a]));

// Every question a player can ask: one per attribute value (booleans only ask the "yes" form).
const QUESTIONS = [];
for (const a of ATTRS) for (const v of a.values) {
  if (v === false) continue;
  QUESTIONS.push({ id: `${a.id}:${v}`, attr: a.id, value: v, label: typeof v === 'boolean' ? `${a.label}?` : `${a.label}: ${v}?` });
}
const Q_BY_ID = Object.fromEntries(QUESTIONS.map((q) => [q.id, q]));

function faceOf(c) {
  const h = ATTRS[0].icon[c.hair], e = ATTRS[1].icon[c.eyes];
  return `${c.hat ? '🎩' : ''}${c.glasses ? '👓' : ''}🧑${c.beard ? '🧔' : ''}${c.earrings ? '💎' : ''} ${h}${e}`;
}

function makeLineup(rng) {
  // Build every combination, shuffle, take a varied slice (distinct combos guaranteed).
  const combos = [];
  for (const hair of ATTRS[0].values) for (const eyes of ATTRS[1].values) for (const glasses of [true, false])
    for (const hat of [true, false]) for (const beard of [true, false]) for (const earrings of [true, false])
      combos.push({ hair, eyes, glasses, hat, beard, earrings });
  const picked = rng.shuffle(combos).slice(0, LINEUP);
  const names = rng.shuffle(NAMES).slice(0, LINEUP);
  return picked.map((c, i) => ({ ...c, name: names[i], face: faceOf(c) }));
}

const matches = (c, q) => c[q.attr] === q.value;
const remaining = (state, pid) => state.chars.map((_, i) => i).filter((i) => !state.crossed[pid][i]);
const opponentOf = (ctx, pid) => ctx.players.find((p) => p.id !== pid);

function bestQuestion(state, pid) {
  const rem = remaining(state, pid);
  const pool = rem.length ? rem : state.chars.map((_, i) => i);
  const asked = new Set(state.log.filter((l) => l.by === pid).map((l) => l.q));
  let best = null, bestGap = Infinity;
  for (const q of QUESTIONS) {
    if (asked.has(q.id)) continue;
    const yes = pool.filter((i) => matches(state.chars[i], q)).length;
    const gap = Math.abs(pool.length - 2 * yes);
    if (yes === 0 || yes === pool.length) continue; // tells us nothing
    if (gap < bestGap) { bestGap = gap; best = q; }
  }
  return best || QUESTIONS.find((q) => !asked.has(q.id)) || null;
}

// cautious = true for timed-out humans: never accuse while a question is still available,
// because their hand-crossed list may be wrong.
function botMove(state, pid, ctx, cautious = false) {
  if (state.over) return null;
  const cur = ctx.players[state.turn];
  if (!cur || cur.id !== pid) return null;
  const rem = remaining(state, pid);
  if (rem.length === 1 && !cautious) return { t: 'accuse', i: rem[0] };
  const q = bestQuestion(state, pid);
  if (q) return { t: 'ask', q: q.id };
  return { t: 'accuse', i: rem.length ? ctx.rng.pick(rem) : ctx.rng.int(LINEUP) };
}

const GAME = {
  id: 'suspects',
  name: 'Suspect Lineup',
  emoji: '🕵️',
  category: 'board',
  players: [2, 2],
  bots: true,
  minutes: 8,
  blurb: 'Two detectives, one lineup. Ask yes/no questions and name the other side\'s suspect first.',
  howTo: [
    `Both players see the same lineup of ${LINEUP} suspects. Each of you is secretly one of them.`,
    'On your turn ask one yes/no question about hair, eyes, glasses, hat, facial hair or earrings. The game answers truthfully about your opponent\'s suspect.',
    'Tap suspects on your phone to cross them out; the game also crosses out everyone ruled out by an answer.',
    'When you are sure, switch to Accuse mode and name the suspect. Right: you win. Wrong: you lose.',
  ],

  setup(ctx) {
    const chars = makeLineup(ctx.rng);
    const ids = ctx.rng.shuffle(chars.map((_, i) => i));
    const secret = {}, crossed = {}, mode = {}, pending = {};
    ctx.players.forEach((p, k) => { secret[p.id] = ids[k]; crossed[p.id] = chars.map(() => false); mode[p.id] = 'cross'; pending[p.id] = null; });
    return { chars, secret, crossed, mode, pending, turn: 0, turnNo: 1, log: [], deadline: ctx.now + TURN_MS };
  },

  act(state, pid, action, ctx) {
    if (state.over) return;
    if (!state.crossed[pid]) return;
    // Local, any-time actions: mode switch, cross-out, selecting an accusation target.
    if (action.t === 'mode') {
      state.mode[pid] = action.m === 'accuse' ? 'accuse' : 'cross';
      state.pending[pid] = null;
      return;
    }
    if (action.t === 'tap') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= LINEUP) return;
      if (state.mode[pid] === 'accuse') { if (!state.crossed[pid][i]) state.pending[pid] = i; }
      else state.crossed[pid][i] = !state.crossed[pid][i];
      return;
    }
    if (action.t === 'clearall') { state.crossed[pid] = state.chars.map(() => false); return; }
    if (action.t === 'cancel') { state.pending[pid] = null; state.mode[pid] = 'cross'; return; }
    // Turn actions.
    const cur = ctx.players[state.turn];
    if (!cur || cur.id !== pid) return;
    if (action.t === 'ask') {
      const q = Q_BY_ID[String(action.q)];
      if (!q) return;
      if (state.log.some((l) => l.by === pid && l.q === q.id)) return;
      ask(state, pid, q, ctx);
      return;
    }
    if (action.t === 'accuse') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= LINEUP) return;
      accuse(state, pid, i, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const cur = ctx.players[state.turn];
    if (!cur) return;
    const gone = !cur.bot && cur.connected === false;
    if (!gone && ctx.now < state.deadline) return;
    const a = botMove(state, cur.id, ctx, !cur.bot);
    if (!a) return;
    if (a.t === 'ask') ask(state, cur.id, Q_BY_ID[a.q], ctx);
    else accuse(state, cur.id, a.i, ctx);
  },

  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const cur = ctx.players[state.turn];
    const lines = state.log.slice(-8).map((l) => V.text(`${ctx.name(l.by)} asked "${Q_BY_ID[l.q].label}" — ${l.a ? 'Yes' : 'No'}`, { size: 'sm', color: l.a ? 'green' : 'red' }));
    return V.col([
      V.row([V.badge(`Turn ${state.turnNo}`), V.timer(state.deadline)], { center: true }),
      V.row([V.players([{ name: cur.name, color: cur.color }]), V.text(`${cur.name} is investigating`, { size: 'lg' })], { center: true, wrap: true }),
      V.row(ctx.players.map((p) => V.badge(`${p.name}: ${remaining(state, p.id).length} suspects left`, undefined)), { center: true, wrap: true }),
      V.grid(8, state.chars.map((c) => ({ emoji: c.face, label: c.name })), { size: 'sm', gap: 4 }),
      lines.length ? V.hr() : null,
      ...(lines.length ? lines : [V.text('No questions asked yet.', { muted: true, center: true, size: 'sm' })]),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = ctx.players[state.turn];
    const mine = cur.id === pid;
    const me = state.chars[state.secret[pid]];
    const opp = opponentOf(ctx, pid);
    const rem = remaining(state, pid);
    const accusing = state.mode[pid] === 'accuse';
    const pend = state.pending[pid];
    const asked = new Set(state.log.filter((l) => l.by === pid).map((l) => l.q));
    const lastAnswer = state.log.length ? state.log[state.log.length - 1] : null;
    const items = [
      V.row([V.timer(state.deadline), V.badge(`${rem.length} left`, 'gray')], { center: true, wrap: true }),
      V.text(mine ? (accusing ? 'Your turn: tap a suspect to accuse' : 'Your turn: ask a question or accuse') : `Waiting for ${cur.name}…`, { size: 'lg', center: true, bold: mine }),
      V.text(`You are ${me.name} ${me.face} (keep it secret)`, { muted: true, size: 'sm', center: true }),
    ];
    if (lastAnswer) items.push(V.text(`${lastAnswer.by === pid ? 'You' : ctx.name(lastAnswer.by)} asked "${Q_BY_ID[lastAnswer.q].label}" — ${lastAnswer.a ? 'Yes' : 'No'}`, { size: 'sm', center: true, color: lastAnswer.a ? 'green' : 'red' }));
    if (mine && !accusing) {
      items.push(V.text(`Ask about ${opp ? opp.name : 'your opponent'}'s suspect`, { muted: true, size: 'sm' }));
      items.push(V.grid(3, QUESTIONS.map((q) => ({ label: q.label, action: { t: 'ask', q: q.id }, disabled: asked.has(q.id), dim: asked.has(q.id) })), { size: 'sm', gap: 4 }));
    }
    if (mine) {
      if (accusing && pend != null) {
        items.push(V.row([
          V.button(`Accuse ${state.chars[pend].name}!`, { t: 'accuse', i: pend }, { variant: 'danger', wide: true }),
          V.button('Cancel', { t: 'cancel' }, { variant: 'ghost' }),
        ], { center: true }));
      } else {
        items.push(V.button(accusing ? 'Back to crossing out' : '🕵️ Accuse someone', { t: 'mode', m: accusing ? 'cross' : 'accuse' }, { variant: accusing ? 'ghost' : 'soft', wide: true }));
      }
    }
    items.push(V.text(accusing ? 'Tap the suspect you want to accuse' : 'Tap suspects to cross them out', { muted: true, size: 'sm' }));
    items.push(V.grid(4, state.chars.map((c, i) => ({
      emoji: c.face, label: c.name, action: { t: 'tap', i },
      dim: state.crossed[pid][i], disabled: accusing && state.crossed[pid][i],
      bg: pend === i ? '#5a2a2a' : (state.crossed[pid][i] ? '#111827' : undefined),
      color: pend === i ? 'red' : undefined,
    })), { size: 'sm', gap: 4 }));
    items.push(V.button('Uncross everyone', { t: 'clearall' }, { variant: 'ghost', small: true }));
    return V.col(items, { center: true });
  },
};
export default GAME;

function ask(state, pid, q, ctx) {
  const opp = opponentOf(ctx, pid);
  const target = state.chars[state.secret[opp.id]];
  const a = matches(target, q);
  state.log.push({ by: pid, q: q.id, a });
  if (state.log.length > 60) state.log.shift();
  // Auto cross-out for the asker.
  state.chars.forEach((c, i) => { if (matches(c, q) !== a) state.crossed[pid][i] = true; });
  state.pending[pid] = null;
  endTurn(state, ctx);
}

function accuse(state, pid, i, ctx) {
  const opp = opponentOf(ctx, pid);
  const right = state.secret[opp.id] === i;
  const named = state.chars[i].name;
  const truth = state.chars[state.secret[opp.id]].name;
  state.over = right
    ? { winners: [pid], summary: `${ctx.name(pid)} correctly accused ${named} after ${state.turnNo} turns.` }
    : { winners: [opp.id], summary: `${ctx.name(pid)} accused ${named}, but ${ctx.name(opp.id)} was ${truth}. ${ctx.name(opp.id)} wins.` };
}

function endTurn(state, ctx) {
  state.turn = 1 - state.turn;
  state.turnNo++;
  if (state.turnNo > MAX_TURNS) {
    const a = ctx.players[0], b = ctx.players[1];
    const ra = remaining(state, a.id).length, rb = remaining(state, b.id).length;
    const winners = ra < rb ? [a.id] : rb < ra ? [b.id] : [];
    state.over = { winners, summary: winners.length ? `The case went cold; ${ctx.name(winners[0])} had the shortest list of suspects.` : 'The case went cold with no arrest.' };
    return;
  }
  state.deadline = ctx.now + TURN_MS;
}
