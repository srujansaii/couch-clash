import { V } from '../core/view.js';
import { makeDeck, cardLabel } from '../core/cards.js';
import { fmtList } from '../core/util.js';

const ROUNDS = 8;
const START_CHIPS = 100;
const BET_MS = 20000;
const ACT_MS = 20000;
const RESULT_MS = 6000;
const BET_OPTIONS = [5, 10, 25];

function total(cards) {
  let t = 0, aces = 0;
  for (const c of cards) {
    if (c.rank === 14) { aces++; t += 1; } else if (c.rank >= 10) t += 10; else t += c.rank;
  }
  let soft = false;
  if (aces && t + 10 <= 21) { t += 10; soft = true; }
  return { t, soft };
}
const isBlackjack = (cards) => cards.length === 2 && total(cards).t === 21;

function fillShoe(state, ctx) {
  if (state.shoe.length < 60) state.shoe = ctx.rng.shuffle(makeDeck({ decks: 6 }));
}
const draw = (state, ctx) => { fillShoe(state, ctx); return state.shoe.pop(); };

function startRound(state, ctx) {
  state.active = ctx.players.filter((p) => state.chips[p.id] > 0).map((p) => p.id);
  if (!state.active.length || state.round > ROUNDS) return finish(state, ctx);
  state.phase = 'bet';
  state.bets = {}; state.hands = {}; state.dealer = []; state.done = {}; state.results = {}; state.doubled = {};
  state.actor = -1;
  state.deadline = ctx.now + BET_MS;
}

function placeBet(state, pid, amt) {
  const chips = state.chips[pid];
  const bet = Math.max(1, Math.min(chips, amt));
  state.bets[pid] = bet;
  state.chips[pid] -= bet;
}

function deal(state, ctx) {
  for (const pid of state.active) state.hands[pid] = [draw(state, ctx), draw(state, ctx)];
  state.dealer = [draw(state, ctx), draw(state, ctx)];
  state.phase = 'play';
  for (const pid of state.active) if (isBlackjack(state.hands[pid])) state.done[pid] = true;
  state.actor = -1;
  advance(state, ctx);
}

function advance(state, ctx) {
  for (let i = state.actor + 1; i < state.active.length; i++) {
    if (!state.done[state.active[i]]) { state.actor = i; state.deadline = ctx.now + ACT_MS; return; }
  }
  state.actor = -1;
  dealerPlay(state, ctx);
}

function dealerPlay(state, ctx) {
  const anyLive = state.active.some((pid) => total(state.hands[pid]).t <= 21 && !isBlackjack(state.hands[pid]));
  if (anyLive) while (total(state.dealer).t < 17) state.dealer.push(draw(state, ctx));
  const d = total(state.dealer).t;
  const dealerBJ = isBlackjack(state.dealer);
  for (const pid of state.active) {
    const hand = state.hands[pid], bet = state.bets[pid], t = total(hand).t;
    let text, win = 0;
    if (t > 21) text = 'Bust';
    else if (isBlackjack(hand) && !dealerBJ) { win = bet + Math.floor(bet * 1.5); text = 'Blackjack! 3:2'; }
    else if (dealerBJ && !isBlackjack(hand)) text = 'Dealer blackjack';
    else if (d > 21 || t > d) { win = bet * 2; text = 'Win'; }
    else if (t === d) { win = bet; text = 'Push'; }
    else text = 'Lose';
    state.chips[pid] += win;
    state.results[pid] = text;
  }
  state.phase = 'result';
  state.deadline = ctx.now + RESULT_MS;
}

function finish(state, ctx) {
  const scores = { ...state.chips };
  const best = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === best).map((p) => p.id);
  state.over = { winners, scores, summary: best > 0 ? `${fmtList(winners.map((w) => ctx.name(w)))} finished with ${best} chips.` : 'The house took everything.' };
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  if (state.phase === 'bet') {
    if (action.t !== 'bet' || !state.active.includes(pid) || state.bets[pid] != null) return;
    const amt = action.amt === 'all' ? state.chips[pid] : Number(action.amt);
    if (!BET_OPTIONS.includes(amt) && action.amt !== 'all') return;
    placeBet(state, pid, amt);
    if (state.active.every((id) => state.bets[id] != null)) deal(state, ctx);
    return;
  }
  if (state.phase !== 'play' || state.actor < 0 || state.active[state.actor] !== pid) return;
  const hand = state.hands[pid];
  if (action.t === 'hit') {
    hand.push(draw(state, ctx));
    if (total(hand).t >= 21) { state.done[pid] = true; advance(state, ctx); }
    else state.deadline = ctx.now + ACT_MS;
  } else if (action.t === 'stand') {
    state.done[pid] = true; advance(state, ctx);
  } else if (action.t === 'double') {
    if (hand.length !== 2 || state.chips[pid] < state.bets[pid]) return;
    state.chips[pid] -= state.bets[pid];
    state.bets[pid] *= 2;
    state.doubled[pid] = true;
    hand.push(draw(state, ctx));
    state.done[pid] = true; advance(state, ctx);
  }
}

function botMove(state, pid, ctx) {
  if (state.over) return null;
  if (state.phase === 'bet') {
    if (!state.active.includes(pid) || state.bets[pid] != null) return null;
    const chips = state.chips[pid];
    return { t: 'bet', amt: chips >= 50 ? 10 : 5 };
  }
  if (state.phase !== 'play' || state.active[state.actor] !== pid) return null;
  const hand = state.hands[pid];
  const { t, soft } = total(hand);
  const up = state.dealer[0];
  const upVal = up.rank === 14 ? 11 : Math.min(10, up.rank);
  if (hand.length === 2 && !soft && (t === 10 || t === 11) && state.chips[pid] >= state.bets[pid] && upVal < 10) return { t: 'double' };
  if (soft) return t <= 17 ? { t: 'hit' } : { t: 'stand' };
  if (t <= 11) return { t: 'hit' };
  if (t >= 17) return { t: 'stand' };
  // 12-16: stand against a weak dealer card, hit otherwise
  return upVal >= 7 || (t === 12 && upVal <= 3) ? { t: 'hit' } : { t: 'stand' };
}

export default {
  id: 'twentyone',
  name: 'Twenty-One',
  emoji: '🂡',
  category: 'card',
  players: [1, 8],
  bots: true,
  minutes: 10,
  blurb: 'Beat the dealer without going over 21. Eight rounds, most chips wins.',
  howTo: [
    'Everyone starts with 100 chips and plays eight rounds against the dealer.',
    'Place a bet, then get as close to 21 as you can: Hit takes a card, Stand keeps your hand, Double doubles your bet for exactly one more card.',
    'Face cards count 10 and an ace counts 1 or 11. Going over 21 loses the bet.',
    'The dealer draws until reaching 17. A natural 21 on two cards pays 3 to 2. Most chips at the end wins.',
  ],

  setup(ctx) {
    const chips = {};
    for (const p of ctx.players) chips[p.id] = START_CHIPS;
    const state = { shoe: [], round: 1, chips, phase: 'bet', bets: {}, hands: {}, dealer: [], done: {}, results: {}, doubled: {}, active: [], actor: -1, deadline: ctx.now };
    startRound(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    const timeUp = ctx.now >= state.deadline;
    if (state.phase === 'bet') {
      const waiting = state.active.filter((id) => state.bets[id] == null);
      const allAfk = waiting.every((id) => { const p = ctx.player(id); return p && !p.bot && p.connected === false; });
      if (!timeUp && !allAfk) return;
      for (const id of waiting) placeBet(state, id, 5);
      deal(state, ctx);
      return;
    }
    if (state.phase === 'play') {
      const pid = state.active[state.actor];
      const p = ctx.player(pid);
      const afk = p && !p.bot && p.connected === false;
      if (!timeUp && !afk) return;
      apply(state, pid, { t: 'stand' }, ctx);
      return;
    }
    if (state.phase === 'result' && timeUp) {
      state.round++;
      if (state.round > ROUNDS || ctx.players.every((p) => state.chips[p.id] === 0)) finish(state, ctx);
      else startRound(state, ctx);
    }
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const reveal = state.phase === 'result';
    const dealerCards = state.dealer.map((c, i) => ({ ...c, faceDown: i === 1 && !reveal }));
    const dealerText = state.phase === 'bet' ? 'Place your bets' : reveal ? `Dealer: ${total(state.dealer).t}` : `Dealer shows ${cardLabel(state.dealer[0])}`;
    const rows = ctx.players.map((p) => {
      const hand = state.hands[p.id] || [];
      const sitting = !state.active.includes(p.id);
      const acting = state.phase === 'play' && state.active[state.actor] === p.id;
      let note = sitting ? 'out of chips' : state.phase === 'bet' ? (state.bets[p.id] != null ? `bet ${state.bets[p.id]}` : 'betting…') : `bet ${state.bets[p.id]}${hand.length ? ` · ${total(hand).t}` : ''}`;
      if (state.results[p.id]) note += ` · ${state.results[p.id]}`;
      return V.col([
        V.row([V.players([{ name: p.name, color: p.color, status: acting ? 'playing' : '', dim: sitting || p.connected === false }]), V.badge(`${state.chips[p.id]} chips`, 'yellow'), V.text(note, { muted: true, size: 'sm' })], { center: true, wrap: true }),
        hand.length ? V.cards(hand.map((c) => ({ ...c })), { small: true, overlap: true }) : null,
      ], { center: true });
    });
    return V.col([
      V.row([V.badge(`Round ${Math.min(state.round, ROUNDS)} of ${ROUNDS}`), V.timer(state.deadline), V.badge(`${state.shoe.length} cards in shoe`, 'gray')], { center: true, wrap: true }),
      V.text(dealerText, { size: 'lg', center: true }),
      state.dealer.length ? V.cards(dealerCards) : null,
      V.hr(),
      V.row(rows, { center: true, wrap: true, gap: 16 }),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const chips = state.chips[pid];
    const hand = state.hands[pid] || [];
    const active = state.active.includes(pid);
    const items = [];
    const header = (txt) => V.row([V.text(txt, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true });
    if (!active) {
      items.push(header(chips > 0 ? 'Sit tight, next round soon' : 'Out of chips: watch the table'));
    } else if (state.phase === 'bet') {
      if (state.bets[pid] != null) items.push(header(`Bet ${state.bets[pid]}. Waiting for the others…`));
      else {
        items.push(header('Place your bet'));
        items.push(V.row([
          ...BET_OPTIONS.map((b) => V.button(String(b), { t: 'bet', amt: b }, { variant: 'soft', disabled: chips < b })),
          V.button(`All in (${chips})`, { t: 'bet', amt: 'all' }, { variant: 'danger' }),
        ], { center: true, wrap: true }));
      }
    } else {
      const { t, soft } = total(hand);
      const myTurn = state.phase === 'play' && state.active[state.actor] === pid;
      let txt;
      if (state.phase === 'result') txt = `${state.results[pid]} · dealer ${total(state.dealer).t}`;
      else if (myTurn) txt = 'Your turn: Hit, Stand or Double';
      else if (state.done[pid]) txt = isBlackjack(hand) ? 'Blackjack! Waiting for the dealer…' : t > 21 ? 'Bust. Waiting for the round to finish…' : 'Standing. Waiting for the others…';
      else txt = `Waiting for ${ctx.name(state.active[state.actor])}…`;
      items.push(header(txt));
      items.push(V.text(`Your hand: ${t}${soft && t <= 21 ? ' (soft)' : ''}${t > 21 ? ' — bust' : ''}`, { center: true }));
      items.push(V.cards(hand.map((c) => ({ ...c }))));
      items.push(V.row([V.text('Dealer shows', { muted: true, size: 'sm' }), V.cards(state.dealer.map((c, i) => ({ ...c, faceDown: i === 1 && state.phase !== 'result' })), { small: true })], { center: true }));
      if (myTurn) {
        items.push(V.row([
          V.button('Hit', { t: 'hit' }, { variant: 'primary' }),
          V.button('Stand', { t: 'stand' }, { variant: 'soft' }),
          V.button('Double', { t: 'double' }, { variant: 'danger', disabled: hand.length !== 2 || chips < state.bets[pid] }),
        ], { center: true }));
      }
      items.push(V.text(`Bet ${state.bets[pid]}${state.doubled[pid] ? ' (doubled)' : ''}`, { muted: true, center: true, size: 'sm' }));
    }
    items.push(V.row([V.badge(`${chips} chips`, 'yellow'), V.badge(`Round ${Math.min(state.round, ROUNDS)}/${ROUNDS}`, 'gray')], { center: true }));
    return V.col(items, { center: true });
  },
};
