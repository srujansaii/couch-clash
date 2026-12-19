import { V } from '../core/view.js';
import { fmtList, maxBy } from '../core/util.js';

// Island Settlers: a phone-sized resource island. 5x5 land tiles, camps on the
// 6x6 grid of tile corners. A camp collects from every adjacent tile whose
// number is rolled.
const N = 5, CN = 6;
const RES = ['wood', 'brick', 'wheat', 'sheep', 'ore'];
const EMOJI = { wood: '🌲', brick: '🧱', wheat: '🌾', sheep: '🐑', ore: '⛰️', desert: '🏜️' };
const CAMP_COST = { wood: 1, brick: 1, wheat: 1, sheep: 1 };
const TOWN_COST = { wheat: 2, ore: 3 };
const WIN_PTS = 8, TURN_CAP = 150;
const TURN_MS = 45000, AFK_MS = 120000;
const PIPS = { 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3, 11: 2, 12: 1 };

function cornerTiles(c) {
  const r = Math.floor(c / CN), col = c % CN, out = [];
  for (const [dr, dc] of [[-1, -1], [-1, 0], [0, -1], [0, 0]]) {
    const tr = r + dr, tc = col + dc;
    if (tr >= 0 && tr < N && tc >= 0 && tc < N) out.push(tr * N + tc);
  }
  return out;
}
const dist = (a, b) => Math.abs(Math.floor(a / CN) - Math.floor(b / CN)) + Math.abs((a % CN) - (b % CN));
const cornerName = (c) => 'ABCDEF'[c % CN] + (Math.floor(c / CN) + 1);
const canAfford = (res, cost) => Object.entries(cost).every(([k, v]) => res[k] >= v);
const pay = (res, cost) => { for (const [k, v] of Object.entries(cost)) res[k] -= v; };
const totalCards = (res) => RES.reduce((s, r) => s + res[r], 0);
const costText = (cost) => Object.entries(cost).map(([k, v]) => `${v}${EMOJI[k]}`).join(' ');

function legalCorners(state, pid, setupPhase) {
  const out = [];
  for (let c = 0; c < CN * CN; c++) {
    if (state.camps[c]) continue;
    if (state.camps.some((k, i) => k && dist(i, c) <= 1)) continue;
    if (!setupPhase && !state.camps.some((k, i) => k && k.pid === pid && dist(i, c) <= 2)) continue;
    out.push(c);
  }
  return out;
}
const production = (state, c) => cornerTiles(c).reduce((s, t) => s + (PIPS[state.tiles[t].num] || 0), 0);
const points = (state, pid) => state.camps.reduce((s, k) => s + (k && k.pid === pid ? k.lvl : 0), 0);
const currentPid = (state, ctx) => (state.phase === 'setup' ? state.order[state.setupIdx] : ctx.players[state.turn].id);

function startTurn(state, ctx) { state.turnStart = ctx.now; state.deadline = ctx.now + TURN_MS; }
function afkDue(state, pid, ctx) {
  if (ctx.now < state.deadline) return false;
  const p = ctx.player ? ctx.player(pid) : null;
  if (p && (p.connected === false || p.bot)) return true;
  return ctx.now >= state.turnStart + AFK_MS;
}
function log(state, text) { state.log.push(text); if (state.log.length > 4) state.log.shift(); }

function beginTurn(state, ctx) {
  let a = 1 + ctx.rng.int(6), b = 1 + ctx.rng.int(6);
  let guard = 0;
  while (a + b === 7 && guard++ < 50) { a = 1 + ctx.rng.int(6); b = 1 + ctx.rng.int(6); }
  if (a + b === 7) { a = 2; b = 6; }
  state.roll = [a, b];
  const num = a + b;
  const gained = {};
  state.camps.forEach((k, c) => {
    if (!k) return;
    for (const t of cornerTiles(c)) {
      const tile = state.tiles[t];
      if (tile.num === num && tile.res !== 'desert') {
        state.players[k.pid].res[tile.res] += k.lvl;
        gained[k.pid] = (gained[k.pid] || 0) + k.lvl;
      }
    }
  });
  const who = Object.keys(gained).map((pid) => `${ctx.name(pid)} +${gained[pid]}`);
  log(state, `Rolled ${num}. ${who.length ? who.join(', ') : 'Nobody collects.'}`);
  state.tradeGive = null;
  startTurn(state, ctx);
}
function finishByPoints(state, ctx, why) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = points(state, p.id);
  const top = Math.max(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === top).map((p) => p.id);
  state.over = { winners, scores, summary: `${why} ${fmtList(winners.map((w) => ctx.name(w)))} ${winners.length > 1 ? 'lead' : 'leads'} with ${top} points.` };
}
function checkWin(state, pid, ctx) {
  if (points(state, pid) >= WIN_PTS) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = points(state, p.id);
    state.over = { winners: [pid], scores, summary: `${ctx.name(pid)} reached ${WIN_PTS} points first.` };
    return true;
  }
  return false;
}
function endTurn(state, ctx) {
  state.turnCount++;
  if (state.turnCount >= TURN_CAP) { finishByPoints(state, ctx, 'The season is over.'); return; }
  state.turn = (state.turn + 1) % ctx.players.length;
  beginTurn(state, ctx);
}
// What a player is short of for their cheapest sensible build.
function needs(state, pid) {
  const me = state.players[pid];
  let cost = null;
  if (legalCorners(state, pid, false).length) cost = CAMP_COST;
  else if (state.camps.some((k) => k && k.pid === pid && k.lvl === 1)) cost = TOWN_COST;
  if (!cost) return null;
  const need = {};
  for (const r of RES) need[r] = Math.max(0, (cost[r] || 0) - me.res[r]);
  return { cost, need };
}
function bestCorner(state, legal, ctx) {
  const top = Math.max(...legal.map((c) => production(state, c)));
  return ctx.rng.pick(legal.filter((c) => production(state, c) === top));
}

export default {
  id: 'islandsettlers',
  name: 'Island Settlers',
  emoji: '🏝️',
  category: 'board',
  players: [3, 4],
  bots: true,
  minutes: 30,
  blurb: 'Claim corners of a resource island, collect on the dice, build camps and towns to 8 points.',
  howTo: [
    'The island is a 5x5 grid of tiles; each tile has a resource and a number. Camps sit on the corners between tiles.',
    'Setup: in snake order everyone places two camps on free corners (never right next to another camp). Your second camp pays out its tiles once.',
    'Each turn the dice roll automatically (a 7 is re-rolled). Every camp touching a tile with that number collects one of its resource; a town collects two.',
    'Build a camp for 1 wood, 1 brick, 1 wheat, 1 sheep on a free corner two steps from one of your camps and not next to any camp. Upgrade a camp to a town for 2 wheat and 3 ore.',
    'Trade four of one resource to the bank for one of another. Camps are worth 1 point, towns 2. First to 8 points wins.',
  ],

  setup(ctx) {
    const kinds = ctx.rng.shuffle([...Array(5).fill('wood'), ...Array(4).fill('brick'), ...Array(5).fill('wheat'), ...Array(5).fill('sheep'), ...Array(4).fill('ore'), 'desert', 'desert']);
    const nums = ctx.rng.shuffle([2, 3, 3, 4, 4, 5, 5, 6, 6, 8, 8, 9, 9, 10, 10, 11, 11, 12, 4, 5, 6, 8, 9]);
    let ni = 0;
    const tiles = kinds.map((res) => ({ res, num: res === 'desert' ? 0 : nums[ni++] }));
    const players = {};
    for (const p of ctx.players) players[p.id] = { res: { wood: 0, brick: 0, wheat: 0, sheep: 0, ore: 0 } };
    const ids = ctx.players.map((p) => p.id);
    return {
      tiles, camps: Array(CN * CN).fill(null), players,
      phase: 'setup', order: [...ids, ...ids.slice().reverse()], setupIdx: 0,
      turn: 0, roll: null, turnCount: 0, tradeGive: null, log: [],
      turnStart: ctx.now, deadline: ctx.now + TURN_MS,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (currentPid(state, ctx) !== pid) return;
    const me = state.players[pid];
    if (!me) return;
    if (state.phase === 'setup') {
      if (action.t !== 'camp') return;
      const c = Number(action.c);
      if (!Number.isInteger(c) || !legalCorners(state, pid, true).includes(c)) return;
      state.camps[c] = { pid, lvl: 1 };
      if (state.setupIdx >= ctx.players.length) {
        for (const t of cornerTiles(c)) { const r = state.tiles[t].res; if (r !== 'desert') me.res[r]++; }
      }
      state.setupIdx++;
      if (state.setupIdx >= state.order.length) { state.phase = 'build'; state.turn = 0; beginTurn(state, ctx); }
      else startTurn(state, ctx);
      return;
    }
    switch (action.t) {
      case 'camp': {
        const c = Number(action.c);
        if (!Number.isInteger(c) || !canAfford(me.res, CAMP_COST)) return;
        if (!legalCorners(state, pid, false).includes(c)) return;
        pay(me.res, CAMP_COST);
        state.camps[c] = { pid, lvl: 1 };
        state.tradeGive = null;
        log(state, `${ctx.name(pid)} built a camp at ${cornerName(c)}.`);
        checkWin(state, pid, ctx);
        return;
      }
      case 'town': {
        const c = Number(action.c);
        if (!Number.isInteger(c) || c < 0 || c >= CN * CN) return;
        const k = state.camps[c];
        if (!k || k.pid !== pid || k.lvl !== 1 || !canAfford(me.res, TOWN_COST)) return;
        pay(me.res, TOWN_COST);
        k.lvl = 2;
        state.tradeGive = null;
        log(state, `${ctx.name(pid)} raised a town at ${cornerName(c)}.`);
        checkWin(state, pid, ctx);
        return;
      }
      case 'give': {
        const r = String(action.r);
        if (!RES.includes(r) || me.res[r] < 4) return;
        state.tradeGive = r;
        return;
      }
      case 'get': {
        const r = String(action.r);
        const g = state.tradeGive;
        if (!g || !RES.includes(r) || r === g || me.res[g] < 4) return;
        me.res[g] -= 4; me.res[r] += 1;
        state.tradeGive = null;
        return;
      }
      case 'cancel': state.tradeGive = null; return;
      case 'end': endTurn(state, ctx); return;
      default: return;
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const pid = currentPid(state, ctx);
    if (pid && afkDue(state, pid, ctx)) {
      const a = this.bot(state, pid, ctx);
      if (a) this.act(state, pid, a, ctx);
    }
  },

  bot(state, pid, ctx) {
    if (state.over || currentPid(state, ctx) !== pid) return null;
    if (state.phase === 'setup') {
      const legal = legalCorners(state, pid, true);
      return legal.length ? { t: 'camp', c: bestCorner(state, legal, ctx) } : null;
    }
    const me = state.players[pid];
    const plan = needs(state, pid);
    if (state.tradeGive) {
      const want = plan ? RES.filter((r) => plan.need[r] > 0 && r !== state.tradeGive) : [];
      if (!want.length) return { t: 'cancel' };
      return { t: 'get', r: maxBy(want, (r) => plan.need[r]) };
    }
    if (canAfford(me.res, TOWN_COST)) {
      const mine = state.camps.map((k, i) => (k && k.pid === pid && k.lvl === 1 ? i : -1)).filter((i) => i >= 0);
      if (mine.length) return { t: 'town', c: maxBy(mine, (c) => production(state, c)) };
    }
    if (canAfford(me.res, CAMP_COST)) {
      const legal = legalCorners(state, pid, false);
      if (legal.length) return { t: 'camp', c: bestCorner(state, legal, ctx) };
    }
    if (plan && RES.some((r) => plan.need[r] > 0)) {
      const give = RES.find((r) => me.res[r] - (plan.cost[r] || 0) >= 4);
      if (give) return { t: 'give', r: give };
    }
    return { t: 'end' };
  },

  board(state, ctx) {
    const cur = currentPid(state, ctx);
    const num = state.roll ? state.roll[0] + state.roll[1] : 0;
    const tiles = state.tiles.map((t) => ({ emoji: EMOJI[t.res], label: t.num ? String(t.num) : '', bg: t.res === 'desert' ? '#3b3320' : '#1f2b45', outline: !!(num && t.num === num) }));
    const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: points(state, p.id), note: `${totalCards(state.players[p.id].res)} cards`, highlight: p.id === cur }));
    const campLines = ctx.players.map((p) => {
      const mine = state.camps.map((k, i) => (k && k.pid === p.id ? (k.lvl === 2 ? '🏠' : '⛺') + cornerName(i) : null)).filter(Boolean);
      return V.text(`${p.name}: ${mine.join('  ') || '—'}`, { size: 'sm', color: p.color });
    });
    return V.col([
      V.row([
        V.badge(state.phase === 'setup' ? 'Setup: placing camps' : `Turn ${state.turnCount + 1} of ${TURN_CAP}`),
        state.roll ? V.dice(state.roll) : null,
        V.timer(state.deadline),
      ], { center: true, wrap: true }),
      V.text(state.phase === 'setup' ? `${ctx.name(cur)} is placing a camp` : `${ctx.name(cur)} is building`, { size: 'lg', center: true }),
      V.grid(N, tiles, { size: 'lg', gap: 6, maxWidth: 560 }),
      V.col(campLines, { gap: 2 }),
      V.scores(rows),
      state.log.length ? V.text(state.log[state.log.length - 1], { muted: true, center: true, size: 'sm' }) : null,
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = currentPid(state, ctx);
    const me = state.players[pid];
    const myTurn = cur === pid;
    const myColor = ctx.color(pid);
    const resRow = V.row(RES.map((r) => V.badge(`${EMOJI[r]} ${me.res[r]}`, me.res[r] ? undefined : 'gray')), { center: true, wrap: true });
    const num = state.roll ? state.roll[0] + state.roll[1] : 0;
    const tileGrid = V.grid(N, state.tiles.map((t) => ({ emoji: EMOJI[t.res], label: t.num ? String(t.num) : '', bg: t.res === 'desert' ? '#3b3320' : '#1f2b45', outline: !!(num && t.num === num) })), { size: 'sm', gap: 3 });
    const items = [];
    const head = (text) => V.row([V.text(text, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true });

    if (state.phase === 'setup') {
      const n = state.setupIdx < ctx.players.length ? 'first' : 'second';
      items.push(head(myTurn ? `Your turn: place your ${n} camp` : `Waiting for ${ctx.name(cur)} to place a camp…`));
      items.push(V.text(`You have ${points(state, pid)} point${points(state, pid) === 1 ? '' : 's'}`, { muted: true, center: true, size: 'sm' }));
      items.push(tileGrid);
      const legal = new Set(myTurn ? legalCorners(state, pid, true) : []);
      items.push(cornerGrid(state, ctx, pid, legal, new Set(), myColor));
      return V.col(items, { center: true });
    }

    if (!myTurn) {
      items.push(head(`Waiting for ${ctx.name(cur)}…`));
      items.push(V.text(`${points(state, pid)} points · your resources`, { muted: true, center: true, size: 'sm' }));
      items.push(resRow);
      items.push(tileGrid);
      items.push(cornerGrid(state, ctx, pid, new Set(), new Set(), myColor));
      return V.col(items, { center: true });
    }

    const campOk = canAfford(me.res, CAMP_COST);
    const townOk = canAfford(me.res, TOWN_COST);
    const legal = new Set(campOk ? legalCorners(state, pid, false) : []);
    const upgradable = new Set(townOk ? state.camps.map((k, i) => (k && k.pid === pid && k.lvl === 1 ? i : -1)).filter((i) => i >= 0) : []);
    let hint = 'Your turn: build, trade or end your turn';
    if (state.tradeGive) hint = `Trading 4 ${EMOJI[state.tradeGive]} — pick what you get`;
    else if (legal.size && upgradable.size) hint = 'Your turn: tap a corner to build a camp or a camp to upgrade';
    else if (legal.size) hint = 'Your turn: tap a highlighted corner to build a camp';
    else if (upgradable.size) hint = 'Your turn: tap one of your camps to raise a town';
    items.push(head(hint));
    items.push(V.text(`You have ${points(state, pid)} points · camp ${costText(CAMP_COST)} · town ${costText(TOWN_COST)}`, { muted: true, center: true, size: 'sm' }));
    items.push(resRow);
    items.push(tileGrid);
    items.push(cornerGrid(state, ctx, pid, legal, upgradable, myColor));
    if (state.tradeGive) {
      items.push(V.row([
        ...RES.filter((r) => r !== state.tradeGive).map((r) => V.button(`Get ${EMOJI[r]}`, { t: 'get', r }, { small: true })),
        V.button('Cancel', { t: 'cancel' }, { variant: 'ghost', small: true }),
      ], { center: true, wrap: true }));
    } else {
      const giveable = RES.filter((r) => me.res[r] >= 4);
      if (giveable.length) items.push(V.row(giveable.map((r) => V.button(`Trade 4 ${EMOJI[r]}`, { t: 'give', r }, { small: true })), { center: true, wrap: true }));
    }
    items.push(V.button('End turn', { t: 'end' }, { variant: 'primary', wide: true }));
    return V.col(items, { center: true });
  },
};

function cornerGrid(state, ctx, pid, legal, upgradable, myColor) {
  const cells = [];
  for (let c = 0; c < CN * CN; c++) {
    const k = state.camps[c];
    if (k) {
      cells.push({ label: (k.lvl === 2 ? '🏠' : '⛺') + cornerName(c), bg: ctx.color(k.pid), textColor: '#0b0f1a', action: upgradable.has(c) ? { t: 'town', c } : undefined, outline: upgradable.has(c) });
    } else if (legal.has(c)) {
      cells.push({ label: cornerName(c), action: { t: 'camp', c }, color: myColor, outline: true });
    } else {
      cells.push({ label: '·', dim: true });
    }
  }
  return V.grid(CN, cells, { size: 'sm', gap: 3 });
}
