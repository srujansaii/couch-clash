import { V } from '../core/view.js';
import { makeDeck, cardLabel, sortHand, SUITS } from '../core/cards.js';

const TURN_MS = 20000;
const MAX_TURNS = 200;

const cur = (state, ctx) => ctx.players[state.turn];
const top = (state) => state.discard[state.discard.length - 1];
const playable = (state, card) => card.rank === 8 || card.suit === state.suit || card.rank === top(state).rank;
const legalCards = (state, pid) => state.hands[pid].filter((c) => playable(state, c));

function refillStock(state, ctx) {
  if (state.stock.length) return;
  if (state.discard.length <= 1) return;
  const keep = state.discard.pop();
  state.stock = ctx.rng.shuffle(state.discard);
  state.discard = [keep];
}

function nextTurn(state, ctx) {
  state.turns++;
  if (state.turns >= MAX_TURNS) return endByCount(state, ctx, 'Time is up after 200 turns.');
  state.turn = (state.turn + 1) % ctx.players.length;
  state.drew = false;
  state.deadline = ctx.now + TURN_MS;
}

function endByCount(state, ctx, why) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = -state.hands[p.id].length;
  const best = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === best).map((p) => p.id);
  state.over = { winners, scores, summary: `${why} Fewest cards left wins.` };
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  const me = cur(state, ctx);
  if (!me || me.id !== pid) return;
  const hand = state.hands[pid];

  if (action.t === 'suit') {
    if (!state.pickSuit || !SUITS.includes(action.suit)) return;
    state.suit = action.suit;
    state.pickSuit = false;
    state.log = `${me.name} called ${state.suit}`;
    nextTurn(state, ctx);
    return;
  }
  if (state.pickSuit) return;

  if (action.t === 'play') {
    const i = hand.findIndex((c) => c.id === action.id);
    if (i < 0 || !playable(state, hand[i])) return;
    const [card] = hand.splice(i, 1);
    state.discard.push(card);
    state.log = `${me.name} played ${cardLabel(card)}`;
    if (hand.length === 0) {
      const scores = {};
      for (const p of ctx.players) scores[p.id] = -state.hands[p.id].length;
      state.over = { winners: [pid], scores, summary: `${me.name} emptied their hand in ${state.turns + 1} turns.` };
      return;
    }
    if (card.rank === 8) { state.pickSuit = true; state.deadline = ctx.now + TURN_MS; return; }
    state.suit = card.suit;
    nextTurn(state, ctx);
    return;
  }
  if (action.t === 'draw') {
    if (state.drew) return;
    refillStock(state, ctx);
    if (!state.stock.length) { state.log = `${me.name} passed (no cards to draw)`; nextTurn(state, ctx); return; }
    hand.push(state.stock.pop());
    state.drew = true;
    state.log = `${me.name} drew a card`;
    return;
  }
  if (action.t === 'pass') {
    if (!state.drew || legalCards(state, pid).length) return;
    state.log = `${me.name} passed`;
    nextTurn(state, ctx);
  }
}

function botMove(state, pid, ctx) {
  const me = cur(state, ctx);
  if (!me || me.id !== pid) return null;
  const hand = state.hands[pid];
  if (state.pickSuit) {
    const count = {};
    for (const c of hand) count[c.suit] = (count[c.suit] || 0) + 1;
    let best = SUITS[0], n = -1;
    for (const s of SUITS) if ((count[s] || 0) > n) { n = count[s] || 0; best = s; }
    return { t: 'suit', suit: best };
  }
  const legal = legalCards(state, pid);
  if (legal.length) {
    const plain = legal.filter((c) => c.rank !== 8);
    const pool = plain.length ? plain : legal;
    pool.sort((a, b) => b.rank - a.rank);
    return { t: 'play', id: pool[0].id };
  }
  if (!state.drew) return { t: 'draw' };
  return { t: 'pass' };
}

export default {
  id: 'eightswild',
  name: 'Eights Wild',
  emoji: '🎴',
  category: 'card',
  players: [2, 10],
  bots: true,
  minutes: 10,
  blurb: 'Match the suit or the rank, use eights to change the suit, and shed every card first.',
  howTo: [
    'On your turn play a card that matches the suit or the rank of the top card on the pile.',
    'Eights can be played on anything. After playing one, pick the suit everyone must follow next.',
    'No match? Tap Draw to take one card. If it still does not fit, tap Pass.',
    'The first player with no cards left wins.',
  ],

  setup(ctx) {
    const n = ctx.players.length;
    const deck = ctx.rng.shuffle(makeDeck({ decks: n >= 7 ? 2 : 1 }));
    const per = n >= 6 ? 5 : 7;
    const hands = {};
    for (const p of ctx.players) hands[p.id] = deck.splice(0, per);
    // Start the pile on a non-eight so the first player has a clear target.
    let first = deck.pop();
    while (first.rank === 8 && deck.length) { deck.unshift(first); first = deck.pop(); }
    return {
      hands, stock: deck, discard: [first], suit: first.suit,
      turn: 0, drew: false, pickSuit: false, turns: 0,
      deadline: ctx.now + TURN_MS, log: 'Game on!',
    };
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    const me = cur(state, ctx);
    const afk = me && !me.bot && me.connected === false;
    if (ctx.now < state.deadline && !afk) return;
    // Auto-move: same as the bot, applied for whoever is stuck.
    for (let guard = 0; guard < 3 && !state.over; guard++) {
      const a = botMove(state, me.id, ctx);
      if (!a) break;
      apply(state, me.id, a, ctx);
      if (cur(state, ctx).id !== me.id) break;
    }
    if (!state.over) state.deadline = Math.max(state.deadline, ctx.now + TURN_MS);
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const me = cur(state, ctx);
    return V.col([
      V.row([V.badge(`Turn ${state.turns + 1}`), V.badge(`Suit ${state.suit}`, suitColor(state.suit)), V.timer(state.deadline)], { center: true, wrap: true }),
      V.cards([{ ...top(state) }]),
      V.text(state.pickSuit ? `${me.name} is choosing a suit…` : `${me.name}'s turn`, { size: 'lg', center: true }),
      V.players(ctx.players.map((p) => ({ name: `${p.name} · ${state.hands[p.id].length}`, color: p.color, status: p.id === me.id ? 'playing' : '', dim: p.connected === false }))),
      V.text(state.log, { muted: true, center: true, size: 'sm' }),
      V.text(`${state.stock.length} in the stock`, { muted: true, center: true, size: 'sm' }),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const me = cur(state, ctx);
    const mine = me.id === pid;
    const hand = sortHand(state.hands[pid]);
    const legal = mine && !state.pickSuit ? legalCards(state, pid) : [];
    let instruction;
    if (!mine) instruction = `Waiting for ${me.name}…`;
    else if (state.pickSuit) instruction = 'You played an eight: pick the new suit';
    else if (legal.length) instruction = 'Your turn: play a highlighted card';
    else if (!state.drew) instruction = 'No match: tap Draw';
    else instruction = 'Still nothing: tap Pass';
    return V.col([
      V.row([V.text(instruction, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true }),
      V.row([V.cards([{ ...top(state) }], { small: true }), V.badge(`Suit ${state.suit}`, suitColor(state.suit))], { center: true }),
      mine && state.pickSuit ? V.row(SUITS.map((s) => V.button(s, { t: 'suit', suit: s }, { variant: 'primary', color: suitColor(s) })), { center: true }) : null,
      V.cards(hand.map((c) => ({ ...c, action: { t: 'play', id: c.id }, disabled: !(mine && !state.pickSuit && playable(state, c)) })), { overlap: hand.length > 8 }),
      mine && !state.pickSuit ? V.row([
        V.button('Draw', { t: 'draw' }, { variant: 'soft', disabled: state.drew }),
        state.drew && !legal.length ? V.button('Pass', { t: 'pass' }, { variant: 'ghost' }) : null,
      ], { center: true }) : null,
      V.text(`${hand.length} card${hand.length === 1 ? '' : 's'} · ${state.log}`, { muted: true, center: true, size: 'sm' }),
    ], { center: true });
  },
};

function suitColor(s) { return s === '♥' || s === '♦' ? 'red' : 'gray'; }
