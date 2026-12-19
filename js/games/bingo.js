import { V } from '../core/view.js';

const CALL_MS = 4000;
const COLS = ['B', 'I', 'N', 'G', 'O'];
const FREE = 12;
const LINES = (() => {
  const out = [];
  for (let r = 0; r < 5; r++) out.push([0, 1, 2, 3, 4].map((c) => r * 5 + c));
  for (let c = 0; c < 5; c++) out.push([0, 1, 2, 3, 4].map((r) => r * 5 + c));
  out.push([0, 6, 12, 18, 24]);
  out.push([4, 8, 12, 16, 20]);
  return out;
})();

function makeCard(rng) {
  const card = [];
  for (let c = 0; c < 5; c++) {
    const pool = Array.from({ length: 15 }, (_, i) => c * 15 + i + 1);
    const picks = rng.shuffle(pool).slice(0, 5);
    for (let r = 0; r < 5; r++) card[r * 5 + c] = picks[r];
  }
  card[FREE] = 0;
  return card;
}
const hasLine = (daubs) => LINES.some((line) => line.every((i) => daubs[i]));
const winningLine = (daubs) => LINES.find((line) => line.every((i) => daubs[i])) || null;
const colOf = (n) => COLS[Math.floor((n - 1) / 15)];

export default {
  id: 'bingo',
  name: 'Bingo Blitz',
  emoji: '🎱',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 8,
  blurb: 'Fast-call bingo. Daub your card as the numbers fly and shout first.',
  howTo: [
    'Everyone gets a 5x5 card with a free centre. The TV calls a new number every 4 seconds.',
    'Tap a number on your card once it has been called to daub it. Uncalled numbers do nothing.',
    'Complete a row, column or diagonal and a BINGO! button appears. First to tap it wins.',
    'If all 75 numbers are called before anyone claims, it is a draw.',
  ],

  setup(ctx) {
    const cards = {}, daubs = {}, botDelay = {};
    for (const p of ctx.players) {
      cards[p.id] = makeCard(ctx.rng);
      daubs[p.id] = Array(25).fill(false);
      daubs[p.id][FREE] = true;
      if (p.bot) botDelay[p.id] = 1000 + ctx.rng.int(2000);
    }
    return { cards, daubs, botDelay, called: [], calledAt: {}, pool: ctx.rng.shuffle(Array.from({ length: 75 }, (_, i) => i + 1)), deadline: ctx.now + CALL_MS, winLine: null };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const card = state.cards[pid], daubs = state.daubs[pid];
    if (!card) return;
    if (action.t === 'daub') {
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= 25 || daubs[i]) return;
      if (!state.called.includes(card[i])) return;
      daubs[i] = true;
    } else if (action.t === 'bingo') {
      const line = winningLine(daubs);
      if (!line) return;
      state.winLine = line;
      const scores = {};
      for (const p of ctx.players) scores[p.id] = state.daubs[p.id].filter(Boolean).length - 1;
      state.over = { winners: [pid], scores, summary: `${ctx.name(pid)} shouted BINGO after ${state.called.length} numbers!` };
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now < state.deadline) return;
    if (!state.pool.length) {
      const scores = {};
      for (const p of ctx.players) scores[p.id] = state.daubs[p.id].filter(Boolean).length - 1;
      state.over = { winners: [], scores, summary: 'All 75 numbers were called and nobody claimed. It is a draw!' };
      return;
    }
    const n = state.pool.pop();
    state.called.push(n);
    state.calledAt[n] = ctx.now;
    state.deadline = ctx.now + CALL_MS;
  },

  bot(state, pid, ctx) {
    const card = state.cards[pid], daubs = state.daubs[pid];
    if (!card) return null;
    if (hasLine(daubs)) return { t: 'bingo' };
    const delay = state.botDelay[pid] || 1500;
    for (let i = 0; i < 25; i++) {
      if (daubs[i]) continue;
      const at = state.calledAt[card[i]];
      if (at != null && ctx.now - at >= delay) return { t: 'daub', i };
    }
    return null;
  },

  board(state, ctx) {
    const last = state.called[state.called.length - 1];
    const recent = state.called.slice(-5).reverse();
    const calledSet = new Set(state.called);
    const boardCells = Array.from({ length: 75 }, (_, k) => {
      const n = k + 1;
      return { label: String(n), bg: n === last ? '#feca57' : calledSet.has(n) ? '#54a0ff' : '#1f2b45', textColor: calledSet.has(n) ? '#0b0f1a' : '#ffffff', dim: !calledSet.has(n) };
    });
    return V.col([
      V.row([V.badge(`${state.called.length} of 75 called`), V.timer(state.deadline, { label: 'next number' })], { center: true, wrap: true }),
      last ? V.text(`${colOf(last)} ${last}`, { size: 'xl', center: true, bold: true, color: 'yellow' }) : V.text('First number coming up…', { size: 'xl', center: true, muted: true }),
      recent.length > 1 ? V.text('Recent: ' + recent.slice(1).map((n) => `${colOf(n)}${n}`).join('  ·  '), { muted: true, center: true }) : null,
      V.grid(15, boardCells, { size: 'sm', gap: 4, maxWidth: 1100 }),
      V.players(ctx.players.map((p) => ({ name: p.name, color: p.color, status: `${state.daubs[p.id].filter(Boolean).length - 1} daubed`, dim: p.connected === false }))),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const card = state.cards[pid], daubs = state.daubs[pid];
    const me = ctx.player(pid);
    const last = state.called[state.called.length - 1];
    const calledSet = new Set(state.called);
    const ready = hasLine(daubs);
    const cells = card.map((n, i) => {
      if (i === FREE) return { label: '★', bg: me.color, textColor: '#0b0f1a' };
      const cell = { label: String(n), bg: daubs[i] ? me.color : '#1f2b45', textColor: daubs[i] ? '#0b0f1a' : '#ffffff' };
      if (!daubs[i]) { cell.action = { t: 'daub', i }; if (calledSet.has(n)) cell.outline = true; }
      return cell;
    });
    return V.col([
      V.row([V.badge(`${state.called.length}/75`), V.timer(state.deadline, { label: 'next' }), V.badge(`${daubs.filter(Boolean).length - 1} daubed`, 'gray')], { center: true }),
      V.title(ready ? 'You have a line! Tap BINGO!' : (last ? `Called: ${colOf(last)} ${last}` : 'Get ready…'), ready ? '' : 'Tap called numbers on your card'),
      ready ? V.button('BINGO!', { t: 'bingo' }, { variant: 'primary', wide: true }) : null,
      V.row(COLS.map((c) => V.badge(c, 'gray')), { center: true, gap: 18 }),
      V.grid(5, cells, { size: 'md', gap: 6 }),
      V.text(state.called.length ? 'Recent: ' + state.called.slice(-5).reverse().map((n) => `${colOf(n)}${n}`).join(' · ') : '', { muted: true, center: true, size: 'sm' }),
    ], { center: true });
  },
};
