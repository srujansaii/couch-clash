import { V } from '../core/view.js';
import { makeDeck, rankName, sortByRank } from '../core/cards.js';

const TURN_MS = 30000;
const CHALLENGE_MS = 10000;
const MAX_PLAYS = 400;

const cur = (state, ctx) => ctx.players[state.turn];
const nextRank = (r) => (r === 14 ? 2 : r + 1);
const plural = (r, n) => `${n} ${rankName(r)}${n === 1 ? '' : 's'}`;

function startTurn(state, ctx) {
  state.phase = 'play';
  state.selected = {};
  state.botCalls = {};
  state.deadline = ctx.now + TURN_MS;
}

function advance(state, ctx) {
  state.rank = nextRank(state.rank);
  const n = ctx.players.length;
  for (let k = 1; k <= n; k++) {
    const i = (state.turn + k) % n;
    if (state.hands[ctx.players[i].id].length) { state.turn = i; break; }
  }
  if (state.plays >= MAX_PLAYS) return endByCount(state, ctx, 'The table ran out of patience after 400 plays.');
  startTurn(state, ctx);
}

function endByCount(state, ctx, why) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = -state.hands[p.id].length;
  const best = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === best).map((p) => p.id);
  state.over = { winners, scores, summary: `${why} Fewest cards in hand wins.` };
}

function win(state, ctx, pid) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = -state.hands[p.id].length;
  state.over = { winners: [pid], scores, summary: `${ctx.name(pid)} got rid of every card.` };
}

function resolveChallenge(state, ctx, callerId) {
  const lp = state.lastPlay;
  const honest = lp.cards.every((c) => c.rank === lp.rank);
  const loser = honest ? callerId : lp.pid;
  state.hands[loser].push(...state.pile);
  state.pile = [];
  state.log = honest
    ? `${ctx.name(callerId)} called it, but ${ctx.name(lp.pid)} was honest: ${ctx.name(callerId)} takes the pile`
    : `${ctx.name(callerId)} caught ${ctx.name(lp.pid)} bluffing: ${ctx.name(lp.pid)} takes the pile`;
  state.lastOutcome = { honest, caller: callerId, bluffer: lp.pid, shown: lp.cards.map((c) => ({ ...c })) };
  if (honest && state.hands[lp.pid].length === 0) return win(state, ctx, lp.pid);
  advance(state, ctx);
}

function playStands(state, ctx) {
  const lp = state.lastPlay;
  if (state.hands[lp.pid].length === 0) return win(state, ctx, lp.pid);
  state.log = `Nobody doubted ${ctx.name(lp.pid)}`;
  advance(state, ctx);
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  if (state.phase === 'play') {
    const me = cur(state, ctx);
    if (me.id !== pid) return;
    const hand = state.hands[pid];
    if (action.t === 'sel') {
      if (!hand.some((c) => c.id === action.id)) return;
      const sel = state.selected[pid] || (state.selected[pid] = []);
      const i = sel.indexOf(action.id);
      if (i >= 0) sel.splice(i, 1); else if (sel.length < 4) sel.push(action.id);
      return;
    }
    if (action.t === 'play') {
      const ids = Array.isArray(action.ids) ? action.ids : (state.selected[pid] || []);
      const uniq = [...new Set(ids.map(String))];
      if (uniq.length < 1 || uniq.length > 4) return;
      const cards = [];
      for (const id of uniq) { const c = hand.find((x) => x.id === id); if (!c) return; cards.push(c); }
      state.hands[pid] = hand.filter((c) => !uniq.includes(c.id));
      state.pile.push(...cards);
      state.plays++;
      state.lastPlay = { pid, cards, rank: state.rank, n: cards.length };
      state.lastOutcome = null;
      state.log = `${me.name} plays ${plural(state.rank, cards.length)}`;
      state.phase = 'challenge';
      state.deadline = ctx.now + CHALLENGE_MS;
      state.selected = {};
      scheduleBotCalls(state, ctx);
    }
    return;
  }
  if (state.phase === 'challenge' && action.t === 'call') {
    if (pid === state.lastPlay.pid || !ctx.players.some((p) => p.id === pid)) return;
    resolveChallenge(state, ctx, pid);
  }
}

// Bots decide once, when the claim is made, whether and when to doubt it.
function scheduleBotCalls(state, ctx) {
  const lp = state.lastPlay;
  state.botCalls = {};
  for (const p of ctx.players) {
    if (!p.bot || p.id === lp.pid) continue;
    const held = state.hands[p.id].filter((c) => c.rank === lp.rank).length;
    let prob = [0, 0.12, 0.28, 0.5, 0.7][lp.n] || 0.5;
    if (held + lp.n > 4) prob = 1;            // the claim is impossible
    else if (held + lp.n === 4) prob += 0.25;
    if (state.hands[lp.pid].length === 0) prob = Math.max(prob, 0.9);
    if (state.pile.length > 15) prob -= 0.1;   // the pile is a heavy punishment
    if (ctx.rng.chance(Math.max(0, Math.min(1, prob)))) state.botCalls[p.id] = ctx.now + 1500 + ctx.rng.int(CHALLENGE_MS - 3000);
  }
}

function botMove(state, pid, ctx) {
  if (state.over) return null;
  if (state.phase === 'challenge') {
    const at = state.botCalls[pid];
    return at != null && ctx.now >= at ? { t: 'call' } : null;
  }
  if (cur(state, ctx).id !== pid) return null;
  const hand = state.hands[pid];
  const honest = hand.filter((c) => c.rank === state.rank).slice(0, 4);
  if (honest.length) return { t: 'play', ids: honest.map((c) => c.id) };
  // Bluff with one or two cards, preferring ranks we are least likely to need soon.
  const n = Math.min(hand.length, ctx.rng.chance(0.65) ? 1 : 2);
  const soonRanks = new Set([nextRank(state.rank), nextRank(nextRank(state.rank))]);
  const pool = hand.filter((c) => !soonRanks.has(c.rank));
  const pick = ctx.rng.shuffle(pool.length >= n ? pool : hand).slice(0, n);
  return { t: 'play', ids: pick.map((c) => c.id) };
}

export default {
  id: 'bluff',
  name: 'Bluff',
  emoji: '🤫',
  category: 'card',
  players: [3, 10],
  bots: true,
  minutes: 12,
  blurb: 'Play cards face down, claim what they are, and dare the table to doubt you.',
  howTo: [
    'The whole deck is dealt out. Ranks go round in order: aces first, then twos, threes, and so on up to kings, then aces again.',
    'On your turn put one to four cards face down on the pile and claim they are the current rank. Lying is allowed.',
    'Everyone else has ten seconds to tap Call Bluff. If the cards were really that rank, the caller picks up the whole pile; if not, the liar does.',
    'Shed every card, survive the last challenge window, and you win.',
  ],

  setup(ctx) {
    const deck = ctx.rng.shuffle(makeDeck());
    const hands = {};
    ctx.players.forEach((p) => { hands[p.id] = []; });
    deck.forEach((c, i) => hands[ctx.players[i % ctx.players.length].id].push(c));
    const state = { hands, pile: [], rank: 14, turn: 0, phase: 'play', selected: {}, lastPlay: null, lastOutcome: null, botCalls: {}, plays: 0, deadline: 0, log: 'Aces first. Who dares?' };
    startTurn(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'challenge') {
      if (ctx.now >= state.deadline) playStands(state, ctx);
      return;
    }
    const me = cur(state, ctx);
    const afk = !me.bot && me.connected === false;
    if (ctx.now < state.deadline && !afk) return;
    const a = botMove(state, me.id, ctx);
    if (a) apply(state, me.id, a, ctx);
    if (!state.over && state.phase === 'play') state.deadline = ctx.now + TURN_MS;
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const me = cur(state, ctx);
    const lp = state.lastPlay;
    return V.col([
      V.row([V.badge(`Calling ${rankName(state.rank)}s`, 'purple'), V.badge(`Pile: ${state.pile.length}`, 'gray'), V.timer(state.deadline, { label: state.phase === 'challenge' ? 'doubt it?' : undefined })], { center: true, wrap: true }),
      state.phase === 'challenge'
        ? V.text(`${ctx.name(lp.pid)} plays ${plural(lp.rank, lp.n)}. Anyone calling?`, { size: 'xl', center: true })
        : V.text(`${me.name} to play ${rankName(state.rank)}s`, { size: 'xl', center: true }),
      state.lastOutcome ? V.row([V.text(state.lastOutcome.honest ? 'Honest!' : 'Caught!', { size: 'lg', color: state.lastOutcome.honest ? 'green' : 'red' }), V.cards(state.lastOutcome.shown, { small: true })], { center: true }) : null,
      V.text(state.log, { muted: true, center: true }),
      V.players(ctx.players.map((p) => ({ name: `${p.name} · ${state.hands[p.id].length}`, color: p.color, status: p.id === me.id && state.phase === 'play' ? 'playing' : '', dim: p.connected === false }))),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const me = cur(state, ctx);
    const hand = sortByRank(state.hands[pid]);
    const sel = state.selected[pid] || [];
    const lp = state.lastPlay;
    const myTurn = state.phase === 'play' && me.id === pid;
    let instruction;
    if (state.phase === 'challenge') instruction = lp.pid === pid ? `You claimed ${plural(lp.rank, lp.n)}. Hold your nerve…` : `${ctx.name(lp.pid)} claims ${plural(lp.rank, lp.n)}. Believe it?`;
    else if (myTurn) instruction = sel.length ? `Tap Play to claim ${plural(state.rank, sel.length)}` : `Your turn: pick 1–4 cards to play as ${rankName(state.rank)}s`;
    else instruction = `Waiting for ${me.name} to play ${rankName(state.rank)}s…`;
    return V.col([
      V.row([V.text(instruction, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true }),
      state.phase === 'challenge' && lp.pid !== pid ? V.button('Call Bluff!', { t: 'call' }, { variant: 'danger', wide: true }) : null,
      myTurn && sel.length ? V.button(`Play ${plural(state.rank, sel.length)}`, { t: 'play' }, { variant: 'primary', wide: true }) : null,
      V.cards(hand.map((c) => ({ ...c, selected: sel.includes(c.id), action: myTurn ? { t: 'sel', id: c.id } : undefined, disabled: !myTurn })), { overlap: hand.length > 9 }),
      V.row([V.badge(`${hand.length} cards`, 'gray'), V.badge(`Pile ${state.pile.length}`, 'gray'), V.badge(`Next: ${rankName(state.rank)}s`, 'purple')], { center: true, wrap: true }),
      V.text(state.log, { muted: true, center: true, size: 'sm' }),
    ], { center: true });
  },
};
