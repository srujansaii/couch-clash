import { V } from '../core/view.js';
import { makeDeck } from '../core/cards.js';
import { fmtList } from '../core/util.js';

const START_CHIPS = 1000;
const SB = 10, BB = 20;
const MAX_HANDS = 20;
const TURN_MS = 30000;
const SHOWDOWN_MS = 7000;
const QUICK_MS = 3000;

// ---- hand evaluator --------------------------------------------------------
// Returns a number: higher is better. Category * 15^5 + packed tiebreak ranks.
const CAT = { HIGH: 0, PAIR: 1, TWO: 2, TRIPS: 3, STRAIGHT: 4, FLUSH: 5, FULL: 6, QUADS: 7, SFLUSH: 8 };
const CAT_NAME = ['high card', 'a pair', 'two pair', 'three of a kind', 'a straight', 'a flush', 'a full house', 'four of a kind', 'a straight flush'];

function straightHigh(ranks) {
  // ranks: distinct, sorted descending. Returns the top rank of a straight or 0.
  const set = new Set(ranks);
  if (set.has(14)) set.add(1);
  for (let hi = 14; hi >= 5; hi--) {
    let ok = true;
    for (let k = 0; k < 5; k++) if (!set.has(hi - k)) { ok = false; break; }
    if (ok) return hi;
  }
  return 0;
}
function pack(cat, kick) {
  let v = cat;
  for (let i = 0; i < 5; i++) v = v * 15 + (kick[i] || 0);
  return v;
}
export function eval5(cards) {
  const ranks = cards.map((c) => c.rank).sort((a, b) => b - a);
  const flush = cards.every((c) => c.suit === cards[0].suit);
  const count = {};
  for (const r of ranks) count[r] = (count[r] || 0) + 1;
  const groups = Object.entries(count).map(([r, n]) => [Number(r), n]).sort((a, b) => (b[1] - a[1]) || (b[0] - a[0]));
  const distinct = groups.map((g) => g[0]);
  const sh = distinct.length === 5 ? straightHigh(distinct) : 0;
  if (flush && sh) return pack(CAT.SFLUSH, [sh]);
  if (groups[0][1] === 4) return pack(CAT.QUADS, [groups[0][0], groups[1][0]]);
  if (groups[0][1] === 3 && groups[1][1] === 2) return pack(CAT.FULL, [groups[0][0], groups[1][0]]);
  if (flush) return pack(CAT.FLUSH, ranks);
  if (sh) return pack(CAT.STRAIGHT, [sh]);
  if (groups[0][1] === 3) return pack(CAT.TRIPS, [groups[0][0], groups[1][0], groups[2][0]]);
  if (groups[0][1] === 2 && groups[1][1] === 2) return pack(CAT.TWO, [groups[0][0], groups[1][0], groups[2][0]]);
  if (groups[0][1] === 2) return pack(CAT.PAIR, [groups[0][0], groups[1][0], groups[2][0], groups[3][0]]);
  return pack(CAT.HIGH, ranks);
}
export function evalBest(cards) {
  if (cards.length < 5) return 0;
  if (cards.length === 5) return eval5(cards);
  let best = 0;
  const n = cards.length;
  if (n === 6) {
    for (let a = 0; a < n; a++) { const v = eval5(cards.filter((_, i) => i !== a)); if (v > best) best = v; }
    return best;
  }
  // 7 cards: drop every pair of cards (21 combinations)
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) {
    const v = eval5(cards.filter((_, i) => i !== a && i !== b));
    if (v > best) best = v;
  }
  return best;
}
// Strength of the shared cards alone, so bots do not fall in love with a paired board.
function boardCategory(board) {
  if (board.length >= 5) return handCategory(eval5(board));
  const count = {};
  for (const c of board) count[c.rank] = (count[c.rank] || 0) + 1;
  const ns = Object.values(count).sort((a, b) => b - a);
  if (ns[0] === 4) return CAT.QUADS;
  if (ns[0] === 3) return CAT.TRIPS;
  if (ns[0] === 2) return ns[1] === 2 ? CAT.TWO : CAT.PAIR;
  return CAT.HIGH;
}
export const handCategory = (score) => Math.floor(score / 15 ** 5);
export const describe = (score) => CAT_NAME[handCategory(score)] || 'nothing';

// ---- pots from contributions ----------------------------------------------
export function buildPots(contrib, folded) {
  const levels = [...new Set(Object.values(contrib).filter((v) => v > 0))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const lvl of levels) {
    let amount = 0;
    for (const v of Object.values(contrib)) amount += Math.max(0, Math.min(v, lvl) - prev);
    const eligible = Object.keys(contrib).filter((pid) => contrib[pid] >= lvl && !folded[pid]);
    if (amount > 0) {
      if (pots.length && eligible.length && sameSet(pots[pots.length - 1].eligible, eligible)) pots[pots.length - 1].amount += amount;
      else pots.push({ amount, eligible });
    }
    prev = lvl;
  }
  return pots;
}
const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// ---- game flow -------------------------------------------------------------
const alive = (state, pid) => state.inHand.includes(pid) && !state.folded[pid];
const canAct = (state, pid) => alive(state, pid) && !state.allin[pid];
const toCall = (state, pid) => Math.min(state.chips[pid], state.curBet - state.bet[pid]);
const seatAfter = (ctx, idx, pred) => { const n = ctx.players.length; for (let k = 1; k <= n; k++) { const i = (idx + k) % n; if (pred(ctx.players[i].id)) return i; } return -1; };

function pay(state, pid, amt) {
  const a = Math.min(amt, state.chips[pid]);
  state.chips[pid] -= a;
  state.bet[pid] += a;
  state.contrib[pid] += a;
  if (state.chips[pid] === 0) state.allin[pid] = true;
  return a;
}

function startHand(state, ctx) {
  const withChips = ctx.players.filter((p) => state.chips[p.id] > 0).map((p) => p.id);
  if (withChips.length <= 1 || state.hand >= MAX_HANDS) return finish(state, ctx);
  state.hand++;
  state.phase = 'betting';
  state.street = 0;
  state.board = [];
  state.deck = ctx.rng.shuffle(makeDeck());
  state.inHand = withChips;
  state.folded = {}; state.allin = {}; state.bet = {}; state.contrib = {}; state.acted = {}; state.hole = {}; state.revealed = {};
  state.result = null;
  for (const pid of withChips) { state.bet[pid] = 0; state.contrib[pid] = 0; state.hole[pid] = [state.deck.pop(), state.deck.pop()]; }
  const has = (pid) => withChips.includes(pid);
  state.button = seatAfter(ctx, state.button, has);
  let sbIdx, bbIdx;
  if (withChips.length === 2) { sbIdx = state.button; bbIdx = seatAfter(ctx, sbIdx, has); }
  else { sbIdx = seatAfter(ctx, state.button, has); bbIdx = seatAfter(ctx, sbIdx, has); }
  pay(state, ctx.players[sbIdx].id, SB);
  pay(state, ctx.players[bbIdx].id, BB);
  state.curBet = BB;
  state.minRaise = BB;
  state.actor = seatAfter(ctx, bbIdx, (pid) => canAct(state, pid));
  state.deadline = ctx.now + TURN_MS;
  state.log = `Hand ${state.hand}: ${ctx.name(ctx.players[sbIdx].id)} posts ${SB}, ${ctx.name(ctx.players[bbIdx].id)} posts ${BB}`;
  if (state.actor < 0 || ctx.players.filter((p) => canAct(state, p.id)).length < 2) settleIfNeeded(state, ctx);
}

function roundDone(state, ctx) {
  for (const p of ctx.players) {
    const pid = p.id;
    if (!canAct(state, pid)) continue;
    if (!state.acted[pid] || state.bet[pid] !== state.curBet) return false;
  }
  return true;
}

function afterAction(state, ctx) {
  const live = state.inHand.filter((pid) => !state.folded[pid]);
  if (live.length === 1) return awardUncontested(state, ctx, live[0]);
  if (roundDone(state, ctx)) return nextStreet(state, ctx);
  state.actor = seatAfter(ctx, state.actor, (pid) => canAct(state, pid));
  state.deadline = ctx.now + TURN_MS;
}

function settleIfNeeded(state, ctx) {
  // Fewer than two players can still act: run the board out and show down.
  const actors = state.inHand.filter((pid) => canAct(state, pid));
  if (actors.length >= 2) return false;
  if (actors.length === 1) {
    // One player may still face a bet; let them act if they do.
    const pid = actors[0];
    if (state.bet[pid] < state.curBet) { state.actor = ctx.players.findIndex((p) => p.id === pid); state.deadline = ctx.now + TURN_MS; return true; }
  }
  while (state.board.length < 5) state.board.push(state.deck.pop());
  showdown(state, ctx);
  return true;
}

function nextStreet(state, ctx) {
  if (settleIfNeeded(state, ctx)) return;
  state.street++;
  if (state.street > 3) return showdown(state, ctx);
  for (const pid of state.inHand) state.bet[pid] = 0;
  state.acted = {};
  state.curBet = 0;
  state.minRaise = BB;
  if (state.street === 1) state.board.push(state.deck.pop(), state.deck.pop(), state.deck.pop());
  else state.board.push(state.deck.pop());
  state.actor = seatAfter(ctx, state.button, (pid) => canAct(state, pid));
  state.deadline = ctx.now + TURN_MS;
}

function awardUncontested(state, ctx, pid) {
  const total = Object.values(state.contrib).reduce((a, b) => a + b, 0);
  state.chips[pid] += total;
  state.phase = 'between';
  state.result = { lines: [`${ctx.name(pid)} takes ${total} — everyone else folded`], winners: [pid] };
  state.deadline = ctx.now + QUICK_MS;
}

function showdown(state, ctx) {
  const pots = buildPots(state.contrib, state.folded);
  const scores = {};
  for (const pid of state.inHand) if (!state.folded[pid]) { scores[pid] = evalBest([...state.hole[pid], ...state.board]); state.revealed[pid] = true; }
  const lines = [];
  const winners = new Set();
  pots.forEach((pot, i) => {
    let elig = pot.eligible.filter((pid) => scores[pid] != null);
    if (!elig.length) elig = Object.keys(scores);
    const best = Math.max(...elig.map((pid) => scores[pid]));
    const w = elig.filter((pid) => scores[pid] === best);
    const share = Math.floor(pot.amount / w.length);
    let rem = pot.amount - share * w.length;
    // odd chips go to the first winner after the button
    const order = [];
    for (let k = 1; k <= ctx.players.length; k++) { const pid = ctx.players[(state.button + k) % ctx.players.length].id; if (w.includes(pid)) order.push(pid); }
    for (const pid of order) { state.chips[pid] += share + (rem > 0 ? 1 : 0); if (rem > 0) rem--; winners.add(pid); }
    lines.push(`${fmtList(w.map((pid) => ctx.name(pid)))} win${w.length === 1 ? 's' : ''} ${pots.length > 1 ? (i === 0 ? 'the main pot' : `side pot ${i}`) + ` (${pot.amount})` : pot.amount} with ${describe(best)}`);
  });
  state.phase = 'showdown';
  state.result = { lines, winners: [...winners] };
  state.deadline = ctx.now + SHOWDOWN_MS;
}

function finish(state, ctx) {
  const scores = { ...state.chips };
  const best = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === best).map((p) => p.id);
  state.over = { winners, scores, summary: `${fmtList(winners.map((w) => ctx.name(w)))} ended with ${best} chips after ${state.hand} hand${state.hand === 1 ? '' : 's'}.` };
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  if (state.phase !== 'betting' || state.actor < 0) return;
  if (ctx.players[state.actor].id !== pid || !canAct(state, pid)) return;
  const need = toCall(state, pid);
  const name = ctx.name(pid);
  if (action.t === 'fold') {
    state.folded[pid] = true;
    state.log = `${name} folds`;
  } else if (action.t === 'check') {
    if (need > 0) return;
    state.acted[pid] = true;
    state.log = `${name} checks`;
  } else if (action.t === 'call') {
    if (need <= 0) return;
    pay(state, pid, need);
    state.acted[pid] = true;
    state.log = `${name} calls ${need}${state.allin[pid] ? ' (all in)' : ''}`;
  } else if (action.t === 'raise') {
    // Raise TO `to` chips (total bet this street).
    let to = action.to === 'min' ? state.curBet + state.minRaise
      : action.to === 'pot' ? state.curBet + need + potSize(state)
        : action.to === 'all' ? state.bet[pid] + state.chips[pid]
          : Math.floor(Number(action.text != null ? action.text : action.to));
    if (!Number.isFinite(to)) return;
    const maxTo = state.bet[pid] + state.chips[pid];
    if (to > maxTo) to = maxTo;
    const minTo = state.curBet + state.minRaise;
    if (to < minTo && to < maxTo) return;      // too small unless it is all-in
    if (to <= state.curBet) return;            // must actually raise
    const raiseBy = to - state.curBet;
    pay(state, pid, to - state.bet[pid]);
    if (raiseBy >= state.minRaise) state.minRaise = raiseBy;
    state.curBet = to;
    state.acted = { [pid]: true };
    state.log = `${name} raises to ${to}${state.allin[pid] ? ' (all in)' : ''}`;
  } else return;
  afterAction(state, ctx);
}

const potSize = (state) => Object.values(state.contrib).reduce((a, b) => a + b, 0);

// ---- bot -------------------------------------------------------------------
function preflopStrength(cards) {
  const [a, b] = cards.map((c) => c.rank).sort((x, y) => y - x);
  let s = (a + b) / 28;                       // 0.14 .. 1
  if (a === b) s += 0.35 + a / 60;            // pairs
  if (cards[0].suit === cards[1].suit) s += 0.08;
  if (a - b === 1) s += 0.06; else if (a - b === 2) s += 0.03;
  if (a >= 13 && b >= 11) s += 0.15;
  return Math.min(1, s);
}
function botMove(state, pid, ctx) {
  if (state.over || state.phase !== 'betting' || state.actor < 0 || ctx.players[state.actor].id !== pid || !canAct(state, pid)) return null;
  const need = toCall(state, pid);
  const pot = potSize(state);
  const rng = ctx.rng;
  let strength;
  if (state.street === 0) strength = preflopStrength(state.hole[pid]);
  else {
    const cat = handCategory(evalBest([...state.hole[pid], ...state.board]));
    const boardCat = boardCategory(state.board);
    strength = cat <= boardCat ? 0.25 + preflopStrength(state.hole[pid]) * 0.2 : Math.min(1, 0.45 + cat * 0.12);
  }
  const bluff = rng.chance(0.1);
  const big = need > Math.max(BB * 3, pot * 0.5);
  if (need === 0) {
    if ((strength > 0.7 && rng.chance(0.7)) || bluff) return { t: 'raise', to: rng.chance(0.3) ? 'pot' : 'min' };
    return { t: 'check' };
  }
  if (strength > 0.85 && rng.chance(0.5) && state.chips[pid] > need) return { t: 'raise', to: 'min' };
  if (strength > 0.6 || bluff) return { t: 'call' };
  if (!big && strength > 0.4) return { t: 'call' };
  if (need >= state.chips[pid] && strength > 0.75) return { t: 'call' };
  return { t: 'fold' };
}
const safeAuto = (state, pid) => (toCall(state, pid) === 0 ? { t: 'check' } : { t: 'fold' });

export default {
  id: 'holdem',
  name: "Hold'em",
  emoji: '♠️',
  category: 'card',
  players: [2, 8],
  bots: true,
  minutes: 20,
  blurb: 'No-limit poker with two hidden cards, five shared ones, and side pots done right.',
  howTo: [
    'Everyone starts with 1000 chips. Blinds are 10 and 20 and the dealer button moves one seat each hand.',
    'You get two private cards. Five shared cards arrive in stages: three, then one, then one, with a round of betting before each stage and after the last.',
    'On your turn Fold, Check or Call, or Raise (minimum, pot sized, all in, or type an amount).',
    'When betting is over the best five-card hand from your two plus the five shared cards takes the pot. Ties split; all-in players can only win what they matched.',
    'Play ends when one player holds every chip or after 20 hands; most chips wins.',
  ],

  setup(ctx) {
    const chips = {};
    for (const p of ctx.players) chips[p.id] = START_CHIPS;
    const state = { hand: 0, button: ctx.rng.int(ctx.players.length), chips, phase: 'between', street: 0, board: [], deck: [], inHand: [], hole: {}, folded: {}, allin: {}, bet: {}, contrib: {}, acted: {}, revealed: {}, curBet: 0, minRaise: BB, actor: -1, deadline: ctx.now, result: null, log: '' };
    state.button = (state.button - 1 + ctx.players.length) % ctx.players.length;
    startHand(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'betting') {
      if (state.actor < 0) return;
      const p = ctx.players[state.actor];
      const afk = !p.bot && p.connected === false;
      if (ctx.now < state.deadline && !afk) return;
      apply(state, p.id, safeAuto(state, p.id), ctx);
      return;
    }
    if (ctx.now >= state.deadline) startHand(state, ctx);
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const pots = buildPots(state.contrib, state.folded);
    const potTotal = pots.reduce((a, p) => a + p.amount, 0);
    const actorId = state.phase === 'betting' && state.actor >= 0 ? ctx.players[state.actor].id : null;
    const seats = ctx.players.map((p, i) => {
      const pid = p.id;
      const inHand = state.inHand.includes(pid);
      let status = !inHand ? (state.chips[pid] > 0 ? 'sitting out' : 'busted') : state.folded[pid] ? 'folded' : state.allin[pid] ? 'all in' : actorId === pid ? 'to act' : '';
      const show = state.revealed[pid] && !state.folded[pid];
      return V.col([
        V.row([
          i === state.button ? V.badge('D', 'yellow') : null,
          V.players([{ name: p.name, color: p.color, status, dim: !inHand || state.folded[pid] || p.connected === false }]),
        ], { center: true }),
        V.text(`${state.chips[pid]} chips${inHand && state.bet[pid] ? ` · bet ${state.bet[pid]}` : ''}`, { size: 'sm', muted: true }),
        inHand && !state.folded[pid] ? V.cards(state.hole[pid].map((c) => (show ? { ...c } : { id: c.id, rank: c.rank, suit: c.suit, faceDown: true })), { small: true, overlap: true }) : null,
      ], { center: true });
    });
    return V.col([
      V.row([V.badge(`Hand ${state.hand} of ${MAX_HANDS}`), V.badge(`Blinds ${SB}/${BB}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      state.board.length ? V.cards(state.board.map((c) => ({ ...c }))) : V.text('Pre-flop', { muted: true, center: true }),
      V.text(pots.length > 1 ? `Pots: ${pots.map((p) => p.amount).join(' + ')} = ${potTotal}` : `Pot: ${potTotal}`, { size: 'lg', center: true }),
      state.result ? V.col(state.result.lines.map((l) => V.text(l, { center: true, color: 'green' })), { center: true }) : V.text(state.log, { muted: true, center: true, size: 'sm' }),
      V.row(seats, { center: true, wrap: true, gap: 16 }),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const inHand = state.inHand.includes(pid);
    const actorId = state.phase === 'betting' && state.actor >= 0 ? ctx.players[state.actor].id : null;
    const myTurn = actorId === pid;
    const need = inHand ? toCall(state, pid) : 0;
    const pot = potSize(state);
    let instruction;
    if (state.phase !== 'betting') instruction = state.result ? state.result.lines[0] : 'Next hand coming up…';
    else if (!inHand) instruction = state.chips[pid] > 0 ? 'Sitting out this hand' : 'Out of chips: watch the table';
    else if (state.folded[pid]) instruction = 'You folded. Waiting for the hand to finish…';
    else if (state.allin[pid]) instruction = 'You are all in. Waiting…';
    else if (myTurn) instruction = need > 0 ? `Your turn: ${need} to call` : 'Your turn: check or bet';
    else instruction = `Waiting for ${ctx.name(actorId)}…`;
    const items = [
      V.row([V.text(instruction, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true }),
      inHand ? V.cards(state.hole[pid].map((c) => ({ ...c }))) : null,
      state.board.length ? V.row([V.text('Board', { muted: true, size: 'sm' }), V.cards(state.board.map((c) => ({ ...c })), { small: true, overlap: true })], { center: true }) : null,
      V.row([V.badge(`${state.chips[pid]} chips`, 'yellow'), V.badge(`Pot ${pot}`, 'gray'), inHand && state.bet[pid] ? V.badge(`Your bet ${state.bet[pid]}`, 'blue') : null], { center: true, wrap: true }),
    ];
    if (myTurn && canAct(state, pid)) {
      const minTo = state.curBet + state.minRaise;
      const maxTo = state.bet[pid] + state.chips[pid];
      const canRaise = maxTo > state.curBet;
      items.push(V.row([
        V.button('Fold', { t: 'fold' }, { variant: 'danger' }),
        need > 0 ? V.button(`Call ${need}`, { t: 'call' }, { variant: 'primary' }) : V.button('Check', { t: 'check' }, { variant: 'primary' }),
      ], { center: true }));
      if (canRaise) {
        items.push(V.row([
          V.button(`Raise to ${Math.min(minTo, maxTo)}`, { t: 'raise', to: 'min' }, { variant: 'soft', small: true }),
          V.button(`Pot (${Math.min(state.curBet + need + pot, maxTo)})`, { t: 'raise', to: 'pot' }, { variant: 'soft', small: true }),
          V.button(`All in (${maxTo})`, { t: 'raise', to: 'all' }, { variant: 'danger', small: true }),
        ], { center: true, wrap: true }));
        items.push(V.input({ t: 'raise' }, { numeric: true, key: 'raise' + state.hand + '-' + state.street, placeholder: `Raise to (min ${Math.min(minTo, maxTo)})`, submitLabel: 'Raise', maxLen: 6 }));
      }
    }
    items.push(V.text(state.log, { muted: true, center: true, size: 'sm' }));
    return V.col(items, { center: true });
  },
};
