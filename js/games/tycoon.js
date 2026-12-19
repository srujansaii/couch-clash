import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

// Block Baron: a property-trading race around a 28-square loop.
const TURN_MS = 120000;     // hard deadline: anyone is auto-moved after this
const DC_MS = 45000;        // disconnected humans are auto-moved after this
const MAX_ROUNDS = 60;
const START_CASH = 1500;
const START_BONUS = 200;
const JAIL_FEE = 50;
const MAX_HOUSES = 5;       // 5 = hotel

const GROUPS = [
  { name: 'Mud Row', color: 'gray', house: 50 },
  { name: 'Market Side', color: 'orange', house: 50 },
  { name: 'Orchard Hill', color: 'yellow', house: 100 },
  { name: 'Old Town', color: 'green', house: 100 },
  { name: 'Marina', color: 'teal', house: 150 },
  { name: 'Culture Mile', color: 'blue', house: 150 },
  { name: 'Skyline', color: 'purple', house: 200 },
];
const P = (name, g, price) => ({ k: 'prop', name, g, price });
const SQUARES = [
  { k: 'start', name: 'Start' },
  P('Puddle Lane', 0, 60), P('Gravel Way', 0, 60), { k: 'chance', name: 'Chance' }, P('Tin Street', 0, 80),
  { k: 'tax', name: 'Road Tax', amount: 100 }, P('Market Alley', 1, 100),
  { k: 'jail', name: 'Time Out' },
  P('Baker Row', 1, 100), P('Canal Walk', 1, 120), P('Orchard Road', 2, 140), { k: 'chance', name: 'Chance' },
  P('Mill Lane', 2, 140), P('Harbour View', 2, 160),
  { k: 'rest', name: 'Rest Stop' },
  P('Clocktower Sq', 3, 180), P('Library Row', 3, 180), P('Theatre Lane', 3, 200), P('Marina Drive', 4, 220),
  P('Garden Terrace', 4, 220), P('Hilltop Ave', 4, 240),
  { k: 'gojail', name: 'Send Off' },
  P('Museum Mile', 5, 260), P('Opera Court', 5, 260), P('Grand Parade', 5, 280), { k: 'tax', name: 'Luxury Levy', amount: 150 },
  P('Skyline Tower', 6, 350), P('Crown Heights', 6, 400),
];
const N = SQUARES.length; // 28
const JAIL_SQ = 7, REST_SQ = 14;
const RENT_MULT = [1, 4, 10, 22, 35, 50];

const CARDS = [
  { text: 'A scratch card pays out. Collect 100.', type: 'collect', v: 100 },
  { text: 'Parking fine. Pay 40.', type: 'pay', v: 40 },
  { text: 'Night bus to Start. Collect 200.', type: 'moveTo', v: 0 },
  { text: 'Pavement repairs: pay 25 per house and 100 per hotel.', type: 'repairs' },
  { text: 'Caught skipping the queue. Go to Time Out.', type: 'jail' },
  { text: 'You forgot your umbrella. Go back 3 squares.', type: 'back', v: 3 },
  { text: 'Street bake sale. Collect 20 from every player.', type: 'collectEach', v: 20 },
  { text: 'Hop on a tram to the Rest Stop.', type: 'moveTo', v: REST_SQ },
  { text: 'Happy birthday! Collect 50.', type: 'collect', v: 50 },
  { text: 'Dentist appointment. Pay 75.', type: 'pay', v: 75 },
  { text: 'Tax refund arrives. Collect 150.', type: 'collect', v: 150 },
  { text: 'Lost your keys. Pay 50 for a locksmith.', type: 'pay', v: 50 },
  { text: 'Express lift to Skyline Tower.', type: 'moveTo', v: 26 },
  { text: 'Coffee round! Pay 10 to every player.', type: 'payEach', v: 10 },
  { text: 'Streetlights fixed early. Collect 30.', type: 'collect', v: 30 },
  { text: 'Pothole levy. Pay 60.', type: 'pay', v: 60 },
];

const propsOf = (state, pid) => SQUARES.map((s, i) => i).filter((i) => SQUARES[i].k === 'prop' && state.owner[i] === pid);
const ownsGroup = (state, pid, g) => SQUARES.every((s, i) => s.k !== 'prop' || s.g !== g || state.owner[i] === pid);
function rentFor(state, i) {
  const sq = SQUARES[i];
  const base = Math.round(sq.price / 10);
  const h = state.houses[i];
  if (h === 0) return ownsGroup(state, state.owner[i], sq.g) ? base * 2 : base;
  return base * RENT_MULT[h];
}
function canBuild(state, pid, i) {
  const sq = SQUARES[i];
  if (!sq || sq.k !== 'prop' || state.owner[i] !== pid) return false;
  if (!ownsGroup(state, pid, sq.g)) return false;
  if (state.houses[i] >= MAX_HOUSES) return false;
  const minInGroup = Math.min(...SQUARES.map((s, j) => (s.k === 'prop' && s.g === sq.g ? state.houses[j] : 99)));
  if (state.houses[i] > minInGroup) return false; // build evenly
  return state.cash[pid] >= GROUPS[sq.g].house;
}
const netWorth = (state, pid) => state.cash[pid] + propsOf(state, pid).reduce((a, i) => a + SQUARES[i].price, 0);
const alive = (state, ctx) => ctx.players.filter((p) => !state.bankrupt[p.id]).map((p) => p.id);
const cur = (state, ctx) => ctx.players[state.turn].id;
const isPre = (state) => state.phase === 'roll' || state.phase === 'jail';

function log(state, text) { state.log.push(text); if (state.log.length > 6) state.log.shift(); }
function setDeadlines(state, ctx) { state.deadline = ctx.now + TURN_MS; state.dcDeadline = ctx.now + DC_MS; }

function startTurn(state, ctx) {
  const pid = cur(state, ctx);
  setDeadlines(state, ctx);
  state.doubles = 0;
  state.dice = [0, 0];
  if (state.inJail[pid]) {
    if (state.jailWait[pid] >= 2) {
      state.inJail[pid] = false; state.jailWait[pid] = 0;
      log(state, `${ctx.name(pid)} is released from Time Out.`);
      state.phase = 'roll';
    } else state.phase = 'jail';
  } else state.phase = 'roll';
}
function nextTurn(state, ctx) {
  if (state.over) return;
  const n = ctx.players.length;
  state.turns++;
  let next = state.turn;
  for (let k = 1; k <= n; k++) {
    const j = (state.turn + k) % n;
    if (!state.bankrupt[ctx.players[j].id]) { next = j; break; }
  }
  if (next <= state.turn) state.round++;
  if (state.round > MAX_ROUNDS) return finishByWealth(state, ctx, `${MAX_ROUNDS} rounds played.`);
  state.turn = next;
  startTurn(state, ctx);
}
function finishByWealth(state, ctx, why) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = state.bankrupt[p.id] ? 0 : netWorth(state, p.id);
  const top = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === top).map((p) => p.id);
  state.over = { winners, scores, summary: `${why} ${fmtList(winners.map((w) => ctx.name(w)))} ${winners.length > 1 ? 'are' : 'is'} richest with ${top}.` };
}
function toJail(state, ctx, pid) {
  state.pos[pid] = JAIL_SQ; state.inJail[pid] = true; state.jailWait[pid] = 0;
  log(state, `${ctx.name(pid)} is sent to Time Out.`);
}
// Returns false if `from` went bankrupt.
function pay(state, ctx, from, amount, to) {
  if (amount <= 0) return true;
  if (state.cash[from] >= amount) {
    state.cash[from] -= amount;
    if (to) state.cash[to] += amount;
    return true;
  }
  // bankrupt: hand over what is left, properties return to the bank
  if (to) state.cash[to] += state.cash[from];
  state.cash[from] = 0;
  for (const i of propsOf(state, from)) { state.owner[i] = null; state.houses[i] = 0; }
  state.bankrupt[from] = true;
  state.inJail[from] = false;
  log(state, `${ctx.name(from)} is bankrupt and out of the game!`);
  const left = alive(state, ctx);
  if (left.length === 1) {
    const scores = {}; for (const p of ctx.players) scores[p.id] = state.bankrupt[p.id] ? 0 : netWorth(state, p.id);
    state.over = { winners: left, scores, summary: `${ctx.name(left[0])} is the last baron standing.` };
  }
  return false;
}
function moveTo(state, ctx, pid, dest) {
  if (dest < state.pos[pid]) { state.cash[pid] += START_BONUS; log(state, `${ctx.name(pid)} passes Start and collects ${START_BONUS}.`); }
  state.pos[pid] = dest;
  land(state, ctx, pid);
}
function land(state, ctx, pid) {
  const i = state.pos[pid];
  const sq = SQUARES[i];
  switch (sq.k) {
    case 'prop': {
      const owner = state.owner[i];
      if (owner == null) {
        if (state.cash[pid] >= sq.price) { state.phase = 'buy'; state.pendingBuy = i; setDeadlines(state, ctx); }
        else log(state, `${ctx.name(pid)} cannot afford ${sq.name}.`);
      } else if (owner !== pid) {
        const rent = rentFor(state, i);
        log(state, `${ctx.name(pid)} pays ${rent} rent to ${ctx.name(owner)} at ${sq.name}.`);
        pay(state, ctx, pid, rent, owner);
      }
      break;
    }
    case 'tax':
      log(state, `${ctx.name(pid)} pays ${sq.amount} ${sq.name}.`);
      pay(state, ctx, pid, sq.amount, null);
      break;
    case 'gojail':
      toJail(state, ctx, pid);
      break;
    case 'chance':
      drawCard(state, ctx, pid);
      break;
    case 'start':
      state.cash[pid] += START_BONUS; log(state, `${ctx.name(pid)} lands on Start and collects ${START_BONUS}.`);
      break;
    default: break;
  }
}
function drawCard(state, ctx, pid) {
  const card = CARDS[state.deck[state.deckPos]];
  state.deckPos = (state.deckPos + 1) % state.deck.length;
  state.lastCard = card.text;
  log(state, `${ctx.name(pid)} draws: ${card.text}`);
  switch (card.type) {
    case 'collect': state.cash[pid] += card.v; break;
    case 'pay': pay(state, ctx, pid, card.v, null); break;
    case 'jail': toJail(state, ctx, pid); break;
    case 'moveTo': moveTo(state, ctx, pid, card.v); break;
    case 'back': { state.pos[pid] = (state.pos[pid] - card.v + N) % N; land(state, ctx, pid); break; }
    case 'repairs': {
      const cost = propsOf(state, pid).reduce((a, i) => a + (state.houses[i] >= MAX_HOUSES ? 100 : state.houses[i] * 25), 0);
      pay(state, ctx, pid, cost, null); break;
    }
    case 'collectEach':
      for (const o of alive(state, ctx)) if (o !== pid) pay(state, ctx, o, card.v, pid);
      break;
    case 'payEach':
      for (const o of alive(state, ctx)) { if (o === pid) continue; if (!pay(state, ctx, pid, card.v, o)) break; }
      break;
    default: break;
  }
}
function endMove(state, ctx) {
  if (state.over) return;
  const pid = cur(state, ctx);
  if (state.bankrupt[pid] || state.inJail[pid] || state.dice[0] !== state.dice[1]) return nextTurn(state, ctx);
  state.phase = 'roll'; // doubles: roll again
  setDeadlines(state, ctx);
}
function doRoll(state, ctx, pid) {
  const d = [1 + ctx.rng.int(6), 1 + ctx.rng.int(6)];
  state.dice = d;
  if (d[0] === d[1]) state.doubles++;
  if (state.doubles >= 3) {
    log(state, `${ctx.name(pid)} rolls three doubles in a row!`);
    toJail(state, ctx, pid);
    return nextTurn(state, ctx);
  }
  moveTo(state, ctx, pid, (state.pos[pid] + d[0] + d[1]) % N);
  if (state.phase !== 'buy') endMove(state, ctx);
}

function botAction(state, pid, ctx) {
  if (state.over || cur(state, ctx) !== pid || state.bankrupt[pid]) return null;
  const cash = state.cash[pid];
  if (state.phase === 'buy') return cash - SQUARES[state.pendingBuy].price >= 100 ? { t: 'buy' } : { t: 'pass' };
  if (isPre(state)) {
    const b = propsOf(state, pid).find((i) => canBuild(state, pid, i) && cash - GROUPS[SQUARES[i].g].house >= 100);
    if (b != null) return { t: 'build', sq: b };
    if (state.phase === 'jail') return cash >= JAIL_FEE + 100 ? { t: 'jailpay' } : { t: 'jailwait' };
    return { t: 'roll' };
  }
  return null;
}

const game = {
  id: 'tycoon',
  name: 'Block Baron',
  emoji: '🏙️',
  category: 'board',
  players: [2, 8],
  bots: true,
  minutes: 30,
  blurb: 'Roll, buy up the block, build houses and bankrupt your friends.',
  howTo: [
    'Roll two dice and move around the 28-square loop. Collect 200 each time you pass Start.',
    'Land on an unowned property and you may buy it. Land on someone else\'s and you pay rent.',
    'Own every property of a colour group and you can build houses (and a hotel) from your phone before you roll. Rent climbs fast.',
    'Doubles let you roll again; three doubles in a row sends you to Time Out. In Time Out, pay 50 or sit out two turns.',
    'Chance squares draw a card. If you cannot pay a bill you are bankrupt and out.',
    'Last player standing wins, or after 60 rounds the richest player (cash plus property prices) wins.',
  ],

  setup(ctx) {
    const s = { cash: {}, pos: {}, inJail: {}, jailWait: {}, bankrupt: {}, owner: Array(N).fill(null), houses: Array(N).fill(0), turn: 0, phase: 'roll', dice: [0, 0], doubles: 0, round: 1, turns: 0, deck: ctx.rng.shuffle(CARDS.map((_, i) => i)), deckPos: 0, log: [], lastCard: null, pendingBuy: null, deadline: 0, dcDeadline: 0 };
    for (const p of ctx.players) { s.cash[p.id] = START_CASH; s.pos[p.id] = 0; s.inJail[p.id] = false; s.jailWait[p.id] = 0; s.bankrupt[p.id] = false; }
    startTurn(s, ctx);
    return s;
  },
  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (cur(state, ctx) !== pid || state.bankrupt[pid]) return;
    switch (action.t) {
      case 'roll':
        if (state.phase !== 'roll') return;
        doRoll(state, ctx, pid);
        return;
      case 'build': {
        if (!isPre(state)) return;
        const i = Number(action.sq);
        if (!Number.isInteger(i) || !canBuild(state, pid, i)) return;
        state.cash[pid] -= GROUPS[SQUARES[i].g].house;
        state.houses[i]++;
        log(state, `${ctx.name(pid)} builds ${state.houses[i] >= MAX_HOUSES ? 'a hotel' : 'a house'} on ${SQUARES[i].name}.`);
        return;
      }
      case 'jailpay':
        if (state.phase !== 'jail' || state.cash[pid] < JAIL_FEE) return;
        state.cash[pid] -= JAIL_FEE; state.inJail[pid] = false; state.jailWait[pid] = 0;
        log(state, `${ctx.name(pid)} pays ${JAIL_FEE} to leave Time Out.`);
        state.phase = 'roll';
        return;
      case 'jailwait':
        if (state.phase !== 'jail') return;
        state.jailWait[pid]++;
        log(state, `${ctx.name(pid)} waits in Time Out.`);
        nextTurn(state, ctx);
        return;
      case 'buy': {
        if (state.phase !== 'buy') return;
        const i = state.pendingBuy;
        if (state.owner[i] == null && state.cash[pid] >= SQUARES[i].price) {
          state.cash[pid] -= SQUARES[i].price; state.owner[i] = pid;
          log(state, `${ctx.name(pid)} buys ${SQUARES[i].name} for ${SQUARES[i].price}.`);
        }
        state.pendingBuy = null;
        endMove(state, ctx);
        return;
      }
      case 'pass':
        if (state.phase !== 'buy') return;
        log(state, `${ctx.name(pid)} passes on ${SQUARES[state.pendingBuy].name}.`);
        state.pendingBuy = null;
        endMove(state, ctx);
        return;
      default: return;
    }
  },
  tick(state, ctx) {
    if (state.over) return;
    const pid = cur(state, ctx);
    const p = ctx.player(pid);
    const dc = p && p.connected === false && !p.bot;
    if (ctx.now >= state.deadline || (dc && ctx.now >= state.dcDeadline)) {
      const before = state.turns;
      for (let k = 0; k < 10 && !state.over && state.turns === before; k++) {
        const a = botAction(state, pid, ctx);
        if (!a) break;
        game.act(state, pid, a, ctx);
      }
      if (!state.over) setDeadlines(state, ctx);
    }
  },
  bot(state, pid, ctx) { return botAction(state, pid, ctx); },

  board(state, ctx) {
    const cells = Array.from({ length: 64 }, () => ({ label: '', dim: true }));
    const at = (r, c) => r * 8 + c;
    const initials = (i) => ctx.players.filter((p) => !state.bankrupt[p.id] && state.pos[p.id] === i).map((p) => p.name[0].toUpperCase()).join('');
    for (let i = 0; i < N; i++) {
      let r, c;
      if (i <= 7) { r = 7; c = 7 - i; } else if (i <= 14) { r = 7 - (i - 7); c = 0; } else if (i <= 21) { r = 0; c = i - 14; } else { r = i - 21; c = 7; }
      const sq = SQUARES[i];
      const cell = { label: sq.name, emoji: initials(i) || undefined };
      if (sq.k === 'prop') {
        const h = state.houses[i];
        cell.label = `${sq.name} ${sq.price}${h >= MAX_HOUSES ? ' 🏨' : h ? ' ' + '🏠'.repeat(h) : ''}`;
        if (state.owner[i] != null) cell.bg = ctx.color(state.owner[i]); else cell.color = GROUPS[sq.g].color;
      } else cell.color = 'gray';
      cells[at(r, c)] = cell;
    }
    const turnPid = cur(state, ctx);
    cells[at(2, 2)] = { label: `Round ${Math.min(state.round, MAX_ROUNDS)}/${MAX_ROUNDS}` };
    cells[at(2, 3)] = { label: state.dice[0] ? `🎲 ${state.dice[0]} + ${state.dice[1]}` : '🎲' };
    cells[at(2, 4)] = { label: `${ctx.name(turnPid)}'s turn`, bg: ctx.color(turnPid) };
    cells[at(2, 5)] = { label: state.phase === 'buy' ? 'Buy or pass?' : state.phase === 'jail' ? 'In Time Out' : 'Rolling' };
    ctx.players.forEach((p, k) => {
      const r = 3 + Math.floor(k / 4), c = 2 + (k % 4);
      cells[at(r, c)] = { label: state.bankrupt[p.id] ? `${p.name} ✗ out` : `${p.name} ${state.cash[p.id]}`, bg: state.bankrupt[p.id] ? undefined : p.color, dim: state.bankrupt[p.id] };
    });
    return V.col([
      V.grid(8, cells, { size: 'sm', gap: 3 }),
      V.row([V.timer(state.deadline), V.text(state.log.length ? state.log[state.log.length - 1] : 'The race begins!', { muted: true })], { center: true, wrap: true }),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = ctx.player(pid);
    const turnPid = cur(state, ctx);
    const myTurn = turnPid === pid;
    const items = [];
    if (state.bankrupt[pid]) {
      items.push(V.title('You are bankrupt', 'Watch the rest unfold on the TV'));
    } else if (!myTurn) {
      items.push(V.text(`Waiting for ${ctx.name(turnPid)}…`, { size: 'lg', center: true }));
    } else if (state.phase === 'buy') {
      const sq = SQUARES[state.pendingBuy];
      items.push(V.text(`Your turn: buy ${sq.name} for ${sq.price}?`, { size: 'lg', center: true }));
      items.push(V.text(`${GROUPS[sq.g].name} group · base rent ${Math.round(sq.price / 10)}`, { muted: true, center: true, size: 'sm' }));
      items.push(V.row([V.button(`Buy for ${sq.price}`, { t: 'buy' }, { variant: 'primary' }), V.button('Pass', { t: 'pass' }, { variant: 'soft' })], { center: true }));
    } else if (state.phase === 'jail') {
      items.push(V.text('Your turn: you are in Time Out', { size: 'lg', center: true }));
      items.push(V.text(`Pay ${JAIL_FEE} to roll now, or wait (${2 - state.jailWait[pid]} turn${2 - state.jailWait[pid] === 1 ? '' : 's'} left).`, { muted: true, center: true, size: 'sm' }));
      items.push(V.row([V.button(`Pay ${JAIL_FEE}`, { t: 'jailpay' }, { variant: 'primary', disabled: state.cash[pid] < JAIL_FEE }), V.button('Wait it out', { t: 'jailwait' }, { variant: 'soft' })], { center: true }));
    } else {
      items.push(V.text(state.doubles ? 'Doubles! Roll again' : 'Your turn: roll the dice', { size: 'lg', center: true }));
      items.push(V.button('🎲 Roll', { t: 'roll' }, { variant: 'primary', wide: true }));
    }
    items.push(V.row([V.badge(`💵 ${state.cash[pid]}`, me.color), V.badge(`📍 ${SQUARES[state.pos[pid]].name}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }));
    if (state.lastCard && myTurn) items.push(V.text(`Card: ${state.lastCard}`, { muted: true, center: true, size: 'sm' }));
    // my properties grouped
    const mine = propsOf(state, pid);
    if (mine.length) {
      items.push(V.hr());
      items.push(V.text('Your properties', { bold: true }));
      GROUPS.forEach((g, gi) => {
        const ps = mine.filter((i) => SQUARES[i].g === gi);
        if (!ps.length) return;
        const full = ownsGroup(state, pid, gi);
        items.push(V.row([V.badge(g.name + (full ? ' ✓ full set' : ''), g.color), ...ps.map((i) => V.text(`${SQUARES[i].name}${state.houses[i] >= MAX_HOUSES ? ' 🏨' : state.houses[i] ? ' ' + '🏠'.repeat(state.houses[i]) : ''} · rent ${rentFor(state, i)}`, { size: 'sm' }))], { wrap: true, gap: 6 }));
        if (myTurn && isPre(state) && full) {
          items.push(V.row(ps.filter((i) => canBuild(state, pid, i)).map((i) => V.button(`Build on ${SQUARES[i].name} (${g.house})`, { t: 'build', sq: i }, { small: true, variant: 'soft' })), { wrap: true, gap: 6 }));
        }
      });
    } else if (!state.bankrupt[pid]) items.push(V.text('You own nothing yet. Land on a property to buy it.', { muted: true, size: 'sm', center: true }));
    return V.col(items, { gap: 8 });
  },
};

export default game;
