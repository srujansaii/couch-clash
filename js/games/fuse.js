import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

const TURN_MS = 30000;
const PLACE_MS = 20000;
const MAX_TURNS = 300;
const HAND_SIZE = 5;

const KINDS = {
  fuse: { name: 'Fuse', emoji: '💣', bg: 'red', help: 'Boom! Drawing this knocks you out unless you hold a Defuse.' },
  defuse: { name: 'Defuse', emoji: '✂️', bg: 'green', help: 'Used automatically when you draw a Fuse. Then you hide the Fuse back in the deck.' },
  skip: { name: 'Skip', emoji: '⏭️', bg: 'blue', help: 'End your turn without drawing a card.' },
  peek: { name: 'Peek', emoji: '👀', bg: 'purple', help: 'Secretly look at the top three cards of the deck.' },
  shuffle: { name: 'Shuffle', emoji: '🔀', bg: 'teal', help: 'Shuffle the deck.' },
  steal: { name: 'Steal', emoji: '🫳', bg: 'orange', help: 'Take a random card from a player of your choice.' },
  reverse: { name: 'Reverse', emoji: '🔁', bg: 'pink', help: 'Reverse the turn order and end your turn without drawing.' },
  double: { name: 'Double Draw', emoji: '2️⃣', bg: 'yellow', help: 'The next player must draw two cards.' },
  nap: { name: 'Cat Nap', emoji: '🐱', bg: 'gray', help: 'Just a sleepy cat. Does nothing, but it is not a Fuse.' },
};
const ACTIONS = new Set(['skip', 'peek', 'shuffle', 'steal', 'reverse', 'double']);
const COUNTS = { skip: 4, peek: 5, shuffle: 4, steal: 4, reverse: 4, double: 3, nap: 16 };

const alive = (state, ctx) => ctx.players.filter((p) => !state.out[p.id]);
const cur = (state, ctx) => ctx.players[state.turn];
const fusesIn = (state) => state.deck.filter((c) => c.k === 'fuse').length;
const connected = (p) => !!p && (p.connected !== false || p.bot);

function build(ctx) {
  let n = 0;
  const mk = (k) => ({ id: `${k}${n++}`, k });
  const pool = [];
  for (const [k, c] of Object.entries(COUNTS)) for (let i = 0; i < c; i++) pool.push(mk(k));
  const np = ctx.players.length;
  const extraDefuse = Math.floor(np / 2);
  for (let i = 0; i < extraDefuse; i++) pool.push(mk('defuse'));
  let deck = ctx.rng.shuffle(pool);
  const hands = {};
  for (const p of ctx.players) {
    // deal from the non-defuse part so starting hands are 5 + 1 Defuse
    const hand = [];
    while (hand.length < HAND_SIZE && deck.length) {
      const idx = deck.findIndex((c) => c.k !== 'defuse');
      if (idx < 0) break;
      hand.push(deck.splice(idx, 1)[0]);
    }
    hand.push(mk('defuse'));
    hands[p.id] = hand;
  }
  for (let i = 0; i < np - 1; i++) deck.push(mk('fuse'));
  deck = ctx.rng.shuffle(deck);
  return { deck, hands };
}

function endTurnTo(state, ctx) {
  state.peek = null;
  state.turns++;
  if (state.turns >= MAX_TURNS) return finish(state, ctx, alive(state, ctx).map((p) => p.id), 'The fuse fizzled out after 300 turns. Everyone still standing shares the win.');
  const n = ctx.players.length;
  let i = state.turn;
  for (let k = 0; k < n; k++) {
    i = (i + state.dir + n) % n;
    if (!state.out[ctx.players[i].id]) break;
  }
  state.turn = i;
  state.draws = state.pendingDouble ? 2 : 1;
  state.pendingDouble = false;
  state.phase = 'turn';
  state.deadline = ctx.now + TURN_MS;
}

function afterDraw(state, ctx) {
  state.draws--;
  if (state.draws <= 0) endTurnTo(state, ctx);
  else { state.phase = 'turn'; state.deadline = ctx.now + TURN_MS; }
}

function finish(state, ctx, winners, summary) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = state.out[p.id] ? 0 : 1;
  state.over = { winners, scores, summary };
}

function checkEnd(state, ctx) {
  const a = alive(state, ctx);
  if (a.length <= 1) {
    const w = a.map((p) => p.id);
    finish(state, ctx, w, w.length ? `${ctx.name(w[0])} is the last one standing.` : 'Everyone went boom.');
    return true;
  }
  if (!state.deck.length) {
    finish(state, ctx, a.map((p) => p.id), `The deck ran dry. ${fmtList(a.map((p) => p.name))} survive.`);
    return true;
  }
  return false;
}

function draw(state, pid, ctx) {
  const card = state.deck.shift();
  state.peek = null;
  if (!card) { checkEnd(state, ctx); return; }
  if (card.k === 'fuse') {
    const hand = state.hands[pid];
    const di = hand.findIndex((c) => c.k === 'defuse');
    if (di >= 0) {
      const [d] = hand.splice(di, 1);
      state.discard.push(d);
      state.held = card;
      state.phase = 'place';
      state.deadline = ctx.now + PLACE_MS;
      state.log = `${ctx.name(pid)} drew a Fuse and defused it!`;
      return;
    }
    state.out[pid] = true;
    state.discard.push(card);
    state.log = `💥 ${ctx.name(pid)} drew a Fuse and is out!`;
    // their cards leave the game
    state.hands[pid] = [];
    if (checkEnd(state, ctx)) return;
    state.draws = 0;
    endTurnTo(state, ctx);
    return;
  }
  state.hands[pid].push(card);
  state.log = `${ctx.name(pid)} drew a card`;
  afterDraw(state, ctx);
}

function place(state, where, ctx) {
  const card = state.held;
  state.held = null;
  const n = state.deck.length;
  let pos;
  if (where === 'top') pos = 0;
  else if (where === 'bottom') pos = n;
  else if (where === 'middle') pos = Math.floor(n / 2);
  else pos = ctx.rng.int(n + 1);
  state.deck.splice(pos, 0, card);
  state.peek = null;
  state.log = `${ctx.name(cur(state, ctx).id)} slipped the Fuse back into the deck`;
  afterDraw(state, ctx);
}

function play(state, pid, cardId, ctx) {
  const hand = state.hands[pid];
  const i = hand.findIndex((c) => c.id === cardId);
  if (i < 0 || !ACTIONS.has(hand[i].k)) return;
  const [card] = hand.splice(i, 1);
  state.discard.push(card);
  const name = ctx.name(pid);
  state.deadline = ctx.now + TURN_MS;
  switch (card.k) {
    case 'skip':
      state.log = `${name} skipped a draw`;
      state.draws--;
      if (state.draws <= 0) endTurnTo(state, ctx);
      break;
    case 'reverse':
      state.dir = -state.dir;
      state.log = `${name} reversed the order`;
      endTurnTo(state, ctx);
      break;
    case 'peek':
      state.peek = state.deck.slice(0, 3).map((c) => c.k);
      state.log = `${name} peeked at the deck`;
      break;
    case 'shuffle':
      state.deck = ctx.rng.shuffle(state.deck);
      state.peek = null;
      state.log = `${name} shuffled the deck`;
      break;
    case 'double':
      state.pendingDouble = true;
      state.log = `${name} played Double Draw`;
      break;
    case 'steal': {
      const targets = alive(state, ctx).filter((p) => p.id !== pid && state.hands[p.id].length);
      if (!targets.length) { state.log = `${name} played Steal, but nobody had cards`; break; }
      state.phase = 'steal';
      state.log = `${name} is choosing who to steal from…`;
      break;
    }
    default: break;
  }
}

function steal(state, pid, targetId, ctx) {
  const t = ctx.player(targetId);
  if (!t || t.id === pid || state.out[t.id] || !state.hands[t.id].length) return;
  const th = state.hands[t.id];
  const [card] = th.splice(ctx.rng.int(th.length), 1);
  state.hands[pid].push(card);
  state.phase = 'turn';
  state.deadline = ctx.now + TURN_MS;
  state.log = `${ctx.name(pid)} stole a card from ${t.name}`;
}

function autoMove(state, pid, ctx) {
  // what a bot (or the clock) does for the player whose turn it is
  const hand = state.hands[pid];
  if (state.phase === 'place') return { t: 'place', where: 'random' };
  if (state.phase === 'steal') {
    const targets = alive(state, ctx).filter((p) => p.id !== pid && state.hands[p.id].length);
    if (!targets.length) return { t: 'cancelsteal' };
    let best = targets[0];
    for (const t of targets) if (state.hands[t.id].length > state.hands[best.id].length) best = t;
    return { t: 'target', pid: best.id };
  }
  const risk = state.deck.length ? fusesIn(state) / state.deck.length : 0;
  const has = (k) => hand.find((c) => c.k === k);
  const hasDefuse = !!has('defuse');
  if (state.peek && state.peek[0] === 'fuse') {
    if (has('skip')) return { t: 'play', id: has('skip').id };
    if (has('shuffle')) return { t: 'play', id: has('shuffle').id };
    if (has('reverse')) return { t: 'play', id: has('reverse').id };
  }
  if (risk > 0.3 && has('skip')) return { t: 'play', id: has('skip').id };
  if (risk > 0.3 && !hasDefuse && has('reverse')) return { t: 'play', id: has('reverse').id };
  if (!hasDefuse && has('steal')) return { t: 'play', id: has('steal').id };
  if (!state.peek && has('peek') && ctx.rng.chance(0.5)) return { t: 'play', id: has('peek').id };
  if (has('double') && ctx.rng.chance(0.5)) return { t: 'play', id: has('double').id };
  return { t: 'draw' };
}

export default {
  id: 'fuse',
  name: 'Fuse',
  emoji: '💣',
  category: 'card',
  players: [2, 6],
  bots: true,
  minutes: 10,
  blurb: 'Hot-potato card game. Draw a Fuse without a Defuse and you are out.',
  howTo: [
    'The deck hides one Fuse fewer than there are players. Everyone starts with 5 cards and 1 Defuse.',
    'On your turn play any number of action cards, then draw one card to end your turn.',
    'Draw a Fuse with a Defuse in hand and you survive: you choose where to hide the Fuse back in the deck. Without a Defuse you are out.',
    'Skip ends your turn with no draw. Peek shows the top three cards. Shuffle mixes the deck. Steal takes a random card from someone. Reverse flips the order and ends your turn. Double Draw makes the next player draw twice.',
    'Last player standing wins.',
  ],

  setup(ctx) {
    const { deck, hands } = build(ctx);
    const out = {};
    for (const p of ctx.players) out[p.id] = false;
    return { deck, hands, discard: [], out, turn: 0, dir: 1, draws: 1, pendingDouble: false, phase: 'turn', peek: null, held: null, turns: 0, deadline: ctx.now + TURN_MS, log: 'Light the fuse!' };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const me = cur(state, ctx);
    if (!me || me.id !== pid || state.out[pid]) return;
    if (state.phase === 'place') {
      if (action.t !== 'place') return;
      const where = ['top', 'middle', 'bottom', 'random'].includes(action.where) ? action.where : 'random';
      place(state, where, ctx);
      return;
    }
    if (state.phase === 'steal') {
      if (action.t === 'target') steal(state, pid, String(action.pid), ctx);
      else if (action.t === 'cancelsteal') { state.phase = 'turn'; state.deadline = ctx.now + TURN_MS; }
      return;
    }
    if (state.phase !== 'turn') return;
    if (action.t === 'draw') { draw(state, pid, ctx); return; }
    if (action.t === 'play') play(state, pid, String(action.id), ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    const me = cur(state, ctx);
    if (!me) return;
    // never wait on someone who is gone; otherwise wait for the clock
    if (connected(me) && ctx.now < state.deadline) return;
    if (!connected(me) && ctx.now < state.deadline - TURN_MS + 1500) return; // tiny grace so the board shows the hand-off
    const a = autoMove(state, me.id, ctx);
    if (!connected(me) && a.t !== 'place' && a.t !== 'target' && a.t !== 'cancelsteal') { draw(state, me.id, ctx); return; }
    this.act(state, me.id, a, ctx);
  },

  bot(state, pid, ctx) {
    const me = cur(state, ctx);
    if (!me || me.id !== pid || state.out[pid]) return null;
    return autoMove(state, pid, ctx);
  },

  board(state, ctx) {
    const me = cur(state, ctx);
    const top = state.discard[state.discard.length - 1];
    const a = alive(state, ctx);
    return V.col([
      V.row([
        V.badge(`🂠 ${state.deck.length} in deck`),
        V.badge(`💣 ${fusesIn(state) + (state.held ? 1 : 0)} Fuse${fusesIn(state) + (state.held ? 1 : 0) === 1 ? '' : 's'} hidden`, 'red'),
        V.badge(`${a.length} of ${ctx.players.length} standing`, 'gray'),
        V.timer(state.deadline),
      ], { center: true, wrap: true }),
      V.text(state.phase === 'place' ? `${me.name} is hiding the Fuse back in the deck…` : state.phase === 'steal' ? `${me.name} is picking a victim…` : `${me.name}'s turn${state.draws > 1 ? ` — must draw ${state.draws}` : ''}${state.dir < 0 ? ' (order reversed)' : ''}`, { size: 'lg', center: true }),
      V.text(state.log, { center: true, muted: true }),
      V.row([
        V.text('Discard:', { muted: true }),
        top ? V.badge(`${KINDS[top.k].emoji} ${KINDS[top.k].name}`, KINDS[top.k].bg) : V.badge('empty', 'gray'),
      ], { center: true }),
      V.spacer(),
      V.scores(ctx.players.map((p) => ({
        name: p.name, color: p.color,
        score: state.hands[p.id].length,
        note: state.out[p.id] ? '💥 out' : (p.id === me.id ? '◀ turn' : (p.connected === false && !p.bot ? 'away' : 'cards')),
        highlight: p.id === me.id && !state.out[p.id],
      }))),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = cur(state, ctx);
    const hand = state.hands[pid] || [];
    const myTurn = me && me.id === pid && !state.out[pid];
    const head = V.row([V.badge(`🂠 ${state.deck.length}`), V.badge(`💣 ${fusesIn(state) + (state.held ? 1 : 0)}`, 'red'), V.timer(state.deadline)], { center: true, wrap: true });

    if (state.out[pid]) {
      return V.col([head, V.text('💥 You went boom!', { size: 'xl', center: true, color: 'red' }), V.text(`${alive(state, ctx).length} players are still in. Watch the TV.`, { center: true, muted: true })], { center: true });
    }

    let status;
    if (!myTurn) status = `Waiting for ${me ? me.name : '…'}…`;
    else if (state.phase === 'place') status = 'You defused it! Where does the Fuse go back?';
    else if (state.phase === 'steal') status = 'Your turn: who do you steal from?';
    else status = `Your turn: play cards, then draw${state.draws > 1 ? ` ${state.draws} cards` : ''}`;

    const items = [head, V.text(status, { size: 'lg', center: true, bold: myTurn })];

    if (myTurn && state.phase === 'place') {
      items.push(V.grid(2, ['top', 'middle', 'bottom', 'random'].map((w) => ({ label: w[0].toUpperCase() + w.slice(1), bg: w === 'random' ? 'gray' : 'blue', textColor: '#0b0f1a', action: { t: 'place', where: w } })), { size: 'md', gap: 8 }));
    } else if (myTurn && state.phase === 'steal') {
      const targets = alive(state, ctx).filter((p) => p.id !== pid && state.hands[p.id].length);
      items.push(V.col(targets.map((p) => V.button(`${p.name} (${state.hands[p.id].length} cards)`, { t: 'target', pid: p.id }, { color: p.color, wide: true })), { gap: 8 }));
      items.push(V.button('Never mind', { t: 'cancelsteal' }, { variant: 'ghost', small: true }));
    } else if (myTurn) {
      if (state.peek) items.push(V.row([V.text('Top of deck:', { muted: true, size: 'sm' }), ...state.peek.map((k, i) => V.badge(`${i + 1}. ${KINDS[k].emoji} ${KINDS[k].name}`, KINDS[k].bg))], { center: true, wrap: true }));
      items.push(V.button(`Draw a card${state.draws > 1 ? ` (${state.draws} left)` : ''}`, { t: 'draw' }, { variant: 'primary', wide: true }));
    }

    items.push(V.hr());
    items.push(V.text(`Your hand (${hand.length})${myTurn && state.phase === 'turn' ? ' — tap an action card to play it' : ''}`, { muted: true, size: 'sm' }));
    const sorted = hand.slice().sort((a, b) => Object.keys(KINDS).indexOf(a.k) - Object.keys(KINDS).indexOf(b.k));
    items.push(V.grid(3, sorted.map((c) => {
      const k = KINDS[c.k];
      const can = myTurn && state.phase === 'turn' && ACTIONS.has(c.k);
      return { label: k.name, emoji: k.emoji, bg: k.bg, textColor: '#0b0f1a', action: can ? { t: 'play', id: c.id } : undefined, dim: !can && myTurn && state.phase === 'turn' && c.k !== 'defuse' };
    }), { size: 'md', gap: 8 }));
    if (state.log) items.push(V.text(state.log, { muted: true, center: true, size: 'sm' }));
    return V.col(items, { center: true });
  },
};
