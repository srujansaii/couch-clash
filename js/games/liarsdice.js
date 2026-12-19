import { V } from '../core/view.js';

const TURN_MS = 30000;
const REVEAL_MS = 7000;
const START_DICE = 5;
const MAX_ROUNDS = 80;   // safety cap: most dice left wins

const alive = (state, ctx) => ctx.players.filter((p) => state.counts[p.id] > 0);
const totalDice = (state, ctx) => ctx.players.reduce((a, p) => a + state.counts[p.id], 0);
const higher = (q, f, bid) => !bid || q > bid.q || (q === bid.q && f > bid.f);
const faceWord = (f) => ['', 'ones', 'twos', 'threes', 'fours', 'fives', 'sixes'][f];
const bidText = (b) => (b ? `${b.q} × ${faceWord(b.f)}` : 'no bid yet');

function minRaise(state, ctx, face) {
  // Smallest legal bid at `face` (or any face if face is null), null if none exists.
  const max = totalDice(state, ctx);
  const b = state.bid;
  if (!b) return { q: 1, f: face || 1 };
  if (face) {
    const q = face > b.f ? b.q : b.q + 1;
    return q <= max ? { q, f: face } : null;
  }
  if (b.f < 6) return { q: b.q, f: b.f + 1 };
  return b.q + 1 <= max ? { q: b.q + 1, f: 1 } : null;
}

function botMove(state, pid, ctx) {
  if (state.phase !== 'bid' || state.over) return null;
  const cur = alive(state, ctx)[state.turn];
  if (!cur || cur.id !== pid) return null;
  const mine = state.dice[pid] || [];
  const others = totalDice(state, ctx) - mine.length;
  const b = state.bid;
  if (b) {
    const own = mine.filter((d) => d === b.f).length;
    const expected = own + others / 6;
    if (b.q > expected + 1.5) return { t: 'liar' };
  }
  // Raise on our most common face.
  const c = [0, 0, 0, 0, 0, 0, 0];
  for (const d of mine) c[d]++;
  let face = 1;
  for (let f = 6; f >= 1; f--) if (c[f] > c[face]) face = f;
  let raise = minRaise(state, ctx, face);
  const any = minRaise(state, ctx, null);
  if (!raise || (any && (any.q < raise.q))) raise = any;
  if (!raise) return b ? { t: 'liar' } : null;
  // A raise that is already far beyond what the table can hold is silly; call instead.
  const expectedAtFace = c[raise.f] + others / 6;
  if (b && raise.q > expectedAtFace + 2.5 && ctx.rng.chance(0.6)) return { t: 'liar' };
  return { t: 'bid', q: raise.q, f: raise.f };
}

const GAME = {
  id: 'liarsdice',
  name: "Liar's Dice",
  emoji: '🎲',
  category: 'dice',
  players: [2, 8],
  bots: true,
  minutes: 12,
  blurb: 'Bluff about how many dice are on the table. Get caught and you lose a die.',
  howTo: [
    `Everyone rolls ${START_DICE} hidden dice; only your phone shows yours.`,
    'In turn, raise the bid (how many dice of a face are on the whole table) or shout Liar! at the previous bid.',
    'A bid is higher if the quantity goes up, or the quantity stays and the face goes up. Ones are just ones.',
    'When someone calls Liar! all dice are shown. If the bid holds, the caller loses a die; otherwise the bidder does.',
    'Lose all your dice and you are out. Last one holding dice wins.',
  ],

  setup(ctx) {
    const counts = {}, sel = {};
    for (const p of ctx.players) { counts[p.id] = START_DICE; sel[p.id] = null; }
    const state = { counts, dice: {}, sel, turn: 0, round: 0, bid: null, phase: 'bid', deadline: ctx.now + TURN_MS, result: null, starterPid: null };
    newRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'bid') return;
    if (!(state.counts[pid] > 0)) return;
    if (action.t === 'selq' || action.t === 'self') {
      // Selection is local UI state; allowed off-turn too (it only matters on your turn).
      const v = Number(action.v);
      if (!Number.isInteger(v)) return;
      const cur = state.sel[pid] || minRaise(state, ctx, null) || { q: 1, f: 1 };
      if (action.t === 'selq') { if (v < 1 || v > totalDice(state, ctx)) return; state.sel[pid] = { q: v, f: cur.f }; }
      else { if (v < 1 || v > 6) return; state.sel[pid] = { q: cur.q, f: v }; }
      return;
    }
    const cur = alive(state, ctx)[state.turn];
    if (!cur || cur.id !== pid) return;
    if (action.t === 'bid') {
      const q = Number(action.q), f = Number(action.f);
      if (!Number.isInteger(q) || !Number.isInteger(f) || f < 1 || f > 6 || q < 1 || q > totalDice(state, ctx)) return;
      if (!higher(q, f, state.bid)) return;
      state.bid = { q, f, by: pid };
      for (const p of ctx.players) state.sel[p.id] = null;
      nextTurn(state, ctx);
      return;
    }
    if (action.t === 'liar') {
      if (!state.bid) return;
      callLiar(state, pid, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'reveal') {
      if (ctx.now < state.deadline) return;
      if (alive(state, ctx).length <= 1 || state.round >= MAX_ROUNDS) { finish(state, ctx); return; }
      newRound(state, ctx);
      return;
    }
    const cur = alive(state, ctx)[state.turn];
    if (!cur) { finish(state, ctx); return; }
    const gone = !cur.bot && cur.connected === false;
    if (!gone && ctx.now < state.deadline) return;
    const a = botMove(state, cur.id, ctx);
    if (!a) { if (state.bid) callLiar(state, cur.id, ctx); return; }
    GAME.act(state, cur.id, a, ctx);
  },

  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const players = ctx.players;
    const live = alive(state, ctx);
    const cur = live[state.turn];
    if (state.phase === 'reveal' && state.result) {
      const r = state.result;
      return V.col([
        V.row([V.badge(`Round ${state.round}`), V.timer(state.deadline, { label: 'next round' })], { center: true }),
        V.text(`${ctx.name(r.caller)} called Liar! on ${bidText(r.bid)}`, { size: 'lg', center: true }),
        V.text(`There were ${r.actual} ${faceWord(r.bid.f)} on the table. ${r.held ? 'The bid held' : 'The bid was a lie'}: ${ctx.name(r.loser)} loses a die.`, { center: true, color: r.held ? 'green' : 'red' }),
        ...players.filter((p) => r.dice[p.id] && r.dice[p.id].length).map((p) => V.row([
          V.players([{ name: p.name, color: p.color }]),
          V.dice(r.dice[p.id], { held: r.dice[p.id].map((d) => d === r.bid.f) }),
        ], { center: true, wrap: true })),
      ], { center: true });
    }
    return V.col([
      V.row([V.badge(`Round ${state.round}`), V.badge(`${totalDice(state, ctx)} dice on the table`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      V.text(state.bid ? `Current bid: ${bidText(state.bid)} (${ctx.name(state.bid.by)})` : 'Waiting for the opening bid', { size: 'xl', center: true, color: state.bid ? 'yellow' : undefined }),
      cur ? V.row([V.players([{ name: cur.name, color: cur.color }]), V.text(`${cur.name} to raise or call`, { size: 'lg' })], { center: true, wrap: true }) : null,
      V.players(players.map((p) => ({ name: `${p.name} · ${state.counts[p.id]} 🎲`, color: p.color, status: state.counts[p.id] === 0 ? 'out' : (cur && p.id === cur.id ? 'turn' : ''), dim: state.counts[p.id] === 0 || (p.connected === false && !p.bot) }))),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const live = alive(state, ctx);
    const cur = live[state.turn];
    const myDice = state.dice[pid] || [];
    const out = !(state.counts[pid] > 0);
    const items = [V.row([V.timer(state.deadline, state.phase === 'reveal' ? { label: 'next round' } : undefined), V.badge(`${state.counts[pid]} dice left`, 'gray')], { center: true, wrap: true })];
    if (state.phase === 'reveal' && state.result) {
      const r = state.result;
      items.push(V.text(r.loser === pid ? 'You lose a die!' : `${ctx.name(r.loser)} loses a die`, { size: 'lg', center: true, color: r.loser === pid ? 'red' : 'green' }));
      items.push(V.text(`${ctx.name(r.caller)} called Liar! on ${bidText(r.bid)}; there were ${r.actual}.`, { muted: true, center: true, size: 'sm' }));
      if (myDice.length) items.push(V.dice(myDice, { held: myDice.map((d) => d === r.bid.f) }));
      return V.col(items, { center: true });
    }
    if (out) {
      items.push(V.text('You are out of dice. Watch the bluffing on the TV.', { size: 'lg', center: true, muted: true }));
      return V.col(items, { center: true });
    }
    const mine = cur && cur.id === pid;
    items.push(V.text(mine ? (state.bid ? 'Your turn: raise the bid or call Liar!' : 'Your turn: make the opening bid') : `Waiting for ${cur ? cur.name : '…'}…`, { size: 'lg', center: true, bold: mine }));
    items.push(V.text('Your dice (secret)', { muted: true, size: 'sm', center: true }));
    items.push(V.dice(myDice, { held: state.bid ? myDice.map((d) => d === state.bid.f) : undefined }));
    items.push(V.text(`Current bid: ${bidText(state.bid)}`, { center: true, color: 'yellow' }));
    if (!mine) return V.col(items, { center: true });

    const max = totalDice(state, ctx);
    const base = minRaise(state, ctx, null);
    const sel = state.sel[pid] || base || { q: 1, f: 1 };
    const q0 = state.bid ? state.bid.q : 1;
    const qs = [];
    for (let q = q0; q <= Math.min(max, q0 + 3); q++) qs.push(q);
    const legal = higher(sel.q, sel.f, state.bid) && sel.q <= max;
    items.push(V.text('How many', { muted: true, size: 'sm' }));
    items.push(V.row(qs.map((q) => V.button(String(q), { t: 'selq', v: q }, { variant: sel.q === q ? 'primary' : 'soft', small: true })), { center: true, wrap: true }));
    items.push(V.text('Of which face', { muted: true, size: 'sm' }));
    items.push(V.row([1, 2, 3, 4, 5, 6].map((f) => V.button(['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'][f], { t: 'self', v: f }, { variant: sel.f === f ? 'primary' : 'soft', small: true })), { center: true, wrap: true }));
    items.push(V.row([
      V.button(legal ? `Bid ${sel.q} × ${faceWord(sel.f)}` : (base ? 'Pick a higher bid' : 'No higher bid possible'), { t: 'bid', q: sel.q, f: sel.f }, { variant: 'primary', wide: true, disabled: !legal }),
      state.bid ? V.button('Liar!', { t: 'liar' }, { variant: 'danger', wide: true }) : null,
    ], { center: true }));
    return V.col(items, { center: true });
  },
};

function newRound(state, ctx) {
  state.round++;
  state.phase = 'bid';
  state.bid = null;
  state.result = null;
  for (const p of ctx.players) {
    state.sel[p.id] = null;
    const n = state.counts[p.id];
    state.dice[p.id] = Array.from({ length: n }, () => 1 + ctx.rng.int(6));
  }
  const live = alive(state, ctx);
  // The loser of the last call opens, if still in; otherwise the next live seat.
  let idx = 0;
  if (state.starterPid) {
    const i = live.findIndex((p) => p.id === state.starterPid);
    if (i >= 0) idx = i;
    else {
      const order = ctx.players.map((p) => p.id);
      let k = order.indexOf(state.starterPid);
      for (let step = 0; step < order.length; step++) { k = (k + 1) % order.length; const j = live.findIndex((p) => p.id === order[k]); if (j >= 0) { idx = j; break; } }
    }
  }
  state.turn = idx;
  state.deadline = ctx.now + TURN_MS;
}

function nextTurn(state, ctx) {
  const live = alive(state, ctx);
  state.turn = (state.turn + 1) % live.length;
  state.deadline = ctx.now + TURN_MS;
}

function callLiar(state, caller, ctx) {
  const b = state.bid;
  if (!b) return;
  let actual = 0;
  for (const p of ctx.players) actual += (state.dice[p.id] || []).filter((d) => d === b.f).length;
  const held = actual >= b.q;
  const loser = held ? caller : b.by;
  state.counts[loser] = Math.max(0, state.counts[loser] - 1);
  const snapshot = {};
  for (const p of ctx.players) snapshot[p.id] = (state.dice[p.id] || []).slice();
  state.result = { caller, bidder: b.by, bid: { q: b.q, f: b.f }, actual, held, loser, dice: snapshot };
  state.starterPid = loser;
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}

function finish(state, ctx) {
  const live = alive(state, ctx);
  let winners;
  if (live.length === 1) winners = [live[0].id];
  else {
    const top = Math.max(...ctx.players.map((p) => state.counts[p.id]));
    winners = ctx.players.filter((p) => state.counts[p.id] === top).map((p) => p.id);
  }
  const scores = {};
  for (const p of ctx.players) scores[p.id] = state.counts[p.id];
  state.over = {
    winners, scores,
    summary: live.length === 1 ? `${ctx.name(live[0].id)} is the last one holding dice after ${state.round} rounds.` : `Time was called after ${state.round} rounds; most dice wins.`,
  };
}

export default GAME;
