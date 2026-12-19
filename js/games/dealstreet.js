import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

const TURN_MS = 40000;
const JSN_MS = 20000;
const MAX_TURNS = 200;
const PLAYS = 3;
const HAND_LIMIT = 7;
const SETS_TO_WIN = 3;

// Eight colour groups: id, street name, colour, set size, card value, rent by number owned.
export const GROUPS = [
  { id: 'cobble', name: 'Cobble Lane', color: '#a0522d', size: 2, value: 1, rent: [1, 2] },
  { id: 'harbour', name: 'Harbour Row', color: '#1e3a8a', size: 2, value: 4, rent: [3, 8] },
  { id: 'canal', name: 'Canal Walk', color: 'teal', size: 3, value: 1, rent: [1, 2, 3] },
  { id: 'orchard', name: 'Orchard Street', color: 'pink', size: 3, value: 2, rent: [1, 2, 4] },
  { id: 'market', name: 'Market Square', color: 'orange', size: 3, value: 2, rent: [1, 3, 5] },
  { id: 'foundry', name: 'Foundry Road', color: 'red', size: 3, value: 3, rent: [2, 3, 6] },
  { id: 'parkside', name: 'Parkside', color: 'green', size: 4, value: 4, rent: [2, 4, 7, 8] },
  { id: 'hilltop', name: 'Hilltop Crescent', color: 'purple', size: 4, value: 4, rent: [3, 5, 8, 10] },
];
const G = Object.fromEntries(GROUPS.map((g) => [g.id, g]));

const ACTIONS = {
  rent: { name: 'Rent', emoji: '🧾', v: 1, help: 'Everyone pays you rent for one of your colour groups.' },
  passgo: { name: 'Pass Go', emoji: '🎲', v: 1, help: 'Draw two cards.' },
  birthday: { name: 'Birthday', emoji: '🎂', v: 2, help: 'Everyone pays you 2.' },
  debt: { name: 'Debt Collector', emoji: '📬', v: 3, help: 'One player pays you 5.' },
  sly: { name: 'Sly Deal', emoji: '🕵️', v: 3, help: 'Steal one property that is not in a complete set.' },
  breaker: { name: 'Deal Breaker', emoji: '💥', v: 5, help: 'Steal a complete set.' },
  jsn: { name: 'Just Say No', emoji: '🚫', v: 4, help: 'Cancel an action played against you.' },
};
const MONEY = { 1: 9, 2: 8, 3: 4, 4: 4, 5: 2 };
const ACTION_COUNTS = { rent: 12, passgo: 10, birthday: 3, debt: 3, sly: 4, breaker: 2, jsn: 3 };

function buildDeck(ctx) {
  let n = 0;
  const deck = [];
  for (const [v, c] of Object.entries(MONEY)) for (let i = 0; i < c; i++) deck.push({ id: `m${n++}`, k: 'money', v: Number(v) });
  for (const g of GROUPS) for (let i = 0; i < g.size; i++) deck.push({ id: `p${n++}`, k: 'prop', g: g.id, v: g.value });
  for (let i = 0; i < 2; i++) deck.push({ id: `w${n++}`, k: 'wild', g: null, v: 2 });
  for (const [k, c] of Object.entries(ACTION_COUNTS)) for (let i = 0; i < c; i++) deck.push({ id: `a${n++}`, k, v: ACTIONS[k].v });
  return ctx.rng.shuffle(deck); // 90 cards
}

const isProp = (c) => c.k === 'prop' || c.k === 'wild';
const isAction = (c) => !!ACTIONS[c.k];
const cur = (state, ctx) => ctx.players[state.turn];
const connected = (p) => !!p && (p.connected !== false || p.bot);
const bankTotal = (state, pid) => state.bank[pid].reduce((a, c) => a + c.v, 0);
const setCount = (state, pid, g) => (state.table[pid][g] || []).length;
const isComplete = (state, pid, g) => setCount(state, pid, g) >= G[g].size;
const completeSets = (state, pid) => GROUPS.filter((g) => isComplete(state, pid, g.id)).length;
const ownedGroups = (state, pid) => GROUPS.filter((g) => setCount(state, pid, g.id) > 0);
const rentFor = (state, pid, g) => G[g].rent[Math.min(setCount(state, pid, g), G[g].size) - 1];
const cardName = (c) => c.k === 'money' ? `$${c.v}` : c.k === 'prop' ? G[c.g].name : c.k === 'wild' ? 'Wild property' : ACTIONS[c.k].name;

function drawCards(state, pid, n, ctx) {
  for (let i = 0; i < n; i++) {
    if (!state.deck.length) {
      if (!state.discard.length) return;
      state.deck = ctx.rng.shuffle(state.discard);
      state.discard = [];
    }
    state.hands[pid].push(state.deck.shift());
  }
}

function addToTable(state, pid, card) {
  if (!state.table[pid][card.g]) state.table[pid][card.g] = [];
  state.table[pid][card.g].push(card);
}

// Move `amount` of value from one player to another: bank first (small notes first),
// then the cheapest properties. Returns a short description.
function pay(state, from, to, amount, ctx) {
  let paid = 0;
  const given = [];
  const bank = state.bank[from].slice().sort((a, b) => a.v - b.v);
  // prefer the smallest set of notes that covers the debt
  let pick = [];
  let acc = 0;
  for (const c of bank) { if (acc >= amount) break; pick.push(c); acc += c.v; }
  if (acc >= amount) {
    // drop the smallest notes if still covered without them
    for (let i = 0; i < pick.length;) { const rest = acc - pick[i].v; if (rest >= amount) { acc = rest; pick.splice(i, 1); } else i++; }
  }
  for (const c of pick) {
    state.bank[from] = state.bank[from].filter((x) => x.id !== c.id);
    state.bank[to].push(c);
    paid += c.v; given.push(cardName(c));
  }
  if (paid < amount) {
    const props = [];
    for (const [g, cards] of Object.entries(state.table[from])) for (const c of cards) props.push({ c, g });
    props.sort((a, b) => a.c.v - b.c.v);
    for (const { c, g } of props) {
      if (paid >= amount) break;
      state.table[from][g] = state.table[from][g].filter((x) => x.id !== c.id);
      if (!state.table[from][g].length) delete state.table[from][g];
      addToTable(state, to, c);
      paid += c.v; given.push(G[g].name);
    }
  }
  return paid ? `${ctx.name(from)} paid ${paid}` : `${ctx.name(from)} had nothing to pay`;
}

function finishPending(state, ctx) {
  const p = state.pending;
  state.pending = null;
  state.phase = 'play';
  state.deadline = ctx.now + TURN_MS;
  if (p && p.card) state.discard.push(p.card);
}

function resolve(state, ctx) {
  const p = state.pending;
  const me = p.by;
  if (p.kind === 'debt') state.log = `Debt Collector: ${pay(state, p.target, me, 5, ctx)} to ${ctx.name(me)}`;
  else if (p.kind === 'sly') {
    const cards = state.table[p.target][p.g] || [];
    const i = cards.findIndex((c) => c.id === p.cardId);
    if (i >= 0) {
      const [c] = cards.splice(i, 1);
      if (!cards.length) delete state.table[p.target][p.g];
      addToTable(state, me, c);
      state.log = `${ctx.name(me)} slyly took ${G[p.g].name} from ${ctx.name(p.target)}`;
    }
  } else if (p.kind === 'breaker') {
    const cards = state.table[p.target][p.g] || [];
    delete state.table[p.target][p.g];
    for (const c of cards) addToTable(state, me, c);
    state.log = `${ctx.name(me)} broke the deal and took all of ${G[p.g].name} from ${ctx.name(p.target)}`;
  }
  finishPending(state, ctx);
  checkWin(state, ctx);
}

function openJsn(state, ctx) {
  const p = state.pending;
  const t = ctx.player(p.target);
  const hasJsn = state.hands[p.target].some((c) => c.k === 'jsn');
  if (!hasJsn || (!connected(t))) { resolve(state, ctx); return; }
  state.phase = 'jsn';
  state.deadline = ctx.now + JSN_MS;
  state.log = `${ctx.name(p.by)} played ${ACTIONS[p.card.k].name} on ${t.name}…`;
}

function checkWin(state, ctx) {
  if (state.over) return true;
  for (const p of ctx.players) {
    if (completeSets(state, p.id) >= SETS_TO_WIN) {
      state.over = { winners: [p.id], scores: scoresOf(state, ctx), summary: `${p.name} completed ${SETS_TO_WIN} colour groups.` };
      return true;
    }
  }
  return false;
}
function scoresOf(state, ctx) {
  const s = {};
  for (const p of ctx.players) s[p.id] = completeSets(state, p.id) * 100 + bankTotal(state, p.id);
  return s;
}

function endTurn(state, ctx) {
  const me = cur(state, ctx);
  const hand = state.hands[me.id];
  while (hand.length > HAND_LIMIT) state.discard.push(hand.pop());
  if (state.pending) { if (state.pending.card) hand.push(state.pending.card); state.pending = null; }
  state.turns++;
  if (state.turns >= MAX_TURNS) {
    const scores = scoresOf(state, ctx);
    const best = Math.max(...Object.values(scores));
    const winners = ctx.players.filter((p) => scores[p.id] === best).map((p) => p.id);
    state.over = { winners, scores, summary: `Time is up after ${MAX_TURNS} turns. Most complete sets, then richest bank, wins.` };
    return;
  }
  state.turn = (state.turn + 1) % ctx.players.length;
  startTurn(state, ctx);
}

function startTurn(state, ctx) {
  const me = cur(state, ctx);
  drawCards(state, me.id, 2, ctx);
  state.plays = PLAYS;
  state.phase = 'play';
  state.pending = null;
  state.deadline = ctx.now + TURN_MS;
  state.log = `${me.name} drew 2 cards`;
}

function takeFromHand(state, pid, id) {
  const hand = state.hands[pid];
  const i = hand.findIndex((c) => c.id === id);
  return i < 0 ? null : hand.splice(i, 1)[0];
}

function slyTargets(state, pid, ctx) {
  const out = [];
  for (const p of ctx.players) {
    if (p.id === pid) continue;
    for (const [g, cards] of Object.entries(state.table[p.id])) {
      if (isComplete(state, p.id, g)) continue;
      for (const c of cards) out.push({ pid: p.id, g, id: c.id });
    }
  }
  return out;
}
function breakerTargets(state, pid, ctx) {
  const out = [];
  for (const p of ctx.players) {
    if (p.id === pid) continue;
    for (const g of Object.keys(state.table[p.id])) if (isComplete(state, p.id, g)) out.push({ pid: p.id, g });
  }
  return out;
}

function applyPlay(state, pid, action, ctx) {
  // the current player, phase 'play'
  if (state.plays <= 0 && action.t !== 'end') return;
  const id = String(action.id);
  if (action.t === 'end') { endTurn(state, ctx); return; }
  if (action.t === 'bank') {
    const hand = state.hands[pid];
    const c = hand.find((x) => x.id === id);
    if (!c || isProp(c)) return;
    takeFromHand(state, pid, id);
    state.bank[pid].push(c);
    state.plays--;
    state.log = `${ctx.name(pid)} banked ${c.k === 'money' ? `$${c.v}` : `${ACTIONS[c.k].name} as $${c.v}`}`;
    state.deadline = ctx.now + TURN_MS;
    return;
  }
  if (action.t === 'prop') {
    const c = state.hands[pid].find((x) => x.id === id);
    if (!c || !isProp(c)) return;
    takeFromHand(state, pid, id);
    if (c.k === 'wild') {
      state.pending = { kind: 'wild', card: c, by: pid };
      state.phase = 'choose';
      state.deadline = ctx.now + TURN_MS;
      return;
    }
    addToTable(state, pid, c);
    state.plays--;
    state.log = `${ctx.name(pid)} placed ${G[c.g].name}`;
    state.deadline = ctx.now + TURN_MS;
    checkWin(state, ctx);
    return;
  }
  if (action.t === 'play') {
    const c = state.hands[pid].find((x) => x.id === id);
    if (!c || !isAction(c) || c.k === 'jsn') return;
    if (c.k === 'rent' && !ownedGroups(state, pid).length) return;
    if (c.k === 'sly' && !slyTargets(state, pid, ctx).length) return;
    if (c.k === 'breaker' && !breakerTargets(state, pid, ctx).length) return;
    if (c.k === 'debt' && ctx.players.length < 2) return;
    takeFromHand(state, pid, id);
    state.plays--;
    state.deadline = ctx.now + TURN_MS;
    if (c.k === 'passgo') {
      state.discard.push(c);
      drawCards(state, pid, 2, ctx);
      state.log = `${ctx.name(pid)} passed Go and drew 2`;
      return;
    }
    if (c.k === 'birthday') {
      state.discard.push(c);
      const parts = ctx.players.filter((p) => p.id !== pid).map((p) => pay(state, p.id, pid, 2, ctx));
      state.log = `🎂 It's ${ctx.name(pid)}'s birthday! ${parts.join(', ')}`;
      checkWin(state, ctx);
      return;
    }
    state.pending = { kind: c.k, card: c, by: pid };
    state.phase = 'choose';
  }
}

function applyChoose(state, pid, action, ctx) {
  const p = state.pending;
  if (!p) { state.phase = 'play'; return; }
  if (action.t === 'cancel') {
    state.hands[pid].push(p.card);
    if (p.kind !== 'wild') state.plays++;
    state.pending = null;
    state.phase = 'play';
    state.deadline = ctx.now + TURN_MS;
    return;
  }
  if (p.kind === 'wild') {
    if (action.t !== 'group' || !G[action.g]) return;
    p.card.g = action.g;
    addToTable(state, pid, p.card);
    state.plays--;
    state.pending = null;
    state.phase = 'play';
    state.deadline = ctx.now + TURN_MS;
    state.log = `${ctx.name(pid)} placed a Wild as ${G[action.g].name}`;
    checkWin(state, ctx);
    return;
  }
  if (p.kind === 'rent') {
    if (action.t !== 'group' || !G[action.g] || !setCount(state, pid, action.g)) return;
    const amt = rentFor(state, pid, action.g);
    const parts = ctx.players.filter((q) => q.id !== pid).map((q) => pay(state, q.id, pid, amt, ctx));
    state.log = `🧾 Rent of ${amt} for ${G[action.g].name}: ${parts.join(', ')}`;
    finishPending(state, ctx);
    checkWin(state, ctx);
    return;
  }
  if (p.kind === 'debt') {
    if (action.t !== 'target') return;
    const t = ctx.player(String(action.pid));
    if (!t || t.id === pid) return;
    p.target = t.id;
    openJsn(state, ctx);
    return;
  }
  if (p.kind === 'sly') {
    if (action.t !== 'target') return;
    const hit = slyTargets(state, pid, ctx).find((x) => x.pid === String(action.pid) && x.g === action.g && x.id === String(action.id));
    if (!hit) return;
    Object.assign(p, { target: hit.pid, g: hit.g, cardId: hit.id });
    openJsn(state, ctx);
    return;
  }
  if (p.kind === 'breaker') {
    if (action.t !== 'target') return;
    const hit = breakerTargets(state, pid, ctx).find((x) => x.pid === String(action.pid) && x.g === action.g);
    if (!hit) return;
    Object.assign(p, { target: hit.pid, g: hit.g });
    openJsn(state, ctx);
  }
}

function applyJsn(state, pid, action, ctx) {
  const p = state.pending;
  if (!p || pid !== p.target || action.t !== 'jsn') return;
  if (action.yes === true) {
    const i = state.hands[pid].findIndex((c) => c.k === 'jsn');
    if (i < 0) return;
    const [c] = state.hands[pid].splice(i, 1);
    state.discard.push(c);
    state.log = `🚫 ${ctx.name(pid)} just said no to ${ACTIONS[p.card.k].name}!`;
    finishPending(state, ctx);
    return;
  }
  resolve(state, ctx);
}

function autoMove(state, pid, ctx) {
  const hand = state.hands[pid];
  if (state.phase === 'jsn') {
    const p = state.pending;
    if (!p || p.target !== pid) return null;
    return { t: 'jsn', yes: hand.some((c) => c.k === 'jsn') && (p.kind === 'breaker' || ctx.rng.chance(0.7)) };
  }
  if (state.phase === 'choose') {
    const p = state.pending;
    if (!p) return { t: 'end' };
    if (p.kind === 'wild') {
      const own = ownedGroups(state, pid).filter((g) => !isComplete(state, pid, g.id)).sort((a, b) => (b.size - setCount(state, pid, b.id)) - (a.size - setCount(state, pid, a.id)));
      return { t: 'group', g: own.length ? own[own.length - 1].id : ctx.rng.pick(GROUPS).id };
    }
    if (p.kind === 'rent') {
      const own = ownedGroups(state, pid);
      let best = own[0];
      for (const g of own) if (rentFor(state, pid, g.id) > rentFor(state, pid, best.id)) best = g;
      return { t: 'group', g: best.id };
    }
    if (p.kind === 'debt') {
      const others = ctx.players.filter((q) => q.id !== pid);
      let best = others[0];
      for (const q of others) if (bankTotal(state, q.id) > bankTotal(state, best.id)) best = q;
      return { t: 'target', pid: best.id };
    }
    if (p.kind === 'sly') {
      const ts = slyTargets(state, pid, ctx);
      if (!ts.length) return { t: 'cancel' };
      // prefer a colour we already collect
      const t = ts.find((x) => setCount(state, pid, x.g) > 0) || ctx.rng.pick(ts);
      return { t: 'target', pid: t.pid, g: t.g, id: t.id };
    }
    if (p.kind === 'breaker') {
      const ts = breakerTargets(state, pid, ctx);
      if (!ts.length) return { t: 'cancel' };
      const t = ctx.rng.pick(ts);
      return { t: 'target', pid: t.pid, g: t.g };
    }
    return { t: 'cancel' };
  }
  if (state.phase !== 'play') return null;
  if (state.plays <= 0) return { t: 'end' };
  const prop = hand.find((c) => c.k === 'prop') || hand.find((c) => c.k === 'wild');
  if (prop) return { t: 'prop', id: prop.id };
  const has = (k) => hand.find((c) => c.k === k);
  if (has('breaker') && breakerTargets(state, pid, ctx).length) return { t: 'play', id: has('breaker').id };
  if (has('rent') && ownedGroups(state, pid).length) return { t: 'play', id: has('rent').id };
  if (has('passgo')) return { t: 'play', id: has('passgo').id };
  if (has('sly') && slyTargets(state, pid, ctx).length) return { t: 'play', id: has('sly').id };
  if (has('debt') && ctx.players.length > 1) return { t: 'play', id: has('debt').id };
  if (has('birthday') && ctx.players.length > 1) return { t: 'play', id: has('birthday').id };
  const money = hand.filter((c) => c.k === 'money').sort((a, b) => b.v - a.v)[0];
  if (money) return { t: 'bank', id: money.id };
  const spare = hand.find((c) => isAction(c) && c.k !== 'jsn');
  if (spare && bankTotal(state, pid) < 5) return { t: 'bank', id: spare.id };
  return { t: 'end' };
}

export default {
  id: 'dealstreet',
  name: 'Deal Street',
  emoji: '🏠',
  category: 'card',
  players: [2, 6],
  bots: true,
  minutes: 15,
  blurb: 'Collect three complete colour groups of property before your rivals, by fair means or sly ones.',
  howTo: [
    'Each turn you draw 2 cards and may make up to 3 plays: bank money, place a property, or play an action card. Any action card can be banked as money instead.',
    'Rent makes everyone pay you for one of your groups. Birthday collects 2 from everyone. Debt Collector takes 5 from one player. Pass Go draws 2.',
    'Sly Deal steals one property from an incomplete set; Deal Breaker steals a whole complete set. The victim can cancel either (or a Debt Collector) with Just Say No.',
    'Debts are paid from your bank first, then your cheapest properties. No change is given.',
    'Keep at most 7 cards in hand at the end of your turn. First to complete 3 colour groups wins.',
  ],

  setup(ctx) {
    const deck = buildDeck(ctx);
    const hands = {}, bank = {}, table = {};
    for (const p of ctx.players) { hands[p.id] = []; bank[p.id] = []; table[p.id] = {}; }
    const state = { deck, discard: [], hands, bank, table, turn: 0, plays: PLAYS, phase: 'play', pending: null, turns: 0, deadline: ctx.now + TURN_MS, log: '' };
    for (const p of ctx.players) drawCards(state, p.id, 5, ctx);
    startTurn(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const me = cur(state, ctx);
    if (!me) return;
    if (state.phase === 'jsn') { applyJsn(state, pid, action, ctx); return; }
    if (me.id !== pid) return;
    if (state.phase === 'choose') applyChoose(state, pid, action, ctx);
    else if (state.phase === 'play') applyPlay(state, pid, action, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    const me = cur(state, ctx);
    if (!me) return;
    const actor = state.phase === 'jsn' ? ctx.player(state.pending.target) : me;
    if (actor && connected(actor) && ctx.now < state.deadline) return;
    if (state.phase === 'jsn') { applyJsn(state, state.pending.target, { t: 'jsn', yes: false }, ctx); return; }
    // the clock (or an absent player) plays like a bot would, one step per tick
    const a = autoMove(state, me.id, ctx);
    if (!a) return;
    if (connected(me) && state.phase === 'play' && a.t !== 'end') { endTurn(state, ctx); return; } // a present but idle player just ends their turn
    this.act(state, me.id, a, ctx);
  },

  bot(state, pid, ctx) {
    if (state.phase === 'jsn') return state.pending && state.pending.target === pid ? autoMove(state, pid, ctx) : null;
    const me = cur(state, ctx);
    if (!me || me.id !== pid) return null;
    return autoMove(state, pid, ctx);
  },

  board(state, ctx) {
    const me = cur(state, ctx);
    const rows = ctx.players.map((p) => {
      const sets = GROUPS.filter((g) => setCount(state, p.id, g.id) > 0).map((g) => V.badge(`${g.name} ${Math.min(setCount(state, p.id, g.id), g.size)}/${g.size}${isComplete(state, p.id, g.id) ? ' ✓' : ''}`, g.color));
      return V.col([
        V.row([
          V.players([{ name: p.name, color: p.color, status: p.id === me.id ? 'turn' : (p.connected === false && !p.bot ? 'away' : ''), dim: p.connected === false && !p.bot }]),
          V.badge(`🏦 $${bankTotal(state, p.id)}`, 'gray'),
          V.badge(`✋ ${state.hands[p.id].length}`, 'gray'),
          V.badge(`${completeSets(state, p.id)}/${SETS_TO_WIN} sets`, completeSets(state, p.id) >= 2 ? 'yellow' : 'gray'),
        ], { center: true, wrap: true, gap: 6 }),
        sets.length ? V.row(sets, { center: true, wrap: true, gap: 4 }) : V.text('no property yet', { muted: true, size: 'sm', center: true }),
      ], { center: true, gap: 4 });
    });
    let status = `${me.name}'s turn · ${state.plays} play${state.plays === 1 ? '' : 's'} left`;
    if (state.phase === 'jsn') status = `${ctx.name(state.pending.target)} may Just Say No…`;
    else if (state.phase === 'choose') status = `${me.name} is choosing a target…`;
    return V.col([
      V.row([V.badge(`🂠 ${state.deck.length} in deck`), V.badge(`Turn ${state.turns + 1}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      V.text(status, { size: 'lg', center: true }),
      state.log ? V.text(state.log, { center: true, muted: true }) : null,
      V.spacer(),
      V.col(rows, { gap: 12 }),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = cur(state, ctx);
    const hand = state.hands[pid];
    const myTurn = me.id === pid;
    const p = state.pending;
    const head = V.row([V.badge(`🏦 $${bankTotal(state, pid)}`, 'gray'), V.badge(`${completeSets(state, pid)}/${SETS_TO_WIN} sets`, 'yellow'), myTurn ? V.badge(`${state.plays} play${state.plays === 1 ? '' : 's'} left`, 'blue') : null, V.timer(state.deadline)], { center: true, wrap: true });
    const items = [head];

    // --- Just Say No window ---
    if (state.phase === 'jsn' && p && p.target === pid) {
      items.push(V.text(`${ctx.name(p.by)} played ${ACTIONS[p.card.k].name} on you!`, { size: 'lg', center: true, bold: true }));
      items.push(V.text(p.kind === 'debt' ? 'They want 5 from you.' : p.kind === 'sly' ? `They want your ${G[p.g].name}.` : `They want your whole ${G[p.g].name} set.`, { center: true, muted: true }));
      items.push(V.row([
        V.button('🚫 Just Say No!', { t: 'jsn', yes: true }, { variant: 'primary', color: 'red' }),
        V.button('Fine, take it', { t: 'jsn', yes: false }, { variant: 'soft' }),
      ], { center: true, wrap: true }));
    } else if (state.phase === 'jsn') {
      items.push(V.text(`Waiting for ${ctx.name(p.target)} to respond to ${ACTIONS[p.card.k].name}…`, { size: 'lg', center: true }));
    } else if (!myTurn) {
      items.push(V.text(`Waiting for ${me.name}…`, { size: 'lg', center: true }));
    } else if (state.phase === 'choose' && p) {
      // --- choosing a target / group ---
      if (p.kind === 'wild') {
        items.push(V.text('Your turn: which colour is the Wild?', { size: 'lg', center: true, bold: true }));
        items.push(V.grid(2, GROUPS.map((g) => ({ label: `${g.name} ${setCount(state, pid, g.id)}/${g.size}`, bg: g.color, textColor: '#fff', action: { t: 'group', g: g.id } })), { size: 'sm', gap: 6 }));
      } else if (p.kind === 'rent') {
        items.push(V.text('Your turn: charge rent for which group?', { size: 'lg', center: true, bold: true }));
        items.push(V.col(ownedGroups(state, pid).map((g) => V.button(`${g.name} — everyone pays ${rentFor(state, pid, g.id)}`, { t: 'group', g: g.id }, { color: g.color, wide: true })), { gap: 6 }));
      } else if (p.kind === 'debt') {
        items.push(V.text('Your turn: who pays you 5?', { size: 'lg', center: true, bold: true }));
        items.push(V.col(ctx.players.filter((q) => q.id !== pid).map((q) => V.button(`${q.name} (bank $${bankTotal(state, q.id)})`, { t: 'target', pid: q.id }, { color: q.color, wide: true })), { gap: 6 }));
      } else if (p.kind === 'sly') {
        items.push(V.text('Your turn: which property do you steal?', { size: 'lg', center: true, bold: true }));
        items.push(V.col(slyTargets(state, pid, ctx).map((t) => V.button(`${G[t.g].name} from ${ctx.name(t.pid)}`, { t: 'target', pid: t.pid, g: t.g, id: t.id }, { color: G[t.g].color, wide: true })), { gap: 6 }));
      } else if (p.kind === 'breaker') {
        items.push(V.text('Your turn: which complete set do you take?', { size: 'lg', center: true, bold: true }));
        items.push(V.col(breakerTargets(state, pid, ctx).map((t) => V.button(`${G[t.g].name} set from ${ctx.name(t.pid)}`, { t: 'target', pid: t.pid, g: t.g }, { color: G[t.g].color, wide: true })), { gap: 6 }));
      }
      items.push(V.button('Cancel', { t: 'cancel' }, { variant: 'ghost', small: true }));
    } else {
      // --- normal play ---
      items.push(V.text(state.plays > 0 ? 'Your turn: tap a card to play it' : 'No plays left — end your turn', { size: 'lg', center: true, bold: true }));
      if (state.plays > 0) {
        const cells = hand.map((c) => {
          if (c.k === 'money') return { label: `$${c.v}`, emoji: '💵', bg: 'green', textColor: '#0b0f1a', action: { t: 'bank', id: c.id } };
          if (c.k === 'prop') return { label: G[c.g].name, emoji: '🏠', bg: G[c.g].color, textColor: '#fff', action: { t: 'prop', id: c.id } };
          if (c.k === 'wild') return { label: 'Wild', emoji: '🌈', bg: 'gray', textColor: '#0b0f1a', action: { t: 'prop', id: c.id } };
          const a = ACTIONS[c.k];
          const playable = c.k !== 'jsn' && !(c.k === 'rent' && !ownedGroups(state, pid).length) && !(c.k === 'sly' && !slyTargets(state, pid, ctx).length) && !(c.k === 'breaker' && !breakerTargets(state, pid, ctx).length);
          return { label: a.name, emoji: a.emoji, bg: playable ? 'blue' : 'gray', textColor: '#0b0f1a', action: playable ? { t: 'play', id: c.id } : undefined, dim: !playable };
        });
        items.push(V.grid(3, cells, { size: 'md', gap: 8 }));
        const bankable = hand.filter((c) => isAction(c));
        if (bankable.length) {
          items.push(V.text('…or bank an action card as money:', { muted: true, size: 'sm', center: true }));
          items.push(V.row(bankable.map((c) => V.button(`${ACTIONS[c.k].name} → $${c.v}`, { t: 'bank', id: c.id }, { variant: 'soft', small: true })), { center: true, wrap: true, gap: 6 }));
        }
      }
      items.push(V.button('End turn', { t: 'end' }, { variant: state.plays > 0 ? 'soft' : 'primary', wide: true }));
    }

    // --- my table & hand summary (always visible) ---
    items.push(V.hr());
    const mySets = GROUPS.filter((g) => setCount(state, pid, g.id) > 0).map((g) => V.badge(`${g.name} ${Math.min(setCount(state, pid, g.id), g.size)}/${g.size}${isComplete(state, pid, g.id) ? ' ✓' : ''}`, g.color));
    items.push(V.text('Your property', { muted: true, size: 'sm' }));
    items.push(mySets.length ? V.row(mySets, { wrap: true, gap: 4, center: true }) : V.text('none yet', { muted: true, size: 'sm', center: true }));
    if (!(myTurn && state.phase === 'play' && state.plays > 0)) {
      items.push(V.text(`Your hand (${hand.length})`, { muted: true, size: 'sm' }));
      items.push(V.row(hand.map((c) => V.badge(c.k === 'money' ? `$${c.v}` : c.k === 'prop' ? G[c.g].name : c.k === 'wild' ? 'Wild' : ACTIONS[c.k].name, c.k === 'prop' ? G[c.g].color : c.k === 'money' ? 'green' : 'gray')), { wrap: true, gap: 4, center: true }));
    }
    if (state.log) items.push(V.text(state.log, { muted: true, center: true, size: 'sm' }));
    return V.col(items, { center: true });
  },
};
