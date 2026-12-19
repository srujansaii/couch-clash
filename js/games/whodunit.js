import { V } from '../core/view.js';

// Mansion Mystery: deduce who did it, with what, and where.
const TURN_MS = 120000;
const DC_MS = 45000;
const SHOW_MS = 30000;
const MAX_TURNS = 120;
const GAME_MS = 45 * 60000; // the case goes cold after 45 minutes

const SUSPECTS = ['Prof. Vale', 'Lady Ashcombe', 'Dr. Thorne', 'Capt. Reyes', 'Miss Juniper', 'Mr. Oyelaran'];
const TOOLS = ['Letter Opener', 'Fire Poker', 'Garden Shears', 'Antique Clock', 'Silk Scarf', 'Brass Trophy'];
const ROOMS = ['Observatory', 'Wine Cellar', 'Music Room', 'Greenhouse', 'Portrait Gallery', 'Boathouse', 'Trophy Hall', 'Scullery', 'Reading Nook'];
const ROOM_EMOJI = ['🔭', '🍷', '🎻', '🌿', '🖼️', '🚣', '🏆', '🧽', '📚'];
// card ids: suspects 0-5, tools 6-11, rooms 12-20
const S0 = 0, T0 = 6, R0 = 12, NCARDS = 21;
const kindOf = (id) => (id < T0 ? 's' : id < R0 ? 't' : 'r');
const cardName = (id) => (id < T0 ? SUSPECTS[id] : id < R0 ? TOOLS[id - T0] : ROOMS[id - R0]);
const KINDS = { s: { label: 'Suspects', base: S0, n: 6 }, t: { label: 'Tools', base: T0, n: 6 }, r: { label: 'Rooms', base: R0, n: 9 } };

const cur = (state, ctx) => ctx.players[state.turn].id;
function log(state, text) { state.log.push(text); if (state.log.length > 7) state.log.shift(); }
function setDeadlines(state, ctx, ms = TURN_MS) { state.deadline = ctx.now + ms; state.dcDeadline = ctx.now + Math.min(ms, DC_MS); }
// cards a player has not ruled out, per kind
function candidates(state, pid, kind) {
  const k = KINDS[kind];
  const out = [];
  for (let id = k.base; id < k.base + k.n; id++) {
    if (state.hands[pid].includes(id) || state.seen[pid].includes(id) || state.notes[pid][id]) continue;
    out.push(id);
  }
  return out;
}
// who must act right now
function actor(state, ctx) {
  if (state.phase === 'show') return state.sugg.shower;
  return cur(state, ctx);
}
function nextTurn(state, ctx) {
  if (state.over) return;
  state.turns++;
  if (state.turns >= MAX_TURNS) { state.over = { winners: [], summary: 'The trail went cold. Nobody solved the mystery.' }; return; }
  const n = ctx.players.length;
  for (let k = 1; k <= n; k++) {
    const j = (state.turn + k) % n;
    if (!state.out[ctx.players[j].id]) { state.turn = j; break; }
  }
  state.phase = 'move';
  state.pick = { s: null, t: null, r: null };
  state.sugg = null;
  setDeadlines(state, ctx);
}
function resolveSuggestion(state, ctx, pid) {
  const { s, t, r } = state.pick;
  const n = ctx.players.length;
  const me = ctx.players.findIndex((p) => p.id === pid);
  const text = `${ctx.name(pid)} suggests ${SUSPECTS[s]} with the ${TOOLS[t]} in the ${ROOMS[r]}`;
  for (let k = 1; k < n; k++) {
    const other = ctx.players[(me + k) % n].id;
    const cands = [S0 + s, T0 + t, R0 + r].filter((id) => state.hands[other].includes(id));
    if (!cands.length) continue;
    state.sugg = { by: pid, s, t, r, shower: other, cands, text };
    if (cands.length === 1) return showCard(state, ctx, other, cands[0]);
    state.phase = 'show';
    setDeadlines(state, ctx, SHOW_MS);
    return;
  }
  log(state, `${text} — nobody could show a card!`);
  // a bot that holds none of the three now knows the solution
  if (ctx.player(pid)?.bot) for (const id of [S0 + s, T0 + t, R0 + r]) if (!state.hands[pid].includes(id)) {
    const k = KINDS[kindOf(id)];
    for (let o = k.base; o < k.base + k.n; o++) if (o !== id) state.notes[pid][o] = true;
  }
  state.sugg = { by: pid, s, t, r, shower: null, cands: [], text };
  state.phase = 'after';
  setDeadlines(state, ctx);
}
function showCard(state, ctx, shower, cardId) {
  const by = state.sugg.by;
  if (!state.seen[by].includes(cardId)) state.seen[by].push(cardId);
  state.shown[by] = { from: shower, card: cardId };
  log(state, `${state.sugg.text} — ${ctx.name(shower)} showed a card.`);
  state.phase = 'after';
  setDeadlines(state, ctx);
}
function resolveAccusation(state, ctx, pid) {
  const { s, t, r } = state.pick;
  const sol = state.solution;
  const text = `${SUSPECTS[s]} with the ${TOOLS[t]} in the ${ROOMS[r]}`;
  if (s === sol.s && t === sol.t && r === sol.r) {
    log(state, `${ctx.name(pid)} accuses ${text} — correct!`);
    state.over = { winners: [pid], summary: `${ctx.name(pid)} solved it: ${text}.` };
    return;
  }
  log(state, `${ctx.name(pid)} accuses ${text} — wrong! ${ctx.name(pid)} is out.`);
  state.out[pid] = true;
  if (ctx.players.every((p) => state.out[p.id])) {
    state.over = { winners: [], summary: `Everyone accused wrongly. It was ${SUSPECTS[sol.s]} with the ${TOOLS[sol.t]} in the ${ROOMS[sol.r]}.` };
    return;
  }
  nextTurn(state, ctx);
}

function botAction(state, pid, ctx) {
  if (state.over || actor(state, ctx) !== pid) return null;
  const rng = ctx.rng;
  if (state.phase === 'show') {
    const prior = state.sugg.cands.find((c) => state.seen[state.sugg.by].includes(c));
    return { t: 'show', c: prior != null ? prior : rng.pick(state.sugg.cands) };
  }
  const cs = candidates(state, pid, 's'), ct = candidates(state, pid, 't'), cr = candidates(state, pid, 'r');
  const solved = cs.length === 1 && ct.length === 1 && cr.length === 1;
  const anyR = ROOMS.map((_, i) => R0 + i), anyS = SUSPECTS.map((_, i) => S0 + i), anyT = TOOLS.map((_, i) => T0 + i);
  switch (state.phase) {
    case 'move': return { t: 'room', r: rng.pick(cr.length ? cr : anyR) - R0 };
    case 'suggest':
      if (state.pick.s == null) return { t: 'pick', k: 's', i: rng.pick(cs.length ? cs : anyS) - S0 };
      if (state.pick.t == null) return { t: 'pick', k: 't', i: rng.pick(ct.length ? ct : anyT) - T0 };
      return { t: 'suggest' };
    case 'after': return solved ? { t: 'accuse' } : { t: 'end' };
    case 'accuse':
      if (!solved) return { t: 'cancel' };
      if (state.pick.s !== cs[0] - S0) return { t: 'pick', k: 's', i: cs[0] - S0 };
      if (state.pick.t !== ct[0] - T0) return { t: 'pick', k: 't', i: ct[0] - T0 };
      if (state.pick.r !== cr[0] - R0) return { t: 'pick', k: 'r', i: cr[0] - R0 };
      return { t: 'confirm' };
    default: return null;
  }
}

const game = {
  id: 'whodunit',
  name: 'Mansion Mystery',
  emoji: '🔍',
  category: 'board',
  players: [3, 6],
  bots: true,
  minutes: 20,
  blurb: 'Who did it, with what, and where? Suggest, see cards, deduce, accuse.',
  howTo: [
    'One suspect, one tool and one room are hidden in the case file. All other cards are dealt out.',
    'On your turn, tap any room to go there, then suggest a suspect and a tool. Going round from you, the first player holding one of those three cards shows it to you privately.',
    'Cross things off in your notebook. Cards you hold and cards shown to you are marked for you.',
    'After suggesting you may accuse. Right: you win. Wrong: you are out, but you still show cards to others.',
    'If nobody solves it in 120 turns (or 45 minutes), the case goes cold.',
  ],

  setup(ctx) {
    const rng = ctx.rng;
    const s = rng.int(6), t = rng.int(6), r = rng.int(9);
    const deck = rng.shuffle(Array.from({ length: NCARDS }, (_, i) => i).filter((id) => id !== S0 + s && id !== T0 + t && id !== R0 + r));
    const st = { solution: { s, t, r }, hands: {}, seen: {}, notes: {}, shown: {}, pos: {}, out: {}, turn: 0, phase: 'move', pick: { s: null, t: null, r: null }, sugg: null, turns: 0, endsAt: ctx.now + GAME_MS, log: [], deadline: 0, dcDeadline: 0 };
    ctx.players.forEach((p) => { st.hands[p.id] = []; st.seen[p.id] = []; st.notes[p.id] = {}; st.pos[p.id] = null; st.out[p.id] = false; });
    deck.forEach((id, i) => st.hands[ctx.players[i % ctx.players.length].id].push(id));
    for (const p of ctx.players) st.hands[p.id].sort((a, b) => a - b);
    setDeadlines(st, ctx);
    return st;
  },
  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object' || !state.hands[pid]) return;
    if (action.t === 'note') {
      const id = Number(action.id);
      if (!Number.isInteger(id) || id < 0 || id >= NCARDS) return;
      if (state.hands[pid].includes(id) || state.seen[pid].includes(id)) return;
      if (state.notes[pid][id]) delete state.notes[pid][id]; else state.notes[pid][id] = true;
      return;
    }
    if (state.phase === 'show') {
      if (action.t !== 'show' || state.sugg.shower !== pid) return;
      const c = Number(action.c);
      if (!state.sugg.cands.includes(c)) return;
      showCard(state, ctx, pid, c);
      return;
    }
    if (cur(state, ctx) !== pid || state.out[pid]) return;
    switch (action.t) {
      case 'room': {
        if (state.phase !== 'move') return;
        const r = Number(action.r);
        if (!Number.isInteger(r) || r < 0 || r >= 9) return;
        state.pos[pid] = r;
        state.pick = { s: null, t: null, r };
        state.phase = 'suggest';
        setDeadlines(state, ctx);
        return;
      }
      case 'pick': {
        if (state.phase !== 'suggest' && state.phase !== 'accuse') return;
        const k = action.k, i = Number(action.i);
        if (!KINDS[k] || !Number.isInteger(i) || i < 0 || i >= KINDS[k].n) return;
        if (state.phase === 'suggest' && k === 'r') return;
        state.pick[k] = i;
        return;
      }
      case 'suggest':
        if (state.phase !== 'suggest' || state.pick.s == null || state.pick.t == null) return;
        resolveSuggestion(state, ctx, pid);
        return;
      case 'accuse':
        if (state.phase !== 'after') return;
        state.phase = 'accuse';
        state.pick = { s: null, t: null, r: null };
        setDeadlines(state, ctx);
        return;
      case 'cancel':
        if (state.phase !== 'accuse') return;
        state.phase = 'after';
        return;
      case 'confirm':
        if (state.phase !== 'accuse' || state.pick.s == null || state.pick.t == null || state.pick.r == null) return;
        resolveAccusation(state, ctx, pid);
        return;
      case 'end':
        if (state.phase !== 'after') return;
        nextTurn(state, ctx);
        return;
      default: return;
    }
  },
  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now >= state.endsAt) { state.over = { winners: [], summary: `The case went cold. It was ${SUSPECTS[state.solution.s]} with the ${TOOLS[state.solution.t]} in the ${ROOMS[state.solution.r]}.` }; return; }
    const pid = actor(state, ctx);
    const p = ctx.player(pid);
    const dc = p && p.connected === false && !p.bot;
    if (ctx.now >= state.deadline || (dc && ctx.now >= state.dcDeadline)) {
      const before = state.turns, phase0 = state.phase;
      for (let k = 0; k < 10 && !state.over && state.turns === before && actor(state, ctx) === pid && (state.phase === phase0 || phase0 !== 'show'); k++) {
        const a = botAction(state, pid, ctx);
        if (!a) break;
        game.act(state, pid, a, ctx);
      }
      if (!state.over && state.turns === before && state.phase !== 'show' && actor(state, ctx) === pid) { log(state, `${ctx.name(pid)} ran out of time.`); nextTurn(state, ctx); }
      if (!state.over) setDeadlines(state, ctx, state.phase === 'show' ? SHOW_MS : TURN_MS);
    }
  },
  bot(state, pid, ctx) { return botAction(state, pid, ctx); },

  board(state, ctx) {
    const who = actor(state, ctx);
    const status = state.phase === 'show' ? `${ctx.name(who)} is choosing a card to show ${ctx.name(state.sugg.by)}…`
      : state.phase === 'move' ? `${ctx.name(who)} is choosing a room…`
        : state.phase === 'suggest' ? `${ctx.name(who)} is making a suggestion in the ${ROOMS[state.pick.r]}…`
          : state.phase === 'accuse' ? `${ctx.name(who)} is preparing an accusation!`
            : `${ctx.name(who)} is deciding whether to accuse…`;
    return V.col([
      V.row([V.text(status, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true }),
      V.grid(3, ROOMS.map((name, i) => {
        const here = ctx.players.filter((p) => state.pos[p.id] === i);
        return { label: name, emoji: here.length ? here.map((p) => p.name[0].toUpperCase()).join('') : ROOM_EMOJI[i], bg: here.length ? here[0].color : undefined };
      }), { size: 'lg', gap: 8 }),
      V.players(ctx.players.map((p) => ({ name: `${p.name} · ${state.hands[p.id].length} cards`, color: p.color, status: state.out[p.id] ? 'out' : p.id === cur(state, ctx) ? 'turn' : '', dim: state.out[p.id] || p.connected === false }))),
      V.hr(),
      V.col(state.log.length ? state.log.slice(-6).map((l) => V.text(l, { size: 'sm', muted: true })) : [V.text('The investigation begins.', { muted: true })], { gap: 2 }),
    ], { center: true, gap: 8 });
  },

  phone(state, pid, ctx) {
    const myTurn = cur(state, ctx) === pid && !state.out[pid];
    const items = [];
    const pickGrid = (kind, allowed) => V.grid(2, Array.from({ length: KINDS[kind].n }, (_, i) => {
      const id = KINDS[kind].base + i;
      const mark = state.hands[pid].includes(id) ? ' (mine)' : state.seen[pid].includes(id) ? ' (seen)' : state.notes[pid][id] ? ' ✗' : '';
      return { label: cardName(id) + mark, outline: state.pick[kind] === i, dim: !!mark, action: allowed ? { t: 'pick', k: kind, i } : undefined };
    }), { size: 'sm', gap: 4 });
    if (state.phase === 'show' && state.sugg.shower === pid) {
      items.push(V.text(`${ctx.name(state.sugg.by)} suggested ${SUSPECTS[state.sugg.s]}, ${TOOLS[state.sugg.t]}, ${ROOMS[state.sugg.r]}. Choose a card to show them.`, { size: 'lg', center: true }));
      items.push(V.timer(state.deadline));
      items.push(V.row(state.sugg.cands.map((c) => V.button(cardName(c), { t: 'show', c }, { variant: 'primary' })), { center: true, wrap: true }));
    } else if (state.out[pid]) {
      items.push(V.text('You are out of the running, but you still show cards when asked.', { size: 'lg', center: true }));
    } else if (!myTurn) {
      const who = actor(state, ctx);
      items.push(V.text(state.phase === 'show' ? `${ctx.name(who)} is showing a card to ${ctx.name(state.sugg.by)}…` : `Waiting for ${ctx.name(who)}…`, { size: 'lg', center: true }));
    } else if (state.phase === 'move') {
      items.push(V.text('Your turn: tap a room to go there', { size: 'lg', center: true }));
      items.push(V.timer(state.deadline));
      items.push(V.grid(3, ROOMS.map((name, i) => ({ label: name, emoji: ROOM_EMOJI[i], action: { t: 'room', r: i }, dim: state.hands[pid].includes(R0 + i) || state.seen[pid].includes(R0 + i) || !!state.notes[pid][R0 + i] })), { size: 'sm', gap: 4 }));
    } else if (state.phase === 'suggest') {
      items.push(V.text(`Your turn: suggest a suspect and tool in the ${ROOMS[state.pick.r]}`, { size: 'lg', center: true }));
      items.push(V.timer(state.deadline));
      items.push(V.text('Suspect', { muted: true, size: 'sm' })); items.push(pickGrid('s', true));
      items.push(V.text('Tool', { muted: true, size: 'sm' })); items.push(pickGrid('t', true));
      items.push(V.button('Make suggestion', { t: 'suggest' }, { variant: 'primary', wide: true, disabled: state.pick.s == null || state.pick.t == null }));
    } else if (state.phase === 'after') {
      const sh = state.shown[pid];
      items.push(V.text(state.sugg && state.sugg.shower ? `${ctx.name(state.sugg.shower)} showed you: ${cardName(sh.card)}` : 'Nobody could show a card!', { size: 'lg', center: true }));
      items.push(V.timer(state.deadline));
      items.push(V.row([V.button('Accuse!', { t: 'accuse' }, { variant: 'danger' }), V.button('End turn', { t: 'end' }, { variant: 'primary' })], { center: true }));
    } else if (state.phase === 'accuse') {
      items.push(V.text('Accusation: pick all three. Wrong and you are out!', { size: 'lg', center: true }));
      items.push(V.timer(state.deadline));
      items.push(V.text('Suspect', { muted: true, size: 'sm' })); items.push(pickGrid('s', true));
      items.push(V.text('Tool', { muted: true, size: 'sm' })); items.push(pickGrid('t', true));
      items.push(V.text('Room', { muted: true, size: 'sm' })); items.push(pickGrid('r', true));
      items.push(V.row([V.button('Confirm accusation', { t: 'confirm' }, { variant: 'danger', disabled: state.pick.s == null || state.pick.t == null || state.pick.r == null }), V.button('Cancel', { t: 'cancel' }, { variant: 'ghost' })], { center: true }));
    }
    items.push(V.hr());
    items.push(V.text(`Your cards: ${state.hands[pid].map(cardName).join(', ')}`, { size: 'sm' }));
    items.push(V.text('Notebook · tap to cross off', { muted: true, size: 'sm' }));
    for (const kind of ['s', 't', 'r']) {
      items.push(V.text(KINDS[kind].label, { muted: true, size: 'sm' }));
      items.push(V.grid(3, Array.from({ length: KINDS[kind].n }, (_, i) => {
        const id = KINDS[kind].base + i;
        const mine = state.hands[pid].includes(id), seen = state.seen[pid].includes(id), x = !!state.notes[pid][id];
        return { label: `${mine ? '🂠 ' : seen ? '👁 ' : x ? '✗ ' : ''}${cardName(id)}`, dim: mine || seen || x, action: mine || seen ? undefined : { t: 'note', id } };
      }), { size: 'sm', gap: 4 }));
    }
    return V.col(items, { gap: 8 });
  },
};

export default game;
