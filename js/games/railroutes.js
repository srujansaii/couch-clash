import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

// Rail Routes: claim rail links between invented cities with matching train
// cards; secret tickets reward connecting two far-apart cities.
const CITIES = [
  ['Alderwick', 0, 0], ['Brindlemoor', 0, 2], ['Cobalt Bay', 0, 4], ['Dunmere', 1, 1], ['Elmsgate', 1, 3],
  ['Fennel Ridge', 1, 5], ['Gullhaven', 2, 0], ['Hollowmere', 2, 2], ['Ironvale', 2, 4], ['Juniper Falls', 3, 1],
  ['Kestrel Point', 3, 3], ['Larkspur', 3, 5], ['Mossbridge', 4, 0], ['Nettleford', 4, 2], ['Oxbow Landing', 4, 4],
  ['Pinecrest', 5, 1], ['Quarry Hollow', 5, 3], ['Rookwood', 5, 5], ['Saltmarsh', 0, 5], ['Thistledown', 5, 0],
].map(([name, r, c]) => ({ name, r, c }));
// [cityA, cityB, length, colour]  ('gray' = any single colour)
const ROUTES = [
  [0, 3, 1, 'red'], [0, 6, 3, 'green'], [1, 4, 2, 'yellow'], [1, 2, 3, 'purple'], [2, 4, 2, 'orange'], [2, 18, 1, 'gray'],
  [18, 5, 1, 'pink'], [3, 7, 2, 'green'], [3, 6, 2, 'orange'], [3, 9, 3, 'pink'], [4, 7, 2, 'red'], [4, 8, 2, 'teal'],
  [4, 5, 3, 'green'], [5, 8, 2, 'purple'], [5, 11, 4, 'yellow'], [6, 9, 2, 'blue'], [6, 12, 4, 'purple'], [7, 9, 2, 'yellow'],
  [7, 10, 1, 'blue'], [7, 13, 3, 'orange'], [8, 10, 2, 'pink'], [8, 11, 2, 'red'], [8, 14, 3, 'gray'], [9, 13, 2, 'teal'],
  [9, 12, 3, 'red'], [9, 15, 4, 'green'], [10, 13, 2, 'purple'], [10, 16, 3, 'pink'], [11, 14, 3, 'blue'], [11, 17, 4, 'teal'],
  [12, 15, 2, 'yellow'], [12, 19, 1, 'gray'], [13, 14, 2, 'gray'], [15, 16, 3, 'blue'], [16, 17, 5, 'red'], [13, 16, 3, 'teal'],
].map(([a, b, len, color]) => ({ a, b, len, color }));
const COLORS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'];
const ALL_KINDS = [...COLORS, 'wild'];
const PTS = { 1: 1, 2: 2, 3: 4, 4: 7, 5: 10 };
const CARS = 30, START_CARDS = 4, MARKET = 5, TURN_CAP = 200, LAST_CARS = 2;
const TURN_MS = 45000, AFK_MS = 120000;
const GRID = 6;
const cityName = (i) => CITIES[i].name;
const routeName = (r) => `${cityName(r.a)}—${cityName(r.b)}`;
const kindLabel = (k) => (k === 'wild' ? '★ Wild' : k[0].toUpperCase() + k.slice(1));
const kindColor = (k) => (k === 'wild' ? 'gray' : k);

// Tickets: every city pair at least 5 track-lengths apart, worth 5–15.
function buildTickets() {
  const INF = 1e9;
  const d = CITIES.map(() => Array(CITIES.length).fill(INF));
  CITIES.forEach((_, i) => { d[i][i] = 0; });
  for (const r of ROUTES) { d[r.a][r.b] = Math.min(d[r.a][r.b], r.len); d[r.b][r.a] = Math.min(d[r.b][r.a], r.len); }
  for (let k = 0; k < CITIES.length; k++) for (let i = 0; i < CITIES.length; i++) for (let j = 0; j < CITIES.length; j++) {
    if (d[i][k] + d[k][j] < d[i][j]) d[i][j] = d[i][k] + d[k][j];
  }
  const out = [];
  for (let i = 0; i < CITIES.length; i++) for (let j = i + 1; j < CITIES.length; j++) {
    if (d[i][j] >= 5 && d[i][j] < INF) out.push({ a: i, b: j, value: Math.min(15, Math.max(5, d[i][j])) });
  }
  return out;
}
const TICKETS = buildTickets();

function emptyHand() { const h = {}; for (const k of ALL_KINDS) h[k] = 0; return h; }
const handSize = (h) => ALL_KINDS.reduce((s, k) => s + h[k], 0);
function connected(state, pid, a, b) {
  const par = CITIES.map((_, i) => i);
  const find = (x) => (par[x] === x ? x : (par[x] = find(par[x])));
  ROUTES.forEach((r, i) => { if (state.owners[i] === pid) par[find(r.a)] = find(r.b); });
  return find(a) === find(b);
}
// Which cards would pay for route i from hand h; null if unaffordable.
function payment(h, route) {
  const pick = (color) => {
    const use = Math.min(h[color], route.len);
    if (use + h.wild < route.len) return null;
    return { color, n: use, wild: route.len - use };
  };
  if (route.color !== 'gray') return pick(route.color);
  let best = null;
  for (const c of COLORS) { const p = pick(c); if (p && (!best || p.wild < best.wild)) best = p; }
  return best;
}
function drawCard(state, ctx) {
  if (!state.deck.length && state.discard.length) { state.deck = ctx.rng.shuffle(state.discard); state.discard = []; }
  return state.deck.length ? state.deck.pop() : null;
}
function refillMarket(state, ctx) {
  while (state.market.length < MARKET) { const c = drawCard(state, ctx); if (!c) break; state.market.push(c); }
  // Too many wilds on display: sweep the market and lay out fresh cards.
  let guard = 0;
  while (state.market.filter((c) => c === 'wild').length >= 3 && state.deck.length + state.discard.length >= MARKET && guard++ < 5) {
    state.discard.push(...state.market); state.market = [];
    while (state.market.length < MARKET) { const c = drawCard(state, ctx); if (!c) break; state.market.push(c); }
  }
}
const canDrawAny = (state) => state.deck.length + state.discard.length > 0 || state.market.some((c) => c !== 'wild' || state.drawn === 0);
const routePoints = (state, pid) => ROUTES.reduce((s, r, i) => s + (state.owners[i] === pid ? PTS[r.len] : 0), 0);
function ticketScore(state, pid) {
  return state.players[pid].tickets.reduce((s, t) => s + (connected(state, pid, TICKETS[t].a, TICKETS[t].b) ? TICKETS[t].value : -TICKETS[t].value), 0);
}
function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && (p.connected === false || p.bot)) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function log(state, text) { state.log.push(text); if (state.log.length > 4) state.log.shift(); }
function finish(state, ctx) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = routePoints(state, p.id) + ticketScore(state, p.id);
  const top = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === top).map((p) => p.id);
  state.over = { winners, scores, summary: `${fmtList(winners.map((w) => ctx.name(w)))} finished with ${top} points (routes and tickets).` };
}
function endTurn(state, ctx) {
  state.turnCount++;
  state.drawn = 0;
  state.offer = null;
  if (state.lastRound != null) { state.lastRound--; if (state.lastRound <= 0) { finish(state, ctx); return; } }
  if (state.turnCount >= TURN_CAP) { finish(state, ctx); return; }
  // Nothing left to build: every open link is longer than anyone's remaining cars.
  const open = ROUTES.filter((r, i) => state.owners[i] == null);
  const maxCars = Math.max(...ctx.players.map((p) => state.players[p.id].cars));
  if (!open.length || open.every((r) => r.len > maxCars)) { finish(state, ctx); return; }
  state.turn = (state.turn + 1) % ctx.players.length;
  startTurn(state, ctx);
}

export default {
  id: 'railroutes',
  name: 'Rail Routes',
  emoji: '🚂',
  category: 'board',
  players: [2, 5],
  bots: true,
  minutes: 20,
  blurb: 'Collect train cards, claim rail links across an invented map, and connect your secret ticket cities.',
  howTo: [
    'Twenty cities are joined by coloured rail links of length 1 to 5. On your turn do one thing: draw 2 train cards, claim a link, or draw tickets.',
    'Draw from the 5 face-up cards or blind from the deck. Taking a face-up Wild uses your whole turn.',
    'Claim a link by spending as many cards of its colour as its length (Wilds stand in for any colour; grey links take any one colour). It costs that many of your 30 train cars.',
    'Tickets name two cities and a value. Connect them with your own links by the end to score it; unfinished tickets count against you. When you draw tickets you see two and keep one or both.',
    'Links score 1, 2, 4, 7, 10 points for lengths 1–5. When anyone drops to 2 cars or fewer, everyone gets one more turn, then the highest total wins.',
  ],

  setup(ctx) {
    const deck = ctx.rng.shuffle([...COLORS.flatMap((c) => Array(12).fill(c)), ...Array(10).fill('wild')]);
    const ticketDeck = ctx.rng.shuffle(TICKETS.map((_, i) => i));
    const players = {};
    for (const p of ctx.players) {
      const hand = emptyHand();
      for (let i = 0; i < START_CARDS; i++) hand[deck.pop()]++;
      players[p.id] = { hand, tickets: [ticketDeck.shift()], cars: CARS };
    }
    const state = {
      deck, discard: [], market: [], ticketDeck, owners: Array(ROUTES.length).fill(null), players,
      turn: 0, drawn: 0, offer: null, lastRound: null, turnCount: 0, log: [],
      turnStart: ctx.now, deadline: ctx.now + TURN_MS,
    };
    refillMarket(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (ctx.players[state.turn].id !== pid) return;
    const me = state.players[pid];
    if (!me) return;
    if (state.offer) {
      if (action.t !== 'keep') return;
      const k = Number(action.k);
      if (![0, 1, 2].includes(k)) return;
      const keep = k === 2 ? state.offer.slice() : [state.offer[k]].filter((x) => x != null);
      if (!keep.length) return;
      const back = state.offer.filter((t) => !keep.includes(t));
      me.tickets.push(...keep);
      state.ticketDeck.push(...back);
      log(state, `${ctx.name(pid)} kept ${keep.length} ticket${keep.length > 1 ? 's' : ''}.`);
      endTurn(state, ctx);
      return;
    }
    switch (action.t) {
      case 'draw': {
        const i = Number(action.i);
        if (!Number.isInteger(i) || i < -1 || i >= state.market.length) return;
        let card;
        if (i === -1) {
          card = drawCard(state, ctx);
          if (!card) return;
        } else {
          card = state.market[i];
          if (card === 'wild' && state.drawn > 0) return;
          state.market.splice(i, 1);
          refillMarket(state, ctx);
        }
        me.hand[card]++;
        state.drawn += card === 'wild' && i !== -1 ? 2 : 1;
        if (state.drawn >= 2 || !canDrawAny(state)) { log(state, `${ctx.name(pid)} drew train cards.`); endTurn(state, ctx); }
        return;
      }
      case 'claim': {
        if (state.drawn > 0) return;
        const i = Number(action.i);
        if (!Number.isInteger(i) || i < 0 || i >= ROUTES.length || state.owners[i] != null) return;
        const route = ROUTES[i];
        if (me.cars < route.len) return;
        const pay = payment(me.hand, route);
        if (!pay) return;
        me.hand[pay.color] -= pay.n; me.hand.wild -= pay.wild;
        for (let k = 0; k < pay.n; k++) state.discard.push(pay.color);
        for (let k = 0; k < pay.wild; k++) state.discard.push('wild');
        state.owners[i] = pid;
        me.cars -= route.len;
        log(state, `${ctx.name(pid)} claimed ${routeName(route)} (+${PTS[route.len]}).`);
        if (me.cars <= LAST_CARS && state.lastRound == null) { state.lastRound = ctx.players.length; log(state, `${ctx.name(pid)} is nearly out of cars: final round!`); }
        endTurn(state, ctx);
        return;
      }
      case 'tickets': {
        if (state.drawn > 0 || !state.ticketDeck.length) return;
        state.offer = state.ticketDeck.splice(0, 2);
        startTurn(state, ctx);
        return;
      }
      case 'pass': endTurn(state, ctx); return;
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
    if (state.offer) {
      if (state.offer.length < 2) return { t: 'keep', k: 0 };
      return { t: 'keep', k: TICKETS[state.offer[0]].value <= TICKETS[state.offer[1]].value ? 0 : 1 };
    }
    if (state.drawn === 0) {
      const affordable = ROUTES.map((r, i) => i).filter((i) => state.owners[i] == null && me.cars >= ROUTES[i].len && payment(me.hand, ROUTES[i]));
      if (affordable.length) {
        const top = Math.max(...affordable.map((i) => ROUTES[i].len));
        return { t: 'claim', i: ctx.rng.pick(affordable.filter((i) => ROUTES[i].len === top)) };
      }
      const wi = state.market.indexOf('wild');
      if (wi >= 0) return { t: 'draw', i: wi };
    }
    const colored = state.market.map((c, i) => i).filter((i) => state.market[i] !== 'wild');
    if (colored.length) {
      let best = colored[0];
      for (const i of colored) if (me.hand[state.market[i]] > me.hand[state.market[best]]) best = i;
      return { t: 'draw', i: best };
    }
    if (state.deck.length + state.discard.length > 0) return { t: 'draw', i: -1 };
    return { t: 'pass' };
  },

  board(state, ctx) {
    const cur = ctx.players[state.turn];
    const cells = [];
    for (let r = 0; r < GRID; r++) for (let c = 0; c < GRID; c++) {
      const ci = CITIES.findIndex((x) => x.r === r && x.c === c);
      cells.push(ci >= 0 ? { label: CITIES[ci].name, bg: '#2a3550' } : { label: '', dim: true });
    }
    const claimed = ROUTES.map((r, i) => (state.owners[i] != null ? V.badge(routeName(r), ctx.color(state.owners[i])) : null)).filter(Boolean);
    const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: routePoints(state, p.id), note: `${state.players[p.id].cars} cars · ${handSize(state.players[p.id].hand)} cards · ${state.players[p.id].tickets.length} tickets`, highlight: p.id === cur.id }));
    return V.col([
      V.row([
        V.badge(state.lastRound != null ? 'Final round!' : `Turn ${state.turnCount + 1}`),
        V.badge(`Deck ${state.deck.length + state.discard.length}`, 'gray'),
        V.timer(state.deadline),
      ], { center: true, wrap: true }),
      V.text(`${cur.name}'s turn`, { size: 'lg', center: true }),
      V.grid(GRID, cells, { size: 'md', gap: 6, maxWidth: 760 }),
      V.text('Market', { muted: true, size: 'sm', center: true }),
      V.row(state.market.map((k) => V.badge(kindLabel(k), kindColor(k))), { center: true, wrap: true }),
      claimed.length ? V.text('Claimed links', { muted: true, size: 'sm', center: true }) : null,
      claimed.length ? V.row(claimed, { center: true, wrap: true }) : null,
      V.scores(rows),
      state.log.length ? V.text(state.log[state.log.length - 1], { muted: true, center: true, size: 'sm' }) : null,
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = ctx.players[state.turn];
    const me = state.players[pid];
    const myTurn = cur.id === pid;
    const head = (text) => V.row([V.text(text, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true });
    const hand = V.row(ALL_KINDS.filter((k) => me.hand[k] > 0).map((k) => V.badge(`${kindLabel(k)} ×${me.hand[k]}`, kindColor(k))), { center: true, wrap: true });
    const tickets = V.col(me.tickets.map((t) => {
      const tk = TICKETS[t];
      const done = connected(state, pid, tk.a, tk.b);
      return V.text(`${done ? '✓' : '…'} ${cityName(tk.a)} → ${cityName(tk.b)} (${done ? '+' : '−'}${tk.value})`, { size: 'sm', color: done ? 'green' : undefined, muted: !done });
    }), { gap: 2 });
    const status = V.text(`${routePoints(state, pid)} route points · ${me.cars} cars · ${handSize(me.hand)} cards`, { muted: true, center: true, size: 'sm' });
    if (!myTurn) {
      return V.col([head(`Waiting for ${cur.name}…`), status, hand, V.text('Your tickets (secret)', { muted: true, size: 'sm' }), tickets], { center: true });
    }
    if (state.offer) {
      const names = state.offer.map((t) => `${cityName(TICKETS[t].a)} → ${cityName(TICKETS[t].b)} (${TICKETS[t].value})`);
      return V.col([
        head('Your turn: keep one ticket or both'),
        status,
        ...state.offer.map((t, i) => V.button(`Keep ${names[i]}`, { t: 'keep', k: i }, { wide: true })),
        state.offer.length > 1 ? V.button('Keep both', { t: 'keep', k: 2 }, { variant: 'primary', wide: true }) : null,
      ], { center: true });
    }
    const items = [];
    if (state.drawn > 0) items.push(head('Your turn: draw one more card'));
    else items.push(head('Your turn: draw cards, claim a link or take tickets'));
    items.push(status);
    items.push(hand);
    const marketBtns = state.market.map((k, i) => V.button(kindLabel(k), { t: 'draw', i }, { color: k === 'wild' ? '#dfe6e9' : k, small: true, disabled: k === 'wild' && state.drawn > 0 }));
    if (state.deck.length + state.discard.length > 0) marketBtns.push(V.button('Blind draw', { t: 'draw', i: -1 }, { variant: 'ghost', small: true }));
    items.push(V.text('Market', { muted: true, size: 'sm' }));
    items.push(V.row(marketBtns, { center: true, wrap: true }));
    if (state.drawn === 0) {
      const affordable = ROUTES.map((r, i) => i).filter((i) => state.owners[i] == null && me.cars >= ROUTES[i].len && payment(me.hand, ROUTES[i]));
      if (affordable.length) {
        items.push(V.text('Links you can claim', { muted: true, size: 'sm' }));
        items.push(V.col(affordable.sort((x, y) => ROUTES[y].len - ROUTES[x].len).map((i) => V.button(`${routeName(ROUTES[i])} · ${ROUTES[i].len} ${ROUTES[i].color === 'gray' ? 'any' : ROUTES[i].color} · +${PTS[ROUTES[i].len]}`, { t: 'claim', i }, { color: ROUTES[i].color === 'gray' ? '#95afc0' : ROUTES[i].color, wide: true, small: true })), { gap: 4 }));
      }
      if (state.ticketDeck.length) items.push(V.button('Draw tickets', { t: 'tickets' }, { variant: 'soft', wide: true }));
    }
    if (!canDrawAny(state)) items.push(V.button('Pass', { t: 'pass' }, { variant: 'ghost', wide: true }));
    items.push(V.text('Your tickets (secret)', { muted: true, size: 'sm' }));
    items.push(tickets);
    return V.col(items, { center: true });
  },
};
