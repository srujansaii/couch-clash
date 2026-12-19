import { V } from '../core/view.js';
import { makeDeck, rankName, sortByRank } from '../core/cards.js';
import { fmtList } from '../core/util.js';

const TURN_MS = 30000;
const MAX_TURNS = 600;
const MEMORY = 24;

const cur = (state, ctx) => ctx.players[state.turn];
const plural = (r) => `${rankName(r)}s`;

function layBooks(state, ctx, pid) {
  const hand = state.hands[pid];
  const count = {};
  for (const c of hand) count[c.rank] = (count[c.rank] || 0) + 1;
  let made = false;
  for (const [r, n] of Object.entries(count)) {
    if (n === 4) {
      const rank = Number(r);
      state.hands[pid] = state.hands[pid].filter((c) => c.rank !== rank);
      state.books[pid].push(rank);
      made = true;
      state.log += ` ${ctx.name(pid)} completes a book of ${plural(rank)}!`;
    }
  }
  return made;
}

function totalBooks(state) { return Object.values(state.books).reduce((a, b) => a + b.length, 0); }

function checkEnd(state, ctx, why) {
  const handsEmpty = ctx.players.every((p) => state.hands[p.id].length === 0);
  if (totalBooks(state) < 13 && !(handsEmpty && state.stock.length === 0) && state.turns < MAX_TURNS) return false;
  const scores = {};
  for (const p of ctx.players) scores[p.id] = state.books[p.id].length;
  const best = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === best).map((p) => p.id);
  state.over = { winners, scores, summary: why || `${fmtList(winners.map((w) => ctx.name(w)))} collected ${best} book${best === 1 ? '' : 's'}.` };
  return true;
}

function startTurn(state, ctx) {
  state.target = null;
  state.askRank = null;
  state.deadline = ctx.now + TURN_MS;
  // A player with no cards draws one, or sits out until the stock is gone.
  for (let guard = 0; guard < ctx.players.length; guard++) {
    const pid = cur(state, ctx).id;
    if (state.hands[pid].length) return;
    if (state.stock.length) { state.hands[pid].push(state.stock.pop()); layBooks(state, ctx, pid); if (state.hands[pid].length) return; }
    state.turn = (state.turn + 1) % ctx.players.length;
  }
}

function nextTurn(state, ctx) {
  state.turns++;
  if (checkEnd(state, ctx)) return;
  state.turn = (state.turn + 1) % ctx.players.length;
  startTurn(state, ctx);
  checkEnd(state, ctx);
}

function ask(state, ctx, pid, targetId, rank) {
  const me = ctx.name(pid), them = ctx.name(targetId);
  state.botMemory.push({ pid, rank });
  if (state.botMemory.length > MEMORY) state.botMemory.shift();
  const got = state.hands[targetId].filter((c) => c.rank === rank);
  if (got.length) {
    state.hands[targetId] = state.hands[targetId].filter((c) => c.rank !== rank);
    state.hands[pid].push(...got);
    state.log = `${me} asked ${them} for ${plural(rank)} and got ${got.length}.`;
    layBooks(state, ctx, pid);
    state.turns++;
    if (checkEnd(state, ctx)) return;
    startTurn(state, ctx);   // go again
    return;
  }
  state.log = `${me} asked ${them} for ${plural(rank)}. Go fish!`;
  if (state.stock.length) {
    const drawn = state.stock.pop();
    state.hands[pid].push(drawn);
    if (drawn.rank === rank) {
      state.log += ` ${me} fished the ${plural(rank).slice(0, -1)} they wanted and goes again!`;
      layBooks(state, ctx, pid);
      state.turns++;
      if (checkEnd(state, ctx)) return;
      startTurn(state, ctx);
      return;
    }
    layBooks(state, ctx, pid);
  }
  nextTurn(state, ctx);
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  const me = cur(state, ctx);
  if (me.id !== pid) return;
  const hand = state.hands[pid];
  if (action.t === 'target') {
    const t = ctx.players.find((p) => p.id === action.pid);
    if (!t || t.id === pid || !state.hands[t.id].length) return;
    state.target = t.id;
  } else if (action.t === 'rank') {
    const rank = Number(action.rank);
    if (!hand.some((c) => c.rank === rank)) return;
    state.askRank = rank;
  } else if (action.t === 'ask') {
    const t = ctx.players.find((p) => p.id === action.pid);
    const rank = Number(action.rank);
    if (!t || t.id === pid || !state.hands[t.id].length || !hand.some((c) => c.rank === rank)) return;
    state.target = t.id; state.askRank = rank;
  } else return;
  if (state.target && state.askRank) ask(state, ctx, pid, state.target, state.askRank);
}

function botMove(state, pid, ctx) {
  if (state.over || cur(state, ctx).id !== pid) return null;
  const hand = state.hands[pid];
  if (!hand.length) return null;
  const targets = ctx.players.filter((p) => p.id !== pid && state.hands[p.id].length);
  if (!targets.length) return null;
  const mine = new Set(hand.map((c) => c.rank));
  // Someone recently asked for a rank we hold: they must have it.
  for (let i = state.botMemory.length - 1; i >= 0; i--) {
    const m = state.botMemory[i];
    if (m.pid !== pid && mine.has(m.rank) && targets.some((t) => t.id === m.pid)) return { t: 'ask', pid: m.pid, rank: m.rank };
  }
  const count = {};
  for (const c of hand) count[c.rank] = (count[c.rank] || 0) + 1;
  const best = Math.max(...Object.values(count));
  const ranks = Object.keys(count).filter((r) => count[r] === best).map(Number);
  return { t: 'ask', pid: ctx.rng.pick(targets).id, rank: ctx.rng.pick(ranks) };
}

export default {
  id: 'gofish',
  name: 'Go Fish',
  emoji: '🐟',
  category: 'card',
  players: [2, 6],
  bots: true,
  minutes: 8,
  blurb: 'Ask for the ranks you hold, collect sets of four, and send your rivals fishing.',
  howTo: [
    'Pick an opponent and a rank you already hold. If they have any cards of that rank, you take them all and ask again.',
    'If they have none you go fish: draw one card. Drawing the rank you asked for earns another go.',
    'Four of a kind is a book and is laid down right away.',
    'The game ends when all thirteen books are out or no cards remain; most books wins.',
  ],

  setup(ctx) {
    const deck = ctx.rng.shuffle(makeDeck());
    const per = ctx.players.length >= 4 ? 5 : 7;
    const hands = {}, books = {};
    for (const p of ctx.players) { hands[p.id] = deck.splice(0, per); books[p.id] = []; }
    const state = { hands, stock: deck, books, turn: 0, target: null, askRank: null, botMemory: [], turns: 0, deadline: ctx.now + TURN_MS, log: 'Fresh hands dealt.' };
    for (const p of ctx.players) layBooks(state, ctx, p.id);
    startTurn(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    const me = cur(state, ctx);
    const afk = !me.bot && me.connected === false;
    if (ctx.now < state.deadline && !afk) return;
    const a = botMove(state, me.id, ctx);
    if (a) apply(state, me.id, a, ctx);
    else nextTurn(state, ctx);
    if (!state.over) state.deadline = ctx.now + TURN_MS;
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const me = cur(state, ctx);
    return V.col([
      V.row([V.badge(`${totalBooks(state)} of 13 books`), V.badge(`Stock ${state.stock.length}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      V.text(`${me.name}'s turn`, { size: 'lg', center: true }),
      V.text(state.log, { center: true, muted: true }),
      V.scores(ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.books[p.id].length, note: `${state.hands[p.id].length} in hand${state.books[p.id].length ? ' · ' + state.books[p.id].map(plural).join(', ') : ''}`, highlight: p.id === me.id }))),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const me = cur(state, ctx);
    const myTurn = me.id === pid;
    const hand = sortByRank(state.hands[pid]);
    const books = state.books[pid];
    let instruction;
    if (!myTurn) instruction = `Waiting for ${me.name}…`;
    else if (!state.target && !state.askRank) instruction = 'Your turn: pick who to ask and tap a card for the rank';
    else if (!state.target) instruction = `Asking for ${plural(state.askRank)}: now pick who`;
    else instruction = `Asking ${ctx.name(state.target)}: now tap a card for the rank`;
    return V.col([
      V.row([V.text(instruction, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true }),
      myTurn ? V.row(ctx.players.filter((p) => p.id !== pid).map((p) => V.button(`${p.name} (${state.hands[p.id].length})`, { t: 'target', pid: p.id }, { variant: state.target === p.id ? 'primary' : 'soft', small: true, disabled: !state.hands[p.id].length, color: p.color })), { center: true, wrap: true }) : null,
      V.cards(hand.map((c) => ({ ...c, selected: state.askRank === c.rank && myTurn, action: myTurn ? { t: 'rank', rank: c.rank } : undefined, disabled: !myTurn })), { overlap: hand.length > 8 }),
      V.text(books.length ? `Your books: ${books.map(plural).join(', ')}` : 'No books yet', { center: true, muted: true, size: 'sm' }),
      V.text(state.log, { center: true, muted: true, size: 'sm' }),
    ], { center: true });
  },
};
