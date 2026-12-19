import { V } from '../core/view.js';
import { makeDeck, cardLabel } from '../core/cards.js';
import { fmtList } from '../core/util.js';

const HOLES = 3;
const TURN_MS = 30000;
const HOLE_END_MS = 7000;
const MAX_TURNS_PER_HOLE = 300;

const cur = (state, ctx) => ctx.players[state.turn];
const value = (c) => (c.rank === 13 ? 0 : c.rank === 2 ? -2 : c.rank === 14 ? 1 : c.rank >= 11 ? 10 : c.rank);
const topDiscard = (state) => state.discard[state.discard.length - 1];

function scoreGrid(grid) {
  let total = 0;
  for (let col = 0; col < 3; col++) {
    const a = grid[col].card, b = grid[col + 3].card;
    if (a.rank !== b.rank) total += value(a) + value(b);
  }
  return total;
}

function drawStock(state, ctx) {
  if (!state.stock.length && state.discard.length > 1) {
    const keep = state.discard.pop();
    state.stock = ctx.rng.shuffle(state.discard);
    state.discard = [keep];
  }
  return state.stock.pop() || null;
}

function dealHole(state, ctx) {
  const decks = ctx.players.length >= 5 ? 2 : 1;
  state.stock = ctx.rng.shuffle(makeDeck({ decks }));
  state.grids = {};
  for (const p of ctx.players) state.grids[p.id] = Array.from({ length: 6 }, () => ({ card: state.stock.pop(), up: false }));
  state.discard = [state.stock.pop()];
  state.phase = 'flip';
  state.drawn = null; state.from = null; state.mustFlip = false;
  state.finisher = null; state.remaining = [];
  state.turn = (state.hole - 1) % ctx.players.length;
  state.turnsThisHole = 0;
  state.deadline = ctx.now + TURN_MS;
  state.log = `Hole ${state.hole}: flip two cards to start.`;
}

const upCount = (grid) => grid.filter((s) => s.up).length;

function flipPhaseDone(state, ctx) {
  if (!ctx.players.every((p) => upCount(state.grids[p.id]) >= 2)) return;
  state.phase = 'turn';
  state.deadline = ctx.now + TURN_MS;
  state.log = `${cur(state, ctx).name} tees off.`;
}

function endTurn(state, ctx) {
  const pid = cur(state, ctx).id;
  state.drawn = null; state.from = null; state.mustFlip = false;
  state.turnsThisHole++;
  if (state.finisher == null && upCount(state.grids[pid]) === 6) {
    state.finisher = pid;
    state.remaining = ctx.players.filter((p) => p.id !== pid).map((p) => p.id);
    state.log = `${ctx.name(pid)} is all face up! Everyone else gets one last turn.`;
  } else if (state.finisher != null) {
    state.remaining = state.remaining.filter((id) => id !== pid);
  }
  if ((state.finisher != null && !state.remaining.length) || state.turnsThisHole >= MAX_TURNS_PER_HOLE) return scoreHole(state, ctx);
  state.turn = (state.turn + 1) % ctx.players.length;
  if (state.finisher != null && state.turn === ctx.players.findIndex((p) => p.id === state.finisher)) state.turn = (state.turn + 1) % ctx.players.length;
  state.deadline = ctx.now + TURN_MS;
}

function scoreHole(state, ctx) {
  for (const p of ctx.players) {
    for (const s of state.grids[p.id]) s.up = true;
    const sc = scoreGrid(state.grids[p.id]);
    state.scores[p.id].push(sc);
  }
  state.phase = 'holeEnd';
  state.deadline = ctx.now + HOLE_END_MS;
  state.log = `Hole ${state.hole} scored.`;
  if (state.hole >= HOLES) {
    const totals = {};
    for (const p of ctx.players) totals[p.id] = state.scores[p.id].reduce((a, b) => a + b, 0);
    const best = Math.min(...Object.values(totals));
    const winners = ctx.players.filter((p) => totals[p.id] === best).map((p) => p.id);
    const scores = {};
    for (const p of ctx.players) scores[p.id] = -totals[p.id];
    state.over = { winners, scores, summary: `${fmtList(winners.map((w) => ctx.name(w)))} finished ${best} after ${HOLES} holes (lower is better; scores shown negated).` };
  }
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  const grid = state.grids[pid];
  if (!grid) return;
  if (state.phase === 'flip') {
    if (action.t !== 'flip' || upCount(grid) >= 2) return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i > 5 || grid[i].up) return;
    grid[i].up = true;
    flipPhaseDone(state, ctx);
    return;
  }
  if (state.phase !== 'turn' || cur(state, ctx).id !== pid) return;
  const name = ctx.name(pid);
  if (state.mustFlip) {
    if (action.t !== 'flip') return;
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i > 5 || grid[i].up) return;
    grid[i].up = true;
    state.log = `${name} flipped ${cardLabel(grid[i].card)}.`;
    endTurn(state, ctx);
    return;
  }
  if (!state.drawn) {
    if (action.t === 'stock') {
      const c = drawStock(state, ctx);
      if (!c) return scoreHole(state, ctx);
      state.drawn = c; state.from = 'stock';
      state.deadline = ctx.now + TURN_MS;
    } else if (action.t === 'take') {
      if (state.discard.length === 0) return;
      state.drawn = state.discard.pop(); state.from = 'discard';
      state.log = `${name} took ${cardLabel(state.drawn)} from the discard.`;
      state.deadline = ctx.now + TURN_MS;
    }
    return;
  }
  if (action.t === 'swap') {
    const i = Number(action.i);
    if (!Number.isInteger(i) || i < 0 || i > 5) return;
    const out = grid[i].card;
    grid[i] = { card: state.drawn, up: true };
    state.discard.push(out);
    state.log = `${name} swapped in ${cardLabel(state.drawn)}, discarding ${cardLabel(out)}.`;
    endTurn(state, ctx);
  } else if (action.t === 'toss') {
    if (state.from !== 'stock') return;
    state.discard.push(state.drawn);
    state.log = `${name} discarded ${cardLabel(state.drawn)}.`;
    state.drawn = null; state.from = null;
    if (grid.some((s) => !s.up)) { state.mustFlip = true; state.deadline = ctx.now + TURN_MS; }
    else endTurn(state, ctx);
  }
}

// ---- bot -------------------------------------------------------------------
function bestSwap(grid, card) {
  // Returns the slot index to swap into, or -1 if swapping is a bad idea.
  const partner = (i) => (i < 3 ? i + 3 : i - 3);
  // Complete a column pair with a face-up partner of the same rank.
  for (let i = 0; i < 6; i++) if (grid[partner(i)].up && grid[partner(i)].card.rank === card.rank && !(grid[i].up && grid[i].card.rank === card.rank)) return i;
  // Replace the worst face-up card if it improves things (do not break an existing pair).
  let worst = -1, worstV = value(card);
  for (let i = 0; i < 6; i++) {
    if (!grid[i].up) continue;
    const p = partner(i);
    if (grid[p].up && grid[p].card.rank === grid[i].card.rank) continue;
    if (value(grid[i].card) > worstV) { worstV = value(grid[i].card); worst = i; }
  }
  if (worst >= 0) return worst;
  // A low card is worth putting over an unknown one.
  if (value(card) <= 3) { const down = grid.findIndex((s) => !s.up); if (down >= 0) return down; }
  return -1;
}
function botMove(state, pid, ctx) {
  if (state.over) return null;
  const grid = state.grids[pid];
  if (state.phase === 'flip') {
    if (upCount(grid) >= 2) return null;
    const down = grid.map((s, i) => (s.up ? -1 : i)).filter((i) => i >= 0);
    return { t: 'flip', i: ctx.rng.pick(down) };
  }
  if (state.phase !== 'turn' || cur(state, ctx).id !== pid) return null;
  if (state.mustFlip) {
    const down = grid.map((s, i) => (s.up ? -1 : i)).filter((i) => i >= 0);
    return { t: 'flip', i: ctx.rng.pick(down) };
  }
  if (!state.drawn) {
    const top = topDiscard(state);
    if (top && bestSwap(grid, top) >= 0 && (value(top) <= 4 || grid.some((s, i) => s.up && s.card.rank === top.rank))) return { t: 'take' };
    return { t: 'stock' };
  }
  const slot = bestSwap(grid, state.drawn);
  if (slot >= 0) return { t: 'swap', i: slot };
  if (state.from === 'stock') return { t: 'toss' };
  // Forced to keep a discard pick: put it over the worst face-up card or any face-down one.
  let idx = grid.findIndex((s) => !s.up);
  if (idx < 0) { let w = 0; for (let i = 1; i < 6; i++) if (value(grid[i].card) > value(grid[w].card)) w = i; idx = w; }
  return { t: 'swap', i: idx };
}

export default {
  id: 'golf',
  name: 'Six-Card Golf',
  emoji: '⛳',
  category: 'card',
  players: [2, 8],
  bots: true,
  minutes: 12,
  blurb: 'Six hidden cards each. Swap, flip and pair them up to post the lowest score over three holes.',
  howTo: [
    'Each player gets six face-down cards in two rows of three and flips two to begin.',
    'On your turn draw from the stock or take the top discard, then swap it with one of your six (it stays face up) or discard a stock draw and flip one of your hidden cards.',
    'When someone has all six face up, everyone else gets one final turn, then the hole is scored.',
    'Number cards count their value, aces 1, jacks and queens 10, kings 0, twos minus 2. Two cards of the same rank in a column cancel to 0.',
    'Lowest total after three holes wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = [];
    const state = { hole: 1, scores, grids: {}, stock: [], discard: [], phase: 'flip', turn: 0, drawn: null, from: null, mustFlip: false, finisher: null, remaining: [], turnsThisHole: 0, deadline: ctx.now, log: '' };
    dealHole(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    const timeUp = ctx.now >= state.deadline;
    if (state.phase === 'flip') {
      const waiting = ctx.players.filter((p) => upCount(state.grids[p.id]) < 2);
      const allAfk = waiting.every((p) => !p.bot && p.connected === false);
      if (!timeUp && !allAfk) return;
      for (const p of waiting) for (let k = 0; k < 2 && upCount(state.grids[p.id]) < 2; k++) apply(state, p.id, botMove(state, p.id, ctx), ctx);
      return;
    }
    if (state.phase === 'turn') {
      const me = cur(state, ctx);
      const afk = !me.bot && me.connected === false;
      if (!timeUp && !afk) return;
      for (let k = 0; k < 3 && state.phase === 'turn' && cur(state, ctx).id === me.id; k++) {
        const a = botMove(state, me.id, ctx);
        if (!a) break;
        apply(state, me.id, a, ctx);
      }
      return;
    }
    if (state.phase === 'holeEnd' && timeUp) { state.hole++; dealHole(state, ctx); }
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const top = topDiscard(state);
    const me = cur(state, ctx);
    const grids = ctx.players.map((p) => {
      const g = state.grids[p.id];
      const turn = state.phase === 'turn' && me.id === p.id;
      const total = state.scores[p.id].reduce((a, b) => a + b, 0);
      return V.col([
        V.players([{ name: p.name, color: p.color, status: turn ? 'playing' : state.finisher === p.id ? 'done' : '', dim: p.connected === false }]),
        V.cards(g.slice(0, 3).map((s) => ({ id: s.card.id, rank: s.card.rank, suit: s.card.suit, faceDown: !s.up })), { small: true }),
        V.cards(g.slice(3).map((s) => ({ id: s.card.id, rank: s.card.rank, suit: s.card.suit, faceDown: !s.up })), { small: true }),
        V.text(`${state.scores[p.id].join(' + ') || '—'}${state.scores[p.id].length > 1 ? ` = ${total}` : ''}`, { size: 'sm', muted: true }),
      ], { center: true });
    });
    return V.col([
      V.row([V.badge(`Hole ${state.hole} of ${HOLES}`), V.badge(`Stock ${state.stock.length}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      V.row([V.text('Discard', { muted: true, size: 'sm' }), top ? V.cards([{ ...top }], { small: true }) : V.text('empty', { muted: true })], { center: true }),
      V.text(state.phase === 'flip' ? 'Everyone flips two cards' : state.phase === 'holeEnd' ? state.log : `${me.name}'s turn`, { size: 'lg', center: true }),
      V.text(state.log, { muted: true, center: true, size: 'sm' }),
      V.row(grids, { center: true, wrap: true, gap: 16 }),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const grid = state.grids[pid];
    const me = cur(state, ctx);
    const myTurn = state.phase === 'turn' && me.id === pid;
    const top = topDiscard(state);
    let instruction, tapMode = null;
    if (state.phase === 'flip') {
      if (upCount(grid) < 2) { instruction = `Tap ${2 - upCount(grid)} card${upCount(grid) === 1 ? '' : 's'} to flip face up`; tapMode = 'flip'; }
      else instruction = 'Waiting for the others to flip…';
    } else if (state.phase === 'holeEnd') instruction = `Hole ${state.hole}: you scored ${state.scores[pid][state.scores[pid].length - 1]}`;
    else if (!myTurn) instruction = `Waiting for ${me.name}…`;
    else if (state.mustFlip) { instruction = 'Tap a face-down card to flip it'; tapMode = 'flip'; }
    else if (!state.drawn) instruction = 'Your turn: draw from the stock or take the discard';
    else { instruction = `Tap a card to swap with ${cardLabel(state.drawn)}${state.from === 'stock' ? ', or discard it' : ''}`; tapMode = 'swap'; }
    const cell = (s, i) => ({
      id: s.card.id, rank: s.card.rank, suit: s.card.suit, faceDown: !s.up,
      action: tapMode === 'flip' && !s.up ? { t: 'flip', i } : tapMode === 'swap' ? { t: 'swap', i } : undefined,
      disabled: !(tapMode === 'swap' || (tapMode === 'flip' && !s.up)),
    });
    const total = state.scores[pid].reduce((a, b) => a + b, 0);
    return V.col([
      V.row([V.text(instruction, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true }),
      V.cards(grid.slice(0, 3).map((s, i) => cell(s, i))),
      V.cards(grid.slice(3).map((s, i) => cell(s, i + 3))),
      myTurn && !state.drawn && !state.mustFlip ? V.row([
        V.button('Draw from stock', { t: 'stock' }, { variant: 'primary' }),
        V.button(top ? `Take ${cardLabel(top)}` : 'Take discard', { t: 'take' }, { variant: 'soft', disabled: !top }),
      ], { center: true, wrap: true }) : null,
      myTurn && state.drawn ? V.row([
        V.text('Drawn:', { muted: true }), V.cards([{ ...state.drawn }], { small: true }),
        state.from === 'stock' ? V.button('Discard it', { t: 'toss' }, { variant: 'ghost' }) : null,
      ], { center: true }) : null,
      !myTurn && top ? V.row([V.text('Discard:', { muted: true, size: 'sm' }), V.cards([{ ...top }], { small: true })], { center: true }) : null,
      V.row([V.badge(`Hole ${state.hole}/${HOLES}`, 'gray'), V.badge(`Total so far: ${total}`, 'gray')], { center: true }),
      V.text(state.log, { muted: true, center: true, size: 'sm' }),
    ], { center: true });
  },
};
