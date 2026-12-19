import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const TURN_MS = 45000;
const MAX_ROLLS = 3;
const UPPER_BONUS_AT = 63;
const UPPER_BONUS = 35;

// Category definitions: id, label, scorer(dice) -> points
const UPPER = [1, 2, 3, 4, 5, 6].map((n) => ({
  id: 'n' + n, label: ['Ones', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes'][n - 1], upper: true,
  score: (d) => d.filter((x) => x === n).length * n,
}));
const LOWER = [
  { id: 'three', label: 'Three of a kind', score: (d) => (maxCount(d) >= 3 ? total(d) : 0) },
  { id: 'four', label: 'Four of a kind', score: (d) => (maxCount(d) >= 4 ? total(d) : 0) },
  { id: 'full', label: 'Full house', score: (d) => { const c = counts(d).filter(Boolean).sort(); return (c.length === 2 && c[0] === 2 && c[1] === 3) || maxCount(d) === 5 ? 25 : 0; } },
  { id: 'small', label: 'Small straight', score: (d) => (hasRun(d, 4) ? 30 : 0) },
  { id: 'large', label: 'Large straight', score: (d) => (hasRun(d, 5) ? 40 : 0) },
  { id: 'five', label: 'Five of a kind', score: (d) => (maxCount(d) === 5 ? 50 : 0) },
  { id: 'chance', label: 'Chance', score: (d) => total(d) },
];
const CATS = [...UPPER, ...LOWER];
const CAT_BY_ID = Object.fromEntries(CATS.map((c) => [c.id, c]));
const ROUNDS = CATS.length;

function total(d) { return d.reduce((a, b) => a + b, 0); }
function counts(d) { const c = [0, 0, 0, 0, 0, 0, 0]; for (const x of d) c[x]++; return c; }
function maxCount(d) { return Math.max(...counts(d)); }
function hasRun(d, len) {
  const set = new Set(d);
  for (let start = 1; start + len - 1 <= 6; start++) {
    let ok = true;
    for (let k = 0; k < len; k++) if (!set.has(start + k)) { ok = false; break; }
    if (ok) return true;
  }
  return false;
}
function upperSum(sheet) { return UPPER.reduce((a, c) => a + (sheet[c.id] || 0), 0); }
function sheetTotal(sheet) {
  const up = upperSum(sheet);
  return CATS.reduce((a, c) => a + (sheet[c.id] || 0), 0) + (up >= UPPER_BONUS_AT ? UPPER_BONUS : 0);
}
function openCats(sheet) { return CATS.filter((c) => sheet[c.id] == null); }
function bestCat(sheet, dice) {
  let best = null, bestV = -1;
  for (const c of openCats(sheet)) {
    let v = c.score(dice);
    // Small tiebreak nudge: prefer not to burn a high lower category for 0.
    if (v === 0 && (c.id === 'five' || c.id === 'large' || c.id === 'small' || c.id === 'full')) v = -0.5;
    if (c.upper && v > 0 && upperSum(sheet) < UPPER_BONUS_AT) v += 0.25; // upper counts toward the bonus
    if (v > bestV) { bestV = v; best = c; }
  }
  return best;
}

export default {
  id: 'fivedice',
  name: 'Five Dice',
  emoji: '🎲',
  category: 'dice',
  players: [1, 8],
  bots: true,
  minutes: 15,
  blurb: 'Roll five dice up to three times, then fill one of thirteen boxes. Best sheet wins.',
  howTo: [
    'Each turn the dice are rolled for you. Tap any dice to hold them, then roll up to two more times.',
    'Pick a category for your dice: Ones to Sixes score the matching faces; three/four of a kind score the total; full house 25, small straight 30, large straight 40, five of a kind 50, chance scores the total.',
    `Score ${UPPER_BONUS_AT} or more in Ones to Sixes and you earn a ${UPPER_BONUS} point bonus.`,
    'Every category must be used once (a zero is allowed). After 13 turns each the highest total wins.',
  ],

  setup(ctx) {
    const sheets = {};
    for (const p of ctx.players) sheets[p.id] = {};
    const state = { sheets, turn: 0, round: 1, dice: [1, 1, 1, 1, 1], held: [false, false, false, false, false], rolls: 0, deadline: ctx.now + TURN_MS, last: '' };
    rollDice(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over) return;
    const cur = ctx.players[state.turn];
    if (!cur || cur.id !== pid) return;
    if (action.t === 'hold') {
      const i = Number(action.index);
      if (!Number.isInteger(i) || i < 0 || i > 4) return;
      if (state.rolls >= MAX_ROLLS) return;
      state.held[i] = !state.held[i];
      return;
    }
    if (action.t === 'roll') {
      if (state.rolls >= MAX_ROLLS) return;
      if (state.held.every(Boolean)) return;
      rollDice(state, ctx);
      state.deadline = ctx.now + TURN_MS;
      return;
    }
    if (action.t === 'pick') {
      const cat = CAT_BY_ID[String(action.cat)];
      if (!cat) return;
      const sheet = state.sheets[pid];
      if (sheet[cat.id] != null) return;
      scoreCat(state, pid, cat, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    const cur = ctx.players[state.turn];
    if (!cur) return;
    const gone = !cur.bot && cur.connected === false;
    if (!gone && ctx.now < state.deadline) return;
    const cat = bestCat(state.sheets[cur.id], state.dice);
    if (cat) scoreCat(state, cur.id, cat, ctx);
  },

  bot(state, pid, ctx) {
    if (state.over) return null;
    const cur = ctx.players[state.turn];
    if (!cur || cur.id !== pid) return null;
    const sheet = state.sheets[pid];
    const best = bestCat(sheet, state.dice);
    if (!best) return null;
    if (state.rolls >= MAX_ROLLS || best.score(state.dice) >= 40) return { t: 'pick', cat: best.id };
    // Hold everything matching the most common face (prefer higher faces on ties), then roll.
    const c = counts(state.dice);
    let face = 6;
    for (let f = 6; f >= 1; f--) if (c[f] > c[face]) face = f;
    const want = state.dice.map((d) => d === face);
    // Once we hold a straight-shaped hand, keep the straight instead.
    if (hasRun(state.dice, 4) && !hasRun(state.dice, 5) && sheet.large == null) {
      const seen = new Set();
      state.dice.forEach((d, i) => { want[i] = !seen.has(d); seen.add(d); });
    }
    for (let i = 0; i < 5; i++) if (state.held[i] !== want[i]) return { t: 'hold', index: i };
    if (want.every(Boolean)) return { t: 'pick', cat: best.id };
    return { t: 'roll' };
  },

  board(state, ctx) {
    const cur = ctx.players[state.turn];
    const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: sheetTotal(state.sheets[p.id]), highlight: p.id === cur.id, note: p.connected === false && !p.bot ? 'away' : '' }));
    const cols = ctx.players.length + 1;
    const cells = [{ label: 'Round ' + state.round + '/' + ROUNDS, dim: true }];
    for (const p of ctx.players) cells.push({ label: p.name, color: p.color, bg: p.id === cur.id ? '#2a3550' : undefined });
    const pushRow = (label, fn, dim) => {
      cells.push({ label, dim: true });
      for (const p of ctx.players) { const v = fn(state.sheets[p.id]); cells.push({ label: v == null ? '·' : String(v), dim: dim || v == null }); }
    };
    for (const c of UPPER) pushRow(c.label, (s) => s[c.id]);
    pushRow('Bonus', (s) => (upperSum(s) >= UPPER_BONUS_AT ? UPPER_BONUS : (openCats(s).some((c) => c.upper) ? null : 0)));
    for (const c of LOWER) pushRow(c.label, (s) => s[c.id]);
    pushRow('Total', (s) => sheetTotal(s));
    return V.col([
      V.row([V.players([{ name: cur.name, color: cur.color }]), V.text(`${cur.name} is rolling (${state.rolls} of ${MAX_ROLLS})`, { size: 'lg' }), V.timer(state.deadline)], { center: true, wrap: true }),
      V.dice(state.dice, { held: state.held }),
      state.last ? V.text(state.last, { muted: true, center: true, size: 'sm' }) : null,
      V.grid(cols, cells, { size: 'sm', gap: 2 }),
      V.scores(rows.sort((a, b) => b.score - a.score)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = ctx.players[state.turn];
    const mine = cur.id === pid;
    const sheet = state.sheets[pid];
    const items = [
      V.row([V.timer(state.deadline), V.badge(`Round ${state.round}/${ROUNDS}`, 'gray'), V.badge(`You: ${sheetTotal(sheet)}`, 'gray')], { center: true, wrap: true }),
    ];
    if (!mine) {
      items.push(V.text(`Waiting for ${cur.name}…`, { size: 'lg', center: true }));
      items.push(V.dice(state.dice, { held: state.held }));
      items.push(V.hr());
      items.push(V.text('Your sheet', { muted: true, size: 'sm' }));
      items.push(V.grid(2, CATS.map((c) => ({ label: `${c.label}: ${sheet[c.id] == null ? '—' : sheet[c.id]}`, dim: sheet[c.id] == null })), { size: 'sm', gap: 4 }));
      return V.col(items, { center: true });
    }
    const canRoll = state.rolls < MAX_ROLLS && !state.held.every(Boolean);
    items.push(V.text(canRoll ? 'Your turn: tap dice to hold, roll again, or pick a box' : 'Your turn: pick a box to score', { size: 'lg', center: true, bold: true }));
    items.push(V.dice(state.dice, { held: state.held, action: { t: 'hold' } }));
    items.push(V.button(canRoll ? `🎲 Roll again (${MAX_ROLLS - state.rolls} left)` : 'No rolls left', { t: 'roll' }, { variant: 'primary', wide: true, disabled: !canRoll }));
    const up = upperSum(sheet);
    items.push(V.text(`Upper section ${up}/${UPPER_BONUS_AT} for the bonus`, { muted: true, size: 'sm', center: true }));
    items.push(V.grid(2, CATS.map((c) => {
      const used = sheet[c.id] != null;
      const v = c.score(state.dice);
      return { label: used ? `${c.label}: ${sheet[c.id]}` : `${c.label}  +${v}`, action: used ? undefined : { t: 'pick', cat: c.id }, disabled: used, dim: used, color: !used && v > 0 ? ctx.color(pid) : undefined };
    }), { size: 'sm', gap: 4 }));
    return V.col(items, { center: true });
  },
};

function rollDice(state, ctx) {
  for (let i = 0; i < 5; i++) if (!state.held[i]) state.dice[i] = 1 + ctx.rng.int(6);
  state.rolls++;
}

function scoreCat(state, pid, cat, ctx) {
  const pts = cat.score(state.dice);
  state.sheets[pid][cat.id] = pts;
  state.last = `${ctx.name(pid)} scored ${pts} in ${cat.label}`;
  // next player
  const n = ctx.players.length;
  state.turn = (state.turn + 1) % n;
  if (state.turn === 0) state.round++;
  if (state.round > ROUNDS) { finish(state, ctx); return; }
  state.held = [false, false, false, false, false];
  state.rolls = 0;
  rollDice(state, ctx);
  state.deadline = ctx.now + TURN_MS;
}

function finish(state, ctx) {
  const scores = {};
  for (const p of ctx.players) scores[p.id] = sheetTotal(state.sheets[p.id]);
  const winners = winnersByScore(scores);
  const top = scores[winners[0]];
  state.over = {
    winners, scores,
    summary: winners.length === 1 ? `${ctx.name(winners[0])} finished with ${top} points.` : `${fmtList(winners.map((w) => ctx.name(w)))} tied on ${top}.`,
  };
}
