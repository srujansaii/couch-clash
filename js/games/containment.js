import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

// Containment: a co-operative outbreak game on a 16-city network. Everyone
// wins together by finding all four cures, or loses together.
const REGIONS = [
  { name: 'Azure Coast', color: 'blue' }, { name: 'Amber Plains', color: 'yellow' },
  { name: 'Crimson Reach', color: 'red' }, { name: 'Verdant Hills', color: 'green' },
];
// Index = position in a 4x4 grid (row-major). Regions are the four 2x2 blocks.
const CITIES = [
  'Marrowgate', 'Coldspire', 'Dunebridge', 'Saffron Hill',
  'Northwick Bay', 'Fjordhaven', 'Oasis Reach', 'Sunmere',
  'Emberfall', 'Redwater', 'Mossholt', 'Fernvale',
  'Ashmoor', 'Scarlet Harbor', 'Greenwater', 'Thistlemere',
].map((name, i) => ({ name, reg: (Math.floor(i / 4) < 2 ? 0 : 2) + (i % 4 < 2 ? 0 : 1) }));
const EDGES = [
  [0, 1], [0, 4], [1, 5], [4, 5], [2, 3], [2, 6], [3, 7], [6, 7],
  [8, 9], [8, 12], [9, 13], [12, 13], [10, 11], [10, 14], [11, 15], [14, 15],
  [1, 2], [5, 6], [4, 8], [5, 9], [6, 10], [7, 11], [9, 10], [13, 14],
  [0, 3], [12, 15], [5, 10],
];
const ADJ = CITIES.map(() => []);
for (const [a, b] of EDGES) { ADJ[a].push(b); ADJ[b].push(a); }
const ACTIONS = 4, MAX_LABS = 4, HAND_MAX = 7, LOSE_OUTBREAKS = 8, TURN_CAP = 80, CURE_CARDS = 4;
const RATE = [2, 2, 3, 3, 4];
const TURN_MS = 45000, AFK_MS = 120000;
const SURGE = -1;
// Infection happens after every player's turn, so with more players the network
// turns over faster; scale the per-turn rate to keep a round comparable.
const rate = (state) => { const base = RATE[Math.min(state.alarm, RATE.length - 1)]; return state.nPlayers <= 2 ? base : Math.max(1, Math.ceil((base * 2) / state.nPlayers)); };
const cityName = (i) => CITIES[i].name;
const regColor = (i) => REGIONS[CITIES[i].reg].color;
const dots = (n) => (n ? '🦠'.repeat(n) : '✓');

function regionCounts(hand) { const c = [0, 0, 0, 0]; for (const card of hand) c[CITIES[card].reg]++; return c; }
function infect(state, city, visited) {
  if (state.lvl[city] === 0 && state.cures[CITIES[city].reg]) return; // cured regions stay clean once cleared
  if (state.lvl[city] < 3) { state.lvl[city]++; return; }
  if (visited.has(city)) return;
  visited.add(city);
  state.outbreaks++;
  log(state, `Outbreak in ${cityName(city)}!`);
  for (const nb of ADJ[city]) infect(state, nb, visited);
}
function addInfection(state, city, amount) { for (let i = 0; i < amount; i++) infect(state, city, new Set()); }
function nextInfectionCard(state, ctx) {
  if (!state.infDeck.length) { state.infDeck = ctx.rng.shuffle(state.infDiscard); state.infDiscard = []; }
  return state.infDeck.shift();
}
// Breadth-first: first step from `from` towards the nearest city in `targets`.
function stepToward(from, targets) {
  if (targets.has(from)) return null;
  const prev = Array(CITIES.length).fill(-1);
  prev[from] = from;
  const q = [from];
  while (q.length) {
    const c = q.shift();
    if (targets.has(c)) { let x = c; while (prev[x] !== from) x = prev[x]; return x; }
    for (const nb of ADJ[c]) if (prev[nb] < 0) { prev[nb] = c; q.push(nb); }
  }
  return null;
}
function log(state, text) { state.log.push(text); if (state.log.length > 5) state.log.shift(); }
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && (p.connected === false || p.bot)) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function lose(state, ctx, why) {
  state.over = { winners: [], summary: `${why} The team found ${state.cures.filter(Boolean).length} of 4 cures.` };
}
function win(state, ctx) {
  state.over = { winners: ctx.players.map((p) => p.id), summary: `All four cures found with ${state.deck.length} cards to spare. ${fmtList(ctx.players.map((p) => p.name))} saved the network!` };
}
function drawPhase(state, pid, ctx) {
  const me = state.players[pid];
  for (let i = 0; i < 2; i++) {
    if (!state.deck.length) { lose(state, ctx, 'The supply deck ran out.'); return; }
    const card = state.deck.pop();
    if (card === SURGE) {
      state.alarm++;
      const city = state.infDeck.length ? state.infDeck.pop() : nextInfectionCard(state, ctx);
      log(state, `Surge! ${cityName(city)} floods with infection.`);
      addInfection(state, city, 3);
      state.infDiscard.push(city);
      state.infDeck = [...ctx.rng.shuffle(state.infDiscard), ...state.infDeck];
      state.infDiscard = [];
      state.discard.push(card);
    } else me.hand.push(card);
  }
  while (me.hand.length > HAND_MAX) {
    const counts = regionCounts(me.hand);
    const worth = (c) => (state.cures[CITIES[c].reg] ? -1 : counts[CITIES[c].reg]);
    let drop = 0;
    me.hand.forEach((c, i) => { if (worth(c) < worth(me.hand[drop])) drop = i; });
    state.discard.push(me.hand.splice(drop, 1)[0]);
    log(state, `${ctx.name(pid)} had too many cards and dropped one.`);
  }
  if (state.outbreaks >= LOSE_OUTBREAKS) { lose(state, ctx, 'Too many outbreaks.'); return; }
  const n = rate(state);
  for (let i = 0; i < n; i++) {
    const city = nextInfectionCard(state, ctx);
    if (city == null) break;
    addInfection(state, city, 1);
    state.infDiscard.push(city);
  }
  if (state.outbreaks >= LOSE_OUTBREAKS) { lose(state, ctx, 'Too many outbreaks.'); return; }
  state.turnCount++;
  if (state.turnCount >= TURN_CAP) { lose(state, ctx, 'Time ran out.'); return; }
  state.turn = (state.turn + 1) % ctx.players.length;
  state.actions = ACTIONS;
  startTurn(state, ctx);
}
function spend(state, pid, ctx) {
  state.actions--;
  if (state.actions <= 0) drawPhase(state, pid, ctx);
}

export default {
  id: 'containment',
  name: 'Containment',
  emoji: '🧪',
  category: 'board',
  players: [2, 4],
  bots: true,
  minutes: 20,
  blurb: 'Work together: treat outbreaks across 16 cities and research four cures before the network collapses.',
  howTo: [
    'Everyone wins or loses together. Sixteen cities in four regions carry an infection level from 0 to 3.',
    'On your turn take 4 actions: move to a linked city, treat (lower your city by 1), build a lab (max 4), or research a cure at a lab by discarding 4 cards from one region.',
    'Then you draw 2 supply cards. A Surge card raises the alarm, dumps 3 infection on a city and reshuffles the infection discards back on top. After that, 2–4 cities gain 1 infection each (fewer per turn with 3–4 players, since turns come round faster).',
    'A city pushed past level 3 breaks out: it stays at 3 and every neighbour gains 1 (chain reactions count once per city).',
    'Once a region is cured, treating any of its cities clears it completely and clean cities there stay clean.',
    'Win when all four cures are found. Lose at 8 outbreaks or if the supply deck runs out. Your hand holds 7 cards at most.',
  ],

  setup(ctx) {
    const lvl = Array(CITIES.length).fill(0);
    let infDeck = ctx.rng.shuffle(CITIES.map((_, i) => i));
    const infDiscard = [];
    // 9 cities start infected: one hot spot at 3, three at 2, five at 1.
    const START = [3, 2, 2, 2, 1, 1, 1, 1, 1];
    for (let i = 0; i < START.length; i++) { const c = infDeck.shift(); lvl[c] = START[i]; infDiscard.push(c); }
    let deck = ctx.rng.shuffle(CITIES.flatMap((_, i) => [i, i, i]));
    const players = {};
    for (const p of ctx.players) players[p.id] = { hand: [deck.pop(), deck.pop()], at: 0 };
    // One surge per quarter of the deck so they never come back to back.
    const quarter = Math.ceil(deck.length / 4), piles = [];
    for (let i = 0; i < 4; i++) piles.push(ctx.rng.shuffle([...deck.slice(i * quarter, (i + 1) * quarter), SURGE]));
    deck = piles.flat();
    return {
      nPlayers: ctx.players.length, lvl, labs: [0], cures: [false, false, false, false], outbreaks: 0, alarm: 0,
      deck, discard: [], infDeck, infDiscard, players,
      turn: 0, actions: ACTIONS, turnCount: 0, log: ['The first lab stands in Marrowgate.'],
      turnStart: ctx.now, deadline: ctx.now + TURN_MS,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (ctx.players[state.turn].id !== pid) return;
    const me = state.players[pid];
    if (!me) return;
    switch (action.t) {
      case 'move': {
        const to = Number(action.to);
        if (!Number.isInteger(to) || !ADJ[me.at].includes(to)) return;
        me.at = to;
        spend(state, pid, ctx);
        return;
      }
      case 'treat': {
        if (state.lvl[me.at] <= 0) return;
        state.lvl[me.at] = state.cures[CITIES[me.at].reg] ? 0 : state.lvl[me.at] - 1;
        spend(state, pid, ctx);
        return;
      }
      case 'lab': {
        if (state.labs.includes(me.at) || state.labs.length >= MAX_LABS) return;
        state.labs.push(me.at);
        log(state, `${ctx.name(pid)} built a lab in ${cityName(me.at)}.`);
        spend(state, pid, ctx);
        return;
      }
      case 'cure': {
        const reg = Number(action.reg);
        if (![0, 1, 2, 3].includes(reg) || state.cures[reg] || !state.labs.includes(me.at)) return;
        if (regionCounts(me.hand)[reg] < CURE_CARDS) return;
        let n = CURE_CARDS;
        me.hand = me.hand.filter((c) => { if (n > 0 && CITIES[c].reg === reg) { n--; state.discard.push(c); return false; } return true; });
        state.cures[reg] = true;
        log(state, `${ctx.name(pid)} found the cure for ${REGIONS[reg].name}!`);
        if (state.cures.every(Boolean)) { win(state, ctx); return; }
        spend(state, pid, ctx);
        return;
      }
      case 'end': drawPhase(state, pid, ctx); return;
      default: return;
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const pid = ctx.players[state.turn].id;
    if (afkDue(state, pid, ctx)) {
      const a = this.bot(state, pid, ctx);
      if (a) this.act(state, pid, a, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over || ctx.players[state.turn].id !== pid) return null;
    const me = state.players[pid];
    const counts = regionCounts(me.hand);
    const curable = [0, 1, 2, 3].filter((r) => !state.cures[r] && counts[r] >= CURE_CARDS);
    if (curable.length) {
      if (state.labs.includes(me.at)) return { t: 'cure', reg: curable[0] };
      if (state.labs.length < MAX_LABS) return { t: 'lab' };
      const step = stepToward(me.at, new Set(state.labs));
      if (step != null) return { t: 'move', to: step };
    }
    const top = Math.max(...state.lvl);
    if (state.lvl[me.at] >= 2 || (state.lvl[me.at] > 0 && top < 3)) return { t: 'treat' };
    if (top > 0) {
      const targets = new Set(state.lvl.map((v, i) => (v === top ? i : -1)).filter((i) => i >= 0));
      const step = stepToward(me.at, targets);
      if (step != null) return { t: 'move', to: step };
    }
    if (state.lvl[me.at] > 0) return { t: 'treat' };
    return { t: 'end' };
  },

  board(state, ctx) {
    const cur = ctx.players[state.turn];
    const here = {};
    for (const p of ctx.players) (here[state.players[p.id].at] = here[state.players[p.id].at] || []).push(p);
    const cells = CITIES.map((c, i) => ({
      label: `${c.name}${state.labs.includes(i) ? ' 🔬' : ''} ${dots(state.lvl[i])}${here[i] ? ' 📍' : ''}`,
      bg: regColor(i), textColor: '#0b0f1a', dim: state.lvl[i] === 0 && !here[i], outline: !!here[i],
    }));
    return V.col([
      V.row([
        V.badge(`💉 Cures ${state.cures.filter(Boolean).length}/4`, 'green'),
        V.badge(`⚠️ Outbreaks ${state.outbreaks}/${LOSE_OUTBREAKS}`, state.outbreaks >= 5 ? 'red' : undefined),
        V.badge(`🃏 Deck ${state.deck.length}`, 'gray'),
        V.badge(`Alarm ${state.alarm} · ${rate(state)} cities a turn`, state.alarm >= 2 ? 'orange' : undefined),
        V.timer(state.deadline),
      ], { center: true, wrap: true }),
      V.text(`${cur.name}'s turn · ${state.actions} action${state.actions === 1 ? '' : 's'} left`, { size: 'lg', center: true }),
      V.grid(4, cells, { size: 'lg', gap: 6, maxWidth: 820 }),
      V.row(REGIONS.map((r, i) => V.badge(`${r.name}${state.cures[i] ? ' ✓ cured' : ''}`, r.color)), { center: true, wrap: true }),
      V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: `${cityName(state.players[p.id].at)} · ${state.players[p.id].hand.length} cards`, dim: p.id !== cur.id }))),
      state.log.length ? V.text(state.log[state.log.length - 1], { muted: true, center: true, size: 'sm' }) : null,
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = ctx.players[state.turn];
    const me = state.players[pid];
    const myTurn = cur.id === pid;
    const head = (text) => V.row([V.text(text, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true });
    const counts = regionCounts(me.hand);
    const hand = me.hand.length
      ? V.row(me.hand.map((c) => V.badge(cityName(c), regColor(c))), { center: true, wrap: true })
      : V.text('Your hand is empty', { muted: true, center: true, size: 'sm' });
    const where = V.text(`You are in ${cityName(me.at)}${state.labs.includes(me.at) ? ' (lab)' : ''} · infection ${state.lvl[me.at]}/3`, { center: true, muted: true, size: 'sm' });
    const status = V.row([
      V.badge(`💉 ${state.cures.filter(Boolean).length}/4`, 'green'),
      V.badge(`⚠️ ${state.outbreaks}/${LOSE_OUTBREAKS}`),
      V.badge(`🃏 ${state.deck.length}`, 'gray'),
    ], { center: true, wrap: true });
    if (!myTurn) {
      return V.col([head(`Waiting for ${cur.name}…`), status, where, V.text('Your hand', { muted: true, size: 'sm' }), hand], { center: true });
    }
    const curable = [0, 1, 2, 3].filter((r) => !state.cures[r] && counts[r] >= CURE_CARDS);
    const atLab = state.labs.includes(me.at);
    let hint = `Your turn: ${state.actions} action${state.actions === 1 ? '' : 's'} left`;
    if (curable.length && atLab) hint += ' — you can research a cure!';
    return V.col([
      head(hint),
      status,
      where,
      V.text('Move to', { muted: true, size: 'sm' }),
      V.row(ADJ[me.at].map((c) => V.button(`${cityName(c)} ${dots(state.lvl[c])}`, { t: 'move', to: c }, { color: regColor(c), small: true })), { center: true, wrap: true }),
      V.row([
        V.button(`Treat ${cityName(me.at)}`, { t: 'treat' }, { variant: 'primary', disabled: state.lvl[me.at] <= 0 }),
        V.button('Build lab', { t: 'lab' }, { disabled: atLab || state.labs.length >= MAX_LABS }),
      ], { center: true, wrap: true }),
      curable.length ? V.row(curable.map((r) => V.button(`Cure ${REGIONS[r].name}`, { t: 'cure', reg: r }, { color: REGIONS[r].color, disabled: !atLab })), { center: true, wrap: true }) : null,
      curable.length && !atLab ? V.text('Reach a lab 🔬 to research that cure.', { muted: true, center: true, size: 'sm' }) : null,
      V.button('End turn', { t: 'end' }, { variant: 'ghost', wide: true }),
      V.text('Your hand', { muted: true, size: 'sm' }),
      hand,
    ], { center: true });
  },
};
