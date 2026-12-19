import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';
import { GEM_CARDS } from '../data/gemcards.js';

// Gem Market: collect gem tokens, buy development cards that discount future
// buys, race to 15 points.
const TURN_MS = 120000;
const DC_MS = 45000;
const MAX_TURNS = 200;
const TARGET = 15;
const HAND_LIMIT = 10;
const MAX_RESERVED = 3;
const GOLD = 5;
const COLORS = [
  { name: 'Ruby', dot: '🔴', color: 'red' },
  { name: 'Sapphire', dot: '🔵', color: 'blue' },
  { name: 'Emerald', dot: '🟢', color: 'green' },
  { name: 'Topaz', dot: '🟡', color: 'yellow' },
  { name: 'Amethyst', dot: '🟣', color: 'purple' },
  { name: 'Gold', dot: '🟠', color: 'orange' },
];
const cardById = (id) => GEM_CARDS[id];
const costText = (card) => card.cost.map((n, c) => (n ? `${COLORS[c].dot}${n}` : '')).filter(Boolean).join(' ');

const cur = (state, ctx) => ctx.players[state.turn].id;
const total = (arr) => arr.reduce((a, b) => a + b, 0);
function log(state, text) { state.log.push(text); if (state.log.length > 5) state.log.shift(); }
function setDeadlines(state, ctx) { state.deadline = ctx.now + TURN_MS; state.dcDeadline = ctx.now + DC_MS; }
function discounts(pl) { const d = [0, 0, 0, 0, 0]; for (const id of pl.cards) d[cardById(id).bonus]++; return d; }
// gold needed to buy the card, or -1 if unaffordable even with gold
function shortfall(pl, card) {
  const d = discounts(pl);
  let need = 0;
  for (let c = 0; c < 5; c++) need += Math.max(0, card.cost[c] - d[c] - pl.tokens[c]);
  return need <= pl.tokens[GOLD] ? need : -1;
}
function payFor(state, pl, card) {
  const d = discounts(pl);
  for (let c = 0; c < 5; c++) {
    let owe = Math.max(0, card.cost[c] - d[c]);
    const fromTokens = Math.min(owe, pl.tokens[c]);
    pl.tokens[c] -= fromTokens; state.bank[c] += fromTokens; owe -= fromTokens;
    pl.tokens[GOLD] -= owe; state.bank[GOLD] += owe;
  }
}
function refill(state, tier, slot) {
  state.market[tier][slot] = state.decks[tier].length ? state.decks[tier].pop() : null;
}
function finish(state, ctx, why) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = state.pl[p.id].pts;
  const top = Math.max(...Object.values(scores));
  let best = ctx.players.filter((p) => scores[p.id] === top);
  const fewest = Math.min(...best.map((p) => state.pl[p.id].cards.length));
  best = best.filter((p) => state.pl[p.id].cards.length === fewest);
  const winners = best.map((p) => p.id);
  state.over = { winners, scores, summary: `${why} ${fmtList(winners.map((w) => ctx.name(w)))} ${winners.length > 1 ? 'win' : 'wins'} with ${top} points.` };
}
function endTurn(state, ctx) {
  if (state.over) return;
  const pid = cur(state, ctx);
  if (state.pl[pid].pts >= TARGET && !state.final) { state.final = true; log(state, `${ctx.name(pid)} reaches ${TARGET} points. Final round!`); }
  state.turns++;
  if (state.turns >= MAX_TURNS) return finish(state, ctx, 'Turn limit reached.');
  const next = (state.turn + 1) % ctx.players.length;
  if (state.final && next === 0) return finish(state, ctx, 'The final round is over.');
  state.turn = next;
  state.phase = 'main';
  state.sel[pid] = [];
  setDeadlines(state, ctx);
}
function afterGain(state, ctx, pid) {
  if (total(state.pl[pid].tokens) > HAND_LIMIT) { state.phase = 'discard'; setDeadlines(state, ctx); }
  else endTurn(state, ctx);
}
function buyCard(state, ctx, pid, card, from) {
  const pl = state.pl[pid];
  payFor(state, pl, card);
  pl.cards.push(card.id);
  pl.pts += card.pts;
  log(state, `${ctx.name(pid)} buys ${card.name}${card.pts ? ` (+${card.pts})` : ''}${from}.`);
  endTurn(state, ctx);
}
function marketCards(state) {
  const out = [];
  for (const tier of [1, 2, 3]) state.market[tier].forEach((id, i) => { if (id != null) out.push({ tier, i, card: cardById(id) }); });
  return out;
}

function botAction(state, pid, ctx) {
  if (state.over || cur(state, ctx) !== pid) return null;
  const pl = state.pl[pid];
  if (state.phase === 'discard') {
    let c = 0; for (let k = 1; k < 6; k++) if (pl.tokens[k] > pl.tokens[c]) c = k;
    return { t: 'discard', c };
  }
  // 1. buy the highest-point affordable card (reserved or market)
  let best = null;
  for (const { tier, i, card } of marketCards(state)) if (shortfall(pl, card) >= 0 && (!best || card.pts > best.card.pts)) best = { a: { t: 'card', tier, i }, card };
  pl.reserved.forEach((id, i) => { const card = cardById(id); if (shortfall(pl, card) >= 0 && (!best || card.pts >= best.card.pts)) best = { a: { t: 'res', i }, card }; });
  if (best) { state.mode[pid] = 'buy'; return best.a; }
  // 2. reserve a cheap tier-3 card
  if (pl.reserved.length < MAX_RESERVED && total(pl.tokens) < HAND_LIMIT) {
    const d = discounts(pl);
    for (let i = 0; i < 4; i++) {
      const id = state.market[3][i]; if (id == null) continue;
      const card = cardById(id);
      const missing = card.cost.reduce((a, n, c) => a + Math.max(0, n - d[c] - pl.tokens[c]), 0);
      if (missing <= 3) { state.mode[pid] = 'reserve'; return { t: 'card', tier: 3, i }; }
    }
  }
  // 3. take tokens toward the cheapest card
  const d = discounts(pl);
  let target = null, tMissing = Infinity;
  for (const { card } of marketCards(state)) {
    const missing = card.cost.reduce((a, n, c) => a + Math.max(0, n - d[c] - pl.tokens[c]), 0);
    if (missing < tMissing) { tMissing = missing; target = card; }
  }
  const wanted = [];
  if (target) for (let c = 0; c < 5; c++) if (target.cost[c] - d[c] - pl.tokens[c] > 0 && state.bank[c] > 0) wanted.push(c);
  if (target && wanted.length === 1 && target.cost[wanted[0]] - d[wanted[0]] - pl.tokens[wanted[0]] >= 2 && state.bank[wanted[0]] >= 4) return { t: 'take2', c: wanted[0] };
  for (let c = 0; c < 5 && wanted.length < 3; c++) if (!wanted.includes(c) && state.bank[c] > 0) wanted.push(c);
  if (wanted.length) return { t: 'take', cs: wanted.slice(0, 3) };
  if (pl.reserved.length < MAX_RESERVED) { const m = marketCards(state)[0]; if (m) { state.mode[pid] = 'reserve'; return { t: 'card', tier: m.tier, i: m.i }; } }
  return { t: 'pass' };
}

const game = {
  id: 'gemmarket',
  name: 'Gem Market',
  emoji: '💎',
  category: 'board',
  players: [2, 4],
  bots: true,
  minutes: 20,
  blurb: 'Collect gems, buy cards that make the next ones cheaper, race to 15 points.',
  howTo: [
    'On your turn do one thing: take 3 gems of different colours, take 2 of one colour (if 4 or more are left), reserve a card (you also get a gold wild), or buy a card.',
    'Cards cost gems. Every card you own gives a permanent discount of one gem in its colour. Gold counts as any colour.',
    'You can hold at most 10 gems; discard down after your move. You can hold at most 3 reserved cards; only you may buy them.',
    'When someone reaches 15 points the round is finished so everyone gets the same number of turns. Most points wins; ties go to fewer cards.',
  ],

  setup(ctx) {
    const n = ctx.players.length;
    const perColor = n >= 4 ? 7 : 5;
    const s = { bank: [perColor, perColor, perColor, perColor, perColor, 5], decks: {}, market: {}, pl: {}, turn: 0, phase: 'main', final: false, turns: 0, sel: {}, mode: {}, log: [], deadline: 0, dcDeadline: 0 };
    for (const tier of [1, 2, 3]) {
      s.decks[tier] = ctx.rng.shuffle(GEM_CARDS.filter((c) => c.tier === tier).map((c) => c.id));
      s.market[tier] = [null, null, null, null];
      for (let i = 0; i < 4; i++) refill(s, tier, i);
    }
    for (const p of ctx.players) { s.pl[p.id] = { tokens: [0, 0, 0, 0, 0, 0], cards: [], reserved: [], pts: 0 }; s.sel[p.id] = []; s.mode[p.id] = 'buy'; }
    setDeadlines(s, ctx);
    return s;
  },
  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const pl = state.pl[pid];
    if (!pl) return;
    if (action.t === 'mode') { if (action.m === 'buy' || action.m === 'reserve') state.mode[pid] = action.m; return; }
    if (action.t === 'tok') {
      const c = Number(action.c);
      if (!Number.isInteger(c) || c < 0 || c > 4) return;
      const sel = state.sel[pid]; const k = sel.indexOf(c);
      if (k >= 0) sel.splice(k, 1); else if (sel.length < 3 && state.bank[c] > 0) sel.push(c);
      return;
    }
    if (cur(state, ctx) !== pid) return;
    if (state.phase === 'discard') {
      if (action.t !== 'discard') return;
      const c = Number(action.c);
      if (!Number.isInteger(c) || c < 0 || c > 5 || pl.tokens[c] <= 0) return;
      pl.tokens[c]--; state.bank[c]++;
      if (total(pl.tokens) <= HAND_LIMIT) endTurn(state, ctx);
      return;
    }
    switch (action.t) {
      case 'take': {
        const src = Array.isArray(action.cs) ? action.cs : state.sel[pid];
        const cs = [...new Set(src.map(Number))].filter((c) => Number.isInteger(c) && c >= 0 && c <= 4 && state.bank[c] > 0).slice(0, 3);
        if (!cs.length) return;
        for (const c of cs) { state.bank[c]--; pl.tokens[c]++; }
        state.sel[pid] = [];
        log(state, `${ctx.name(pid)} takes ${cs.map((c) => COLORS[c].dot).join('')}.`);
        afterGain(state, ctx, pid);
        return;
      }
      case 'take2': {
        const c = Number(action.c);
        if (!Number.isInteger(c) || c < 0 || c > 4 || state.bank[c] < 4) return;
        state.bank[c] -= 2; pl.tokens[c] += 2;
        state.sel[pid] = [];
        log(state, `${ctx.name(pid)} takes ${COLORS[c].dot}${COLORS[c].dot}.`);
        afterGain(state, ctx, pid);
        return;
      }
      case 'card': {
        const tier = Number(action.tier), i = Number(action.i);
        if (![1, 2, 3].includes(tier) || !Number.isInteger(i) || i < 0 || i > 3) return;
        const id = state.market[tier][i];
        if (id == null) return;
        const card = cardById(id);
        if (state.mode[pid] === 'reserve') {
          if (pl.reserved.length >= MAX_RESERVED) return;
          pl.reserved.push(id); refill(state, tier, i);
          if (state.bank[GOLD] > 0) { state.bank[GOLD]--; pl.tokens[GOLD]++; }
          log(state, `${ctx.name(pid)} reserves a tier ${tier} card.`);
          afterGain(state, ctx, pid);
        } else {
          if (shortfall(pl, card) < 0) return;
          refill(state, tier, i);
          buyCard(state, ctx, pid, card, '');
        }
        return;
      }
      case 'res': {
        const i = Number(action.i);
        if (!Number.isInteger(i) || i < 0 || i >= pl.reserved.length) return;
        const card = cardById(pl.reserved[i]);
        if (shortfall(pl, card) < 0) return;
        pl.reserved.splice(i, 1);
        buyCard(state, ctx, pid, card, ' from reserve');
        return;
      }
      case 'pass':
        log(state, `${ctx.name(pid)} passes.`);
        endTurn(state, ctx);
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
      for (let k = 0; k < 12 && !state.over && state.turns === before; k++) {
        const a = botAction(state, pid, ctx);
        if (!a) break;
        game.act(state, pid, a, ctx);
      }
      if (!state.over && state.turns === before) { log(state, `${ctx.name(pid)} ran out of time.`); endTurn(state, ctx); }
      if (!state.over) setDeadlines(state, ctx);
    }
  },
  bot(state, pid, ctx) { return botAction(state, pid, ctx); },

  board(state, ctx) {
    const turnPid = cur(state, ctx);
    const tiers = [3, 2, 1].map((tier) => V.row([
      V.badge(`Tier ${tier}`, 'gray'),
      V.grid(4, state.market[tier].map((id) => {
        if (id == null) return { label: 'sold out', dim: true };
        const card = cardById(id);
        return { label: `${card.pts ? `★${card.pts} ` : ''}${COLORS[card.bonus].dot} ${costText(card)}`, color: COLORS[card.bonus].color };
      }), { size: 'md', gap: 6 }),
    ], { center: true, gap: 8 }));
    return V.col([
      V.row([V.text(`${ctx.name(turnPid)}'s turn`, { size: 'lg' }), state.final ? V.badge('Final round!', 'red') : null, V.timer(state.deadline)], { center: true, wrap: true }),
      ...tiers,
      V.row(COLORS.map((c, i) => V.badge(`${c.dot} ${state.bank[i]}`, c.color)), { center: true, wrap: true }),
      V.scores(ctx.players.map((p) => { const pl = state.pl[p.id]; const d = discounts(pl); return { name: p.name, color: p.color, score: pl.pts, note: `discounts ${d.map((n, c) => (n ? `${COLORS[c].dot}${n}` : '')).filter(Boolean).join(' ') || 'none'} · ${total(pl.tokens)} gems · ${pl.reserved.length} reserved`, highlight: p.id === turnPid }; })),
      V.text(state.log.length ? state.log[state.log.length - 1] : 'The market opens.', { muted: true, center: true }),
    ], { center: true, gap: 8 });
  },

  phone(state, pid, ctx) {
    const turnPid = cur(state, ctx);
    const myTurn = turnPid === pid;
    const pl = state.pl[pid];
    const d = discounts(pl);
    const sel = state.sel[pid];
    const mode = state.mode[pid];
    const items = [];
    if (myTurn && state.phase === 'discard') items.push(V.text(`Your turn: you hold ${total(pl.tokens)} gems. Discard ${total(pl.tokens) - HAND_LIMIT}.`, { size: 'lg', center: true }));
    else if (myTurn) items.push(V.text(mode === 'reserve' ? 'Your turn: tap a card to reserve it' : 'Your turn: take gems, or tap a card to buy', { size: 'lg', center: true }));
    else items.push(V.text(`Waiting for ${ctx.name(turnPid)}…`, { size: 'lg', center: true }));
    items.push(V.row([V.badge(`★ ${pl.pts} pts`, ctx.color(pid)), V.badge(`${pl.cards.length} cards`, 'gray'), state.final ? V.badge('Final round', 'red') : null, V.timer(state.deadline)], { center: true, wrap: true }));
    // my gems (tap to discard in discard phase)
    items.push(V.text('Your gems' + (d.some(Boolean) ? ` · discounts ${d.map((n, c) => (n ? `${COLORS[c].dot}${n}` : '')).filter(Boolean).join(' ')}` : ''), { muted: true, size: 'sm' }));
    items.push(V.grid(6, COLORS.map((c, i) => ({ label: `${c.dot} ${pl.tokens[i]}`, color: c.color, action: myTurn && state.phase === 'discard' && pl.tokens[i] > 0 ? { t: 'discard', c: i } : undefined, dim: pl.tokens[i] === 0 })), { size: 'sm', gap: 4 }));
    if (myTurn && state.phase === 'main') {
      items.push(V.hr());
      items.push(V.text('Bank · tap up to 3 different colours, then Take', { muted: true, size: 'sm' }));
      items.push(V.grid(5, COLORS.slice(0, 5).map((c, i) => ({ label: `${c.dot} ${state.bank[i]}`, color: c.color, outline: sel.includes(i), disabled: state.bank[i] === 0, action: { t: 'tok', c: i } })), { size: 'sm', gap: 4 }));
      items.push(V.row([
        V.button(sel.length ? `Take ${sel.map((c) => COLORS[c].dot).join('')}` : 'Take selected', { t: 'take' }, { variant: 'primary', small: true, disabled: !sel.length }),
        ...COLORS.slice(0, 5).map((c, i) => (state.bank[i] >= 4 ? V.button(`2× ${c.dot}`, { t: 'take2', c: i }, { variant: 'soft', small: true }) : null)),
      ], { center: true, wrap: true, gap: 6 }));
      items.push(V.row([
        V.button('Buy mode', { t: 'mode', m: 'buy' }, { variant: mode === 'buy' ? 'primary' : 'ghost', small: true }),
        V.button(`Reserve mode (${pl.reserved.length}/${MAX_RESERVED})`, { t: 'mode', m: 'reserve' }, { variant: mode === 'reserve' ? 'primary' : 'ghost', small: true, disabled: pl.reserved.length >= MAX_RESERVED }),
        V.button('Pass', { t: 'pass' }, { variant: 'ghost', small: true }),
      ], { center: true, wrap: true, gap: 6 }));
    }
    items.push(V.hr());
    for (const tier of [3, 2, 1]) {
      items.push(V.text(`Tier ${tier} · ${state.decks[tier].length} left in the deck`, { muted: true, size: 'sm' }));
      items.push(V.grid(4, state.market[tier].map((id, i) => {
        if (id == null) return { label: '—', dim: true };
        const card = cardById(id);
        const can = myTurn && state.phase === 'main' && (mode === 'reserve' ? pl.reserved.length < MAX_RESERVED : shortfall(pl, card) >= 0);
        return { label: `${card.pts ? `★${card.pts} ` : ''}${COLORS[card.bonus].dot}\n${costText(card)}`, color: COLORS[card.bonus].color, action: can ? { t: 'card', tier, i } : undefined, dim: myTurn && state.phase === 'main' && !can };
      }), { size: 'sm', gap: 4 }));
    }
    if (pl.reserved.length) {
      items.push(V.text('Reserved (only you can buy these)', { muted: true, size: 'sm' }));
      items.push(V.grid(3, pl.reserved.map((id, i) => { const card = cardById(id); const can = myTurn && state.phase === 'main' && shortfall(pl, card) >= 0; return { label: `${card.pts ? `★${card.pts} ` : ''}${COLORS[card.bonus].dot} ${costText(card)}`, color: COLORS[card.bonus].color, action: can ? { t: 'res', i } : undefined, dim: myTurn && !can }; }), { size: 'sm', gap: 4 }));
    }
    return V.col(items, { gap: 8 });
  },
};

export default game;
