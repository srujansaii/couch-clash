import { V } from '../core/view.js';
import { makeDeck, sortHand } from '../core/cards.js';
import { fmtList } from '../core/util.js';

const PASS_MS = 45000;
const TURN_MS = 30000;
const TRICK_MS = 1800;
const SCORE_MS = 6000;
const TARGET = 50;
const MAX_HANDS = 12;
const PASS_DIRS = ['left', 'right', 'across', 'none'];

const isPoints = (c) => c.suit === '♥' || (c.suit === '♠' && c.rank === 12);
const pointsOf = (c) => (c.suit === '♥' ? 1 : c.suit === '♠' && c.rank === 12 ? 13 : 0);
const cur = (state, ctx) => ctx.players[state.turn];

function deal(state, ctx) {
  const deck = ctx.rng.shuffle(makeDeck());
  for (const p of ctx.players) state.hands[p.id] = deck.splice(0, 13);
  state.taken = {}; state.passSel = {}; state.passed = {};
  for (const p of ctx.players) state.taken[p.id] = [];
  state.trick = []; state.heartsBroken = false; state.trickNo = 0; state.lastTrick = null;
  state.passDir = PASS_DIRS[state.hand % 4];
  if (state.passDir === 'none') beginPlay(state, ctx);
  else { state.phase = 'pass'; state.deadline = ctx.now + PASS_MS; }
}

function passOffset(dir) { return dir === 'left' ? 1 : dir === 'right' ? 3 : 2; }

function doPass(state, ctx) {
  const off = passOffset(state.passDir);
  const moving = {};
  ctx.players.forEach((p, i) => {
    const ids = state.passSel[p.id] || [];
    moving[ctx.players[(i + off) % 4].id] = state.hands[p.id].filter((c) => ids.includes(c.id));
    state.hands[p.id] = state.hands[p.id].filter((c) => !ids.includes(c.id));
  });
  for (const p of ctx.players) state.hands[p.id].push(...moving[p.id]);
  beginPlay(state, ctx);
}

function beginPlay(state, ctx) {
  state.phase = 'play';
  const holder = ctx.players.findIndex((p) => state.hands[p.id].some((c) => c.id === '2♣'));
  state.turn = holder; state.leader = holder;
  state.deadline = ctx.now + TURN_MS;
}

function legal(state, pid) {
  const hand = state.hands[pid];
  const first = state.trickNo === 0;
  if (state.trick.length === 0) {
    if (first) return hand.filter((c) => c.id === '2♣');
    if (!state.heartsBroken) { const nonH = hand.filter((c) => c.suit !== '♥'); if (nonH.length) return nonH; }
    return hand;
  }
  const lead = state.trick[0].card.suit;
  const follow = hand.filter((c) => c.suit === lead);
  if (follow.length) return follow;
  if (first) { const clean = hand.filter((c) => !isPoints(c)); if (clean.length) return clean; }
  return hand;
}

function trickWinner(trick) {
  const lead = trick[0].card.suit;
  let best = trick[0];
  for (const t of trick) if (t.card.suit === lead && t.card.rank > best.card.rank) best = t;
  return best.pid;
}

function playCard(state, ctx, pid, id) {
  const hand = state.hands[pid];
  const card = hand.find((c) => c.id === id);
  if (!card || !legal(state, pid).some((c) => c.id === id)) return false;
  state.hands[pid] = hand.filter((c) => c.id !== id);
  state.trick.push({ pid, card });
  if (card.suit === '♥') state.heartsBroken = true;
  if (state.trick.length === 4) { state.phase = 'trickEnd'; state.deadline = ctx.now + TRICK_MS; }
  else { state.turn = (state.turn + 1) % 4; state.deadline = ctx.now + TURN_MS; }
  return true;
}

function finishTrick(state, ctx) {
  const w = trickWinner(state.trick);
  state.taken[w].push(...state.trick.map((t) => t.card));
  state.lastTrick = { winner: w, cards: state.trick.map((t) => ({ ...t })) };
  state.trick = [];
  state.trickNo++;
  if (state.trickNo === 13) return scoreHand(state, ctx);
  state.turn = ctx.players.findIndex((p) => p.id === w); state.leader = state.turn;
  state.phase = 'play';
  state.deadline = ctx.now + TURN_MS;
}

function scoreHand(state, ctx) {
  const pts = {};
  for (const p of ctx.players) pts[p.id] = state.taken[p.id].reduce((s, c) => s + pointsOf(c), 0);
  const shooter = ctx.players.find((p) => pts[p.id] === 26);
  if (shooter) { for (const p of ctx.players) pts[p.id] = p.id === shooter.id ? 0 : 26; state.log = `${shooter.name} shot the moon! Everyone else takes 26.`; }
  else state.log = 'Hand scored.';
  state.handPts = pts;
  for (const p of ctx.players) state.scores[p.id] += pts[p.id];
  state.hand++;
  const worst = Math.max(...Object.values(state.scores));
  if (worst >= TARGET || state.hand >= MAX_HANDS) {
    const best = Math.min(...Object.values(state.scores));
    const winners = ctx.players.filter((p) => state.scores[p.id] === best).map((p) => p.id);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} kept the lowest score (${best}) after ${state.hand} hand${state.hand === 1 ? '' : 's'}.` };
    return;
  }
  state.phase = 'scored';
  state.deadline = ctx.now + SCORE_MS;
}

function apply(state, pid, action, ctx) {
  if (state.over || !action || typeof action !== 'object') return;
  if (state.phase === 'pass') {
    if (state.passed[pid]) return;
    const hand = state.hands[pid];
    if (!hand) return;
    if (action.t === 'sel') {
      if (!hand.some((c) => c.id === action.id)) return;
      const sel = state.passSel[pid] || (state.passSel[pid] = []);
      const i = sel.indexOf(action.id);
      if (i >= 0) sel.splice(i, 1); else if (sel.length < 3) sel.push(action.id);
    } else if (action.t === 'pass') {
      const ids = Array.isArray(action.ids) ? [...new Set(action.ids.map(String))] : (state.passSel[pid] || []);
      if (ids.length !== 3 || !ids.every((id) => hand.some((c) => c.id === id))) return;
      state.passSel[pid] = ids;
      state.passed[pid] = true;
      if (ctx.players.every((p) => state.passed[p.id])) doPass(state, ctx);
    }
    return;
  }
  if (state.phase === 'play' && action.t === 'play') {
    if (cur(state, ctx).id !== pid) return;
    playCard(state, ctx, pid, action.id);
  }
}

// ---- bot -------------------------------------------------------------------
function botPass(state, pid) {
  const hand = state.hands[pid].slice();
  const danger = (c) => (c.suit === '♠' && c.rank >= 12 ? 100 + c.rank : c.suit === '♥' ? 50 + c.rank : c.rank);
  hand.sort((a, b) => danger(b) - danger(a));
  return hand.slice(0, 3).map((c) => c.id);
}
function botPlay(state, pid, ctx) {
  const options = legal(state, pid);
  if (options.length === 1) return options[0];
  const byRank = options.slice().sort((a, b) => a.rank - b.rank);
  if (state.trick.length === 0) {
    const safe = byRank.filter((c) => !isPoints(c));
    return (safe.length ? safe : byRank)[0];
  }
  const lead = state.trick[0].card.suit;
  const winning = state.trick.filter((t) => t.card.suit === lead).reduce((b, t) => (t.card.rank > b.card.rank ? t : b)).card;
  const trickPts = state.trick.reduce((s, t) => s + pointsOf(t.card), 0);
  if (options[0].suit === lead) {
    const under = byRank.filter((c) => c.rank < winning.rank);
    if (under.length) return under[under.length - 1];        // duck as high as possible
    if (state.trick.length === 3 && trickPts === 0) return byRank[byRank.length - 1]; // last to play, no points: take it with the highest
    // avoid the Q♠ when forced to win
    const notQ = byRank.filter((c) => !(c.suit === '♠' && c.rank === 12));
    return (notQ.length ? notQ : byRank)[0];
  }
  // off-suit: dump the queen, then high hearts, then the highest card
  const q = options.find((c) => c.suit === '♠' && c.rank === 12);
  if (q) return q;
  const hearts = byRank.filter((c) => c.suit === '♥');
  if (hearts.length) return hearts[hearts.length - 1];
  return byRank[byRank.length - 1];
}
function botMove(state, pid, ctx) {
  if (state.over) return null;
  if (state.phase === 'pass') return state.passed[pid] ? null : { t: 'pass', ids: botPass(state, pid) };
  if (state.phase === 'play' && cur(state, ctx).id === pid) return { t: 'play', id: botPlay(state, pid, ctx).id };
  return null;
}

export default {
  id: 'hearts',
  name: 'Hearts',
  emoji: '♥️',
  category: 'card',
  players: [4, 4],
  bots: true,
  minutes: 15,
  blurb: 'Dodge the hearts and the black queen, or scoop them all and shoot the moon.',
  howTo: [
    'Four players, thirteen cards each. Before most hands you pass three cards: left, right, across, then no pass, repeating.',
    'Whoever holds the 2♣ leads. Follow suit if you can; the highest card of the led suit takes the trick and leads next.',
    'Each heart taken costs 1 point and the Q♠ costs 13. Hearts cannot be led until one has been played, and no points may be dumped on the first trick unless you have nothing else.',
    'Take all 26 points in a hand and everyone else gets 26 instead. The game ends when someone reaches 50; lowest score wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const state = { hand: 0, phase: 'pass', passDir: 'left', hands: {}, passSel: {}, passed: {}, trick: [], taken: {}, turn: 0, leader: 0, heartsBroken: false, trickNo: 0, scores, handPts: {}, lastTrick: null, deadline: ctx.now, log: '' };
    deal(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) { apply(state, pid, action, ctx); },
  tick(state, ctx) {
    if (state.over) return;
    const timeUp = ctx.now >= state.deadline;
    if (state.phase === 'pass') {
      const waiting = ctx.players.filter((p) => !state.passed[p.id]);
      const allAfk = waiting.every((p) => !p.bot && p.connected === false);
      if (!timeUp && !allAfk) return;
      for (const p of waiting) apply(state, p.id, { t: 'pass', ids: botPass(state, p.id) }, ctx);
      return;
    }
    if (state.phase === 'play') {
      const me = cur(state, ctx);
      const afk = !me.bot && me.connected === false;
      if (!timeUp && !afk) return;
      apply(state, me.id, botMove(state, me.id, ctx), ctx);
      return;
    }
    if (!timeUp) return;
    if (state.phase === 'trickEnd') finishTrick(state, ctx);
    else if (state.phase === 'scored') deal(state, ctx);
  },
  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const items = [
      V.row([V.badge(`Hand ${state.hand + 1}`), V.badge(state.passDir === 'none' ? 'No pass' : `Pass ${state.passDir}`, 'gray'), V.badge(state.heartsBroken ? 'Hearts broken' : 'Hearts not yet broken', state.heartsBroken ? 'red' : 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
    ];
    if (state.phase === 'pass') {
      items.push(V.text('Everyone picks three cards to pass', { size: 'lg', center: true }));
      items.push(V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: state.passed[p.id] ? 'ready' : 'choosing…', dim: p.connected === false }))));
    } else if (state.phase === 'scored') {
      items.push(V.text(state.log, { size: 'lg', center: true }));
    } else {
      const slots = ctx.players.map((p) => {
        const t = state.trick.find((x) => x.pid === p.id);
        const turn = state.phase === 'play' && cur(state, ctx).id === p.id;
        return V.col([
          V.players([{ name: p.name, color: p.color, status: turn ? 'playing' : '', dim: p.connected === false }]),
          t ? V.cards([{ ...t.card }]) : V.text(turn ? '…' : '—', { muted: true, size: 'lg' }),
        ], { center: true });
      });
      items.push(V.row(slots, { center: true, wrap: true, gap: 20 }));
      items.push(V.text(state.phase === 'trickEnd' ? `${ctx.name(trickWinner(state.trick))} takes the trick` : `${cur(state, ctx).name} to play · trick ${state.trickNo + 1} of 13`, { center: true, muted: true }));
    }
    items.push(V.scores(ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.phase === 'scored' ? `+${state.handPts[p.id]}` : `${state.taken[p.id].reduce((s, c) => s + pointsOf(c), 0)} this hand` }))));
    return V.col(items, { center: true });
  },
  phone(state, pid, ctx) {
    const hand = sortHand(state.hands[pid] || []);
    const items = [];
    const header = (txt) => V.row([V.text(txt, { size: 'lg', bold: true }), V.timer(state.deadline)], { center: true, wrap: true });
    if (state.phase === 'pass') {
      const sel = state.passSel[pid] || [];
      if (state.passed[pid]) { items.push(header('Passed. Waiting for the others…')); items.push(V.cards(hand.map((c) => ({ ...c, selected: sel.includes(c.id), disabled: true })), { overlap: true })); }
      else {
        items.push(header(`Pick 3 cards to pass ${state.passDir}${sel.length ? ` (${sel.length}/3)` : ''}`));
        if (sel.length === 3) items.push(V.button(`Pass ${sel.length} cards ${state.passDir}`, { t: 'pass' }, { variant: 'primary', wide: true }));
        items.push(V.cards(hand.map((c) => ({ ...c, selected: sel.includes(c.id), action: { t: 'sel', id: c.id } })), { overlap: true }));
      }
    } else if (state.phase === 'scored') {
      items.push(header(`${state.log} You took ${state.handPts[pid]}.`));
    } else {
      const myTurn = state.phase === 'play' && cur(state, ctx).id === pid;
      const legalIds = myTurn ? new Set(legal(state, pid).map((c) => c.id)) : new Set();
      items.push(header(state.phase === 'trickEnd' ? `${ctx.name(trickWinner(state.trick))} takes the trick` : myTurn ? (state.trick.length ? 'Your turn: follow suit if you can' : 'Your turn: lead a card') : `Waiting for ${cur(state, ctx).name}…`));
      if (state.trick.length) items.push(V.row([V.text('Trick', { muted: true, size: 'sm' }), V.cards(state.trick.map((t) => ({ ...t.card, tag: ctx.name(t.pid) })), { small: true })], { center: true }));
      items.push(V.cards(hand.map((c) => ({ ...c, action: myTurn ? { t: 'play', id: c.id } : undefined, disabled: !legalIds.has(c.id) })), { overlap: hand.length > 8 }));
    }
    items.push(V.row([V.badge(`${state.scores[pid]} pts`, 'gray'), V.badge(state.heartsBroken ? 'Hearts broken' : 'Hearts safe', state.heartsBroken ? 'red' : 'gray'), V.badge(`Hand ${state.hand + 1}`, 'gray')], { center: true, wrap: true }));
    return V.col(items, { center: true });
  },
};
