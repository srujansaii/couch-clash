import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

// Tile Runs: a rummy-style tile game. 104 numbered tiles (1-13 in four colours,
// two of each) plus two wild tiles. Make sets and runs, empty your hand first.
const TURN_MS = 120000;
const DC_MS = 45000;
const MAX_TURNS = 300;
const HAND_SIZE = 14;
const FIRST_MELD = 30;
const WILD_VALUE = 30;
const COLORS = [
  { name: 'red', dot: '🔴', bg: 'red' },
  { name: 'blue', dot: '🔵', bg: 'blue' },
  { name: 'yellow', dot: '🟡', bg: 'yellow' },
  { name: 'green', dot: '🟢', bg: 'green' },
];
const WILD_IDS = [104, 105];

function tileOf(id) {
  if (id >= 104) return { id, wild: true, n: 0, c: -1 };
  const c = Math.floor(id / 26), rest = id % 26;
  return { id, wild: false, n: Math.floor(rest / 2) + 1, c };
}
const tileText = (id) => { const t = tileOf(id); return t.wild ? '⭐' : `${COLORS[t.c].dot}${t.n}`; };
const groupText = (ids) => ids.map(tileText).join(' ');
const handValue = (ids) => ids.reduce((a, id) => { const t = tileOf(id); return a + (t.wild ? WILD_VALUE : t.n); }, 0);
const sortIds = (ids) => ids.slice().sort((a, b) => { const x = tileOf(a), y = tileOf(b); return (x.c - y.c) || (x.n - y.n) || (a - b); });

// Value of a valid group (sum of represented numbers) or null if invalid.
function groupValue(ids) {
  if (!Array.isArray(ids) || ids.length < 3) return null;
  const tiles = ids.map(tileOf);
  const real = tiles.filter((t) => !t.wild);
  const wilds = tiles.length - real.length;
  if (!real.length) return null;
  let best = null;
  // set: same number, different colours, at most 4
  if (tiles.length <= 4 && real.every((t) => t.n === real[0].n) && new Set(real.map((t) => t.c)).size === real.length) {
    best = real[0].n * tiles.length;
  }
  // run: same colour, distinct consecutive numbers (wilds fill gaps)
  if (tiles.length <= 13 && real.every((t) => t.c === real[0].c) && new Set(real.map((t) => t.n)).size === real.length) {
    const nums = real.map((t) => t.n);
    const lo0 = Math.max(1, Math.max(...nums) - tiles.length + 1);
    const hi0 = Math.min(Math.min(...nums), 14 - tiles.length);
    if (lo0 <= hi0) {
      const lo = hi0; // highest placement scores most
      const v = tiles.length * lo + (tiles.length * (tiles.length - 1)) / 2;
      if (best == null || v > best) best = v;
    }
  }
  void wilds;
  return best;
}

const cur = (state, ctx) => ctx.players[state.turn].id;
function log(state, text) { state.log.push(text); if (state.log.length > 5) state.log.shift(); }
function setDeadlines(state, ctx) { state.deadline = ctx.now + TURN_MS; state.dcDeadline = ctx.now + DC_MS; }
function snapshot(state, pid) { state.snap = { hand: state.hands[pid].slice(), table: state.table.map((g) => g.slice()) }; }
function revert(state, pid) { state.hands[pid] = state.snap.hand.slice(); state.table = state.snap.table.map((g) => g.slice()); state.sel[pid] = []; state.selGroup[pid] = null; }
const playedCount = (state, pid) => state.snap.hand.length - state.hands[pid].length;

function finishLowest(state, ctx, why) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = handValue(state.hands[p.id]);
  const low = Math.min(...Object.values(scores));
  const winners = ctx.players.filter((p) => scores[p.id] === low).map((p) => p.id);
  // report as "points against", lower is better: show as negative so the room sorts sensibly
  const shown = {}; for (const p of ctx.players) shown[p.id] = -scores[p.id];
  state.over = { winners, scores: shown, summary: `${why} ${fmtList(winners.map((w) => ctx.name(w)))} ${winners.length > 1 ? 'have' : 'has'} the lowest hand (${low}).` };
}
function nextTurn(state, ctx) {
  if (state.over) return;
  state.turns++;
  if (state.turns >= MAX_TURNS) return finishLowest(state, ctx, 'Turn limit reached.');
  state.turn = (state.turn + 1) % ctx.players.length;
  const pid = cur(state, ctx);
  state.sel[pid] = []; state.selGroup[pid] = null;
  snapshot(state, pid);
  setDeadlines(state, ctx);
}
function drawAndPass(state, ctx, pid, why) {
  if (!state.pool.length) return finishLowest(state, ctx, 'The pool is empty.');
  state.hands[pid].push(state.pool.pop());
  log(state, `${ctx.name(pid)} ${why}draws a tile.`);
  nextTurn(state, ctx);
}
function validIds(state, pid, raw) {
  const src = Array.isArray(raw) ? raw : state.sel[pid];
  if (!Array.isArray(src) || !src.length) return null;
  const ids = [...new Set(src.map(Number))];
  if (ids.some((id) => !Number.isInteger(id) || !state.hands[pid].includes(id))) return null;
  return ids;
}
function endTurn(state, ctx, pid) {
  const played = playedCount(state, pid);
  const allValid = state.table.every((g) => groupValue(g) != null);
  let ok = played > 0 && allValid;
  if (ok && !state.melded[pid]) {
    const newGroups = state.table.slice(state.snap.table.length);
    const oldUntouched = state.snap.table.every((g, i) => state.table[i] && state.table[i].length === g.length);
    const total = newGroups.reduce((a, g) => a + (groupValue(g) || 0), 0);
    ok = oldUntouched && total >= FIRST_MELD;
    if (ok) log(state, `${ctx.name(pid)} opens with ${total} points.`);
  }
  if (!ok) { revert(state, pid); return drawAndPass(state, ctx, pid, 'cannot play and '); }
  state.melded[pid] = true;
  state.sel[pid] = []; state.selGroup[pid] = null;
  if (!state.hands[pid].length) {
    const scores = {}; for (const p of ctx.players) scores[p.id] = -handValue(state.hands[p.id]);
    state.over = { winners: [pid], scores, summary: `${ctx.name(pid)} emptied their rack!` };
    return;
  }
  log(state, `${ctx.name(pid)} plays ${played} tile${played === 1 ? '' : 's'}.`);
  nextTurn(state, ctx);
}

// Greedy: disjoint runs then sets from a hand (ignores wilds).
function findGroups(hand) {
  const used = new Set();
  const out = [];
  const tiles = hand.map(tileOf).filter((t) => !t.wild);
  for (let c = 0; c < 4; c++) {
    const byN = new Map();
    for (const t of tiles) if (t.c === c && !byN.has(t.n)) byN.set(t.n, t.id);
    const nums = [...byN.keys()].sort((a, b) => a - b);
    let run = [];
    const flush = () => { if (run.length >= 3) { out.push(run.map((n) => byN.get(n))); run.forEach((n) => used.add(byN.get(n))); } run = []; };
    for (const n of nums) { if (run.length && n !== run[run.length - 1] + 1) flush(); run.push(n); }
    flush();
  }
  for (let n = 1; n <= 13; n++) {
    const byC = new Map();
    for (const t of tiles) if (t.n === n && !used.has(t.id) && !byC.has(t.c)) byC.set(t.c, t.id);
    if (byC.size >= 3) { const ids = [...byC.values()]; out.push(ids); ids.forEach((id) => used.add(id)); }
  }
  return out;
}
function findAdd(state, hand) {
  for (const id of hand) for (let g = 0; g < state.table.length; g++) if (groupValue([...state.table[g], id]) != null) return { g, id };
  return null;
}
function botAction(state, pid, ctx) {
  if (state.over || cur(state, ctx) !== pid) return null;
  const hand = state.hands[pid];
  const played = playedCount(state, pid);
  const groups = findGroups(hand);
  if (!state.melded[pid]) {
    const laid = state.table.slice(state.snap.table.length).reduce((a, g) => a + (groupValue(g) || 0), 0);
    const total = laid + groups.reduce((a, g) => a + (groupValue(g) || 0), 0);
    if (groups.length && total >= FIRST_MELD) return { t: 'lay', ids: groups[0] };
    if (played > 0 && laid >= FIRST_MELD) return { t: 'end' };
    if (played > 0) return { t: 'undo' };
    return { t: 'draw' };
  }
  if (groups.length) return { t: 'lay', ids: groups[0] };
  const add = findAdd(state, hand);
  if (add) return { t: 'add', g: add.g, ids: [add.id] };
  if (played > 0) return { t: 'end' };
  return { t: 'draw' };
}

const game = {
  id: 'tileruns',
  name: 'Tile Runs',
  emoji: '🀄',
  category: 'board',
  players: [2, 4],
  bots: true,
  minutes: 20,
  blurb: 'Lay sets and runs of numbered tiles. First to empty their rack wins.',
  howTo: [
    'Everyone starts with 14 tiles. A set is 3 or 4 tiles of the same number in different colours; a run is 3 or more consecutive numbers in one colour. Stars are wild.',
    'Your first play must be new groups worth 30 or more in total. After that you can also add tiles to any group on the table.',
    'On your turn: tap tiles, then "Lay group" to start a new group, or tap a table group and "Add selected". "Undo" takes everything back.',
    '"End turn" checks your play. If you played nothing valid you draw a tile instead. Or just "Draw" to skip.',
    'First to empty their rack wins. If the pool runs out, the lowest hand total wins.',
  ],

  setup(ctx) {
    const pool = ctx.rng.shuffle([...Array.from({ length: 104 }, (_, i) => i), ...WILD_IDS]);
    const s = { hands: {}, table: [], pool, turn: 0, melded: {}, sel: {}, selGroup: {}, snap: null, turns: 0, log: [], deadline: 0, dcDeadline: 0 };
    for (const p of ctx.players) { s.hands[p.id] = pool.splice(0, HAND_SIZE); s.melded[p.id] = false; s.sel[p.id] = []; s.selGroup[p.id] = null; }
    snapshot(s, cur(s, ctx));
    setDeadlines(s, ctx);
    return s;
  },
  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    if (!state.hands[pid]) return;
    if (action.t === 'tile') {
      const id = Number(action.id);
      if (!state.hands[pid].includes(id)) return;
      const sel = state.sel[pid];
      const k = sel.indexOf(id);
      if (k >= 0) sel.splice(k, 1); else sel.push(id);
      return;
    }
    if (action.t === 'group') {
      const g = Number(action.g);
      if (!Number.isInteger(g) || g < 0 || g >= state.table.length) return;
      state.selGroup[pid] = state.selGroup[pid] === g ? null : g;
      return;
    }
    if (cur(state, ctx) !== pid) return;
    switch (action.t) {
      case 'lay': {
        const ids = validIds(state, pid, action.ids);
        if (!ids || groupValue(ids) == null) return;
        state.hands[pid] = state.hands[pid].filter((id) => !ids.includes(id));
        state.table.push(sortIds(ids));
        state.sel[pid] = [];
        return;
      }
      case 'add': {
        if (!state.melded[pid]) return;
        const g = action.g != null ? Number(action.g) : state.selGroup[pid];
        if (!Number.isInteger(g) || g < 0 || g >= state.table.length) return;
        const ids = validIds(state, pid, action.ids);
        if (!ids) return;
        const merged = [...state.table[g], ...ids];
        if (groupValue(merged) == null) return;
        state.hands[pid] = state.hands[pid].filter((id) => !ids.includes(id));
        state.table[g] = sortIds(merged);
        state.sel[pid] = [];
        return;
      }
      case 'undo': revert(state, pid); return;
      case 'end': endTurn(state, ctx, pid); return;
      case 'draw':
        if (playedCount(state, pid) > 0) return;
        drawAndPass(state, ctx, pid, '');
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
      for (let k = 0; k < 20 && !state.over && state.turns === before; k++) {
        const a = botAction(state, pid, ctx);
        if (!a) break;
        game.act(state, pid, a, ctx);
      }
      if (!state.over && state.turns === before) drawAndPass(state, ctx, pid, 'ran out of time and ');
      if (!state.over) setDeadlines(state, ctx);
    }
  },
  bot(state, pid, ctx) { return botAction(state, pid, ctx); },

  board(state, ctx) {
    const turnPid = cur(state, ctx);
    return V.col([
      V.row([V.text(`${ctx.name(turnPid)}'s turn`, { size: 'lg' }), V.badge(`${state.pool.length} in the pool`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }),
      V.players(ctx.players.map((p) => ({ name: `${p.name} · ${state.hands[p.id].length}`, color: p.color, status: state.melded[p.id] ? 'opened' : '', dim: p.connected === false }))),
      V.hr(),
      state.table.length ? V.col(state.table.map((g) => V.text(groupText(g), { size: 'lg' })), { gap: 6 }) : V.text('No groups on the table yet.', { muted: true, center: true }),
      V.hr(),
      V.text(state.log.length ? state.log[state.log.length - 1] : 'Make sets and runs!', { muted: true, center: true }),
    ], { center: true, gap: 8 });
  },

  phone(state, pid, ctx) {
    const turnPid = cur(state, ctx);
    const myTurn = turnPid === pid;
    const hand = sortIds(state.hands[pid]);
    const sel = state.sel[pid];
    const selG = state.selGroup[pid];
    const played = myTurn ? playedCount(state, pid) : 0;
    const items = [];
    if (myTurn) {
      items.push(V.text(played ? `Your turn: ${played} tile${played === 1 ? '' : 's'} laid. End turn or keep going.` : state.melded[pid] ? 'Your turn: lay groups, add to the table, or draw' : `Your turn: open with 30+ points in new groups, or draw`, { size: 'lg', center: true }));
    } else items.push(V.text(`Waiting for ${ctx.name(turnPid)}…`, { size: 'lg', center: true }));
    items.push(V.row([V.badge(`${hand.length} tiles`, ctx.color(pid)), V.badge(`hand value ${handValue(hand)}`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true }));
    if (myTurn) {
      items.push(V.row([
        V.button('Lay group', { t: 'lay' }, { variant: 'primary', small: true, disabled: sel.length < 3 || groupValue(sel) == null }),
        V.button('Add selected', { t: 'add' }, { variant: 'soft', small: true, disabled: !state.melded[pid] || selG == null || !sel.length }),
        V.button('Undo', { t: 'undo' }, { variant: 'ghost', small: true, disabled: !played }),
      ], { center: true, wrap: true, gap: 6 }));
      items.push(V.row([
        V.button('End turn', { t: 'end' }, { variant: 'primary', small: true, disabled: !played }),
        V.button('Draw & pass', { t: 'draw' }, { variant: 'soft', small: true, disabled: played > 0 }),
      ], { center: true, wrap: true, gap: 6 }));
    }
    items.push(V.text(state.table.length ? 'Table (tap a group to target it)' : 'Table is empty', { muted: true, size: 'sm' }));
    if (state.table.length) items.push(V.col(state.table.map((g, i) => V.button(groupText(g), { t: 'group', g: i }, { variant: selG === i ? 'primary' : 'ghost', small: true, wide: true })), { gap: 4 }));
    items.push(V.text('Your rack', { muted: true, size: 'sm' }));
    items.push(V.grid(7, hand.map((id) => {
      const t = tileOf(id);
      const on = sel.includes(id);
      return { label: t.wild ? '★' : String(t.n), bg: t.wild ? 'gray' : COLORS[t.c].bg, textColor: '#0b0f1a', outline: on, dim: sel.length > 0 && !on, action: { t: 'tile', id } };
    }), { size: 'sm', gap: 4 }));
    if (sel.length) items.push(V.text(`Selected: ${groupText(sortIds(sel))}${groupValue(sel) != null ? ` (valid, ${groupValue(sel)} pts)` : sel.length >= 3 ? ' (not a valid group)' : ''}`, { muted: true, size: 'sm', center: true }));
    return V.col(items, { gap: 8 });
  },
};

export default game;
