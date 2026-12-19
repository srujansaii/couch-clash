import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 10;
const MIN_WAIT_MS = 2000;
const WAIT_SPREAD_MS = 4000;   // goAt = start + 2..6 s
const TAP_WINDOW_MS = 3000;    // round ends 3 s after goAt
const REVEAL_MS = 3000;

const fmtMs = (ms) => `${ms} ms`;
const mustAct = (p) => p.bot || p.connected !== false;

export default {
  id: 'reflex',
  name: 'Reflex',
  emoji: '⚡',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 5,
  blurb: 'Red means wait, green means tap. The quickest thumb in the room wins.',
  howTo: [
    'Every round the screen turns red and says "Wait for it…". Keep your thumb ready.',
    'When it flips to green and says TAP!, hit the big button as fast as you can.',
    'Points = 1000 minus your reaction time in milliseconds. Tapping early is a false start and scores nothing.',
    'Ten rounds. Highest total wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const state = { round: 0, scores, phase: 'wait', goAt: 0, deadline: 0, taps: {}, gained: {}, botAt: {} };
    startRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'tap') return;
    if (state.phase !== 'wait') return;
    if (state.taps[pid]) return;
    if (!ctx.player(pid)) return;
    if (ctx.now < state.goAt) {
      state.taps[pid] = { early: true, ms: null, points: 0 };
    } else {
      const ms = Math.max(0, ctx.now - state.goAt);
      const points = Math.round(Math.max(0, 1000 - ms) / 10) * 10;
      state.taps[pid] = { early: false, ms, points };
    }
    if (ctx.players.every((p) => state.taps[p.id] || !mustAct(p))) endRound(state, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now < state.deadline) return;
    if (state.phase === 'wait') endRound(state, ctx);
    else nextRound(state, ctx);
  },

  bot(state, pid, ctx) {
    if (state.over || state.phase !== 'wait' || state.taps[pid]) return null;
    const at = state.botAt[pid];
    if (at == null || ctx.now < at) return null;
    return { t: 'tap' };
  },

  board(state, ctx) {
    const header = V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`)], { center: true });
    if (state.phase === 'wait') {
      const go = ctx.now >= state.goAt;
      const tapped = ctx.players.filter((p) => state.taps[p.id]);
      return V.col([
        header,
        V.grid(1, [{ label: go ? 'TAP!' : 'Wait for it…', bg: go ? 'green' : 'red', textColor: '#0b0f1a' }], { size: 'lg', gap: 0 }),
        V.text(go ? 'TAP!' : 'Wait for it…', { size: 'xl', center: true, color: go ? 'green' : 'red', bold: true }),
        V.players(tapped.map((p) => ({ name: p.name, color: p.color, status: state.taps[p.id].early ? 'false start' : fmtMs(state.taps[p.id].ms) }))),
        V.text(`${tapped.length} of ${ctx.players.length} have tapped`, { muted: true, center: true, size: 'sm' }),
      ], { center: true });
    }
    return V.col([
      V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text('Reaction times', { size: 'lg', center: true }),
      V.scores(scoreRows(state, ctx)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const mine = state.taps[pid];
    const go = ctx.now >= state.goAt;
    const top = V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    if (state.phase === 'wait') {
      let say;
      if (mine && mine.early) say = 'False start! Sit this one out.';
      else if (mine) say = `Tapped in ${fmtMs(mine.ms)}. Waiting for the others…`;
      else if (go) say = 'TAP NOW!';
      else say = 'Wait for green… then tap.';
      return V.col([
        top,
        V.text(say, { size: 'lg', center: true, color: mine ? (mine.early ? 'red' : 'green') : (go ? 'green' : 'red'), bold: true }),
        V.button(go ? 'TAP!' : 'Wait…', { t: 'tap' }, { color: go ? 'green' : 'red', wide: true, disabled: !!mine }),
      ], { center: true });
    }
    const g = state.gained[pid] || 0;
    return V.col([
      V.row([V.badge(`Round ${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: 'next' })], { center: true }),
      V.text(mine ? (mine.early ? '✗ False start' : `⚡ ${fmtMs(mine.ms)}`) : '⏰ No tap', { size: 'xl', center: true, color: g ? 'green' : 'red' }),
      V.text(g ? `+${g} points` : 'No points this round', { center: true, muted: true }),
      V.text(`You have ${state.scores[pid]} points`, { center: true }),
    ], { center: true });
  },
};

function startRound(state, ctx) {
  state.phase = 'wait';
  state.taps = {};
  state.gained = {};
  state.goAt = ctx.now + MIN_WAIT_MS + ctx.rng.int(WAIT_SPREAD_MS);
  state.deadline = state.goAt + TAP_WINDOW_MS;
  state.botAt = {};
  for (const p of ctx.players) {
    if (!p.bot) continue;
    // ~60% react sharply, the rest either jump the gun or snooze
    let offset;
    if (ctx.rng.chance(0.6)) offset = 180 + ctx.rng.int(320);
    else if (ctx.rng.chance(0.5)) offset = -(200 + ctx.rng.int(1500));
    else offset = 700 + ctx.rng.int(2000);
    state.botAt[p.id] = state.goAt + offset;
  }
}
function endRound(state, ctx) {
  state.gained = {};
  for (const p of ctx.players) {
    const t = state.taps[p.id];
    if (t && t.points > 0) { state.gained[p.id] = t.points; state.scores[p.id] += t.points; }
  }
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function nextRound(state, ctx) {
  if (state.round + 1 >= ROUNDS) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} had the fastest thumbs with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.round++;
  startRound(state, ctx);
}
function scoreRows(state, ctx) {
  return ctx.players.map((p) => {
    const t = state.taps[p.id];
    const note = t ? (t.early ? 'false start' : `${fmtMs(t.ms)}  +${t.points}`) : 'no tap';
    return { name: p.name, color: p.color, score: state.scores[p.id], note, highlight: !!state.gained[p.id] };
  }).sort((a, b) => b.score - a.score);
}
