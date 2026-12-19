import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const TARGET = 20;
const GAME_MS = 4 * 60 * 1000;
const CLASH_MS = 400;
const FINISH_BONUS = 5;

const botDelay = (ctx) => ctx.now + 1000 + ctx.rng.int(5000);

export default {
  id: 'countup',
  name: 'Count Up',
  emoji: '🔢',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 5,
  blurb: 'Count to twenty as a group without talking. Two taps at once and it all starts over.',
  howTo: [
    'The room counts from 1 to 20 together. Each phone has one button: "Say the next number".',
    'Tap it and the count goes up by one, and you score a point. Nobody may say two numbers in a row.',
    'If two people tap within 400 ms of each other, the count resets to zero and both lose a point.',
    'Reach 20 and everyone scores 5 bonus points. The game ends there, or after four minutes.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const state = { count: 0, lastPid: null, lastAt: null, scores, deadline: ctx.now + GAME_MS, startedAt: ctx.now, best: 0, resets: 0, msg: 'Someone has to go first…', botAt: {} };
    for (const p of ctx.players) if (p.bot) state.botAt[p.id] = botDelay(ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || action.t !== 'say') return;
    const me = ctx.player(pid);
    if (!me) return;
    const solo = ctx.players.length === 1;
    if (!solo && state.lastPid === pid) return;
    // reschedule bots after every valid tap so they react to the new count
    for (const p of ctx.players) if (p.bot) state.botAt[p.id] = botDelay(ctx);
    if (state.lastAt != null && state.lastPid != null && ctx.now - state.lastAt < CLASH_MS && state.lastPid !== pid) {
      const other = state.lastPid;
      state.scores[pid] -= 1;
      state.scores[other] -= 1;
      state.resets++;
      state.msg = `${me.name} and ${ctx.name(other)} spoke at once! Back to zero.`;
      state.count = 0;
      state.lastPid = null;
      state.lastAt = null;
      return;
    }
    state.count++;
    state.scores[pid] += 1;
    state.lastPid = pid;
    state.lastAt = ctx.now;
    state.best = Math.max(state.best, state.count);
    state.msg = `${me.name} said ${state.count}`;
    if (state.count >= TARGET) {
      for (const p of ctx.players) state.scores[p.id] += FINISH_BONUS;
      finish(state, ctx, `You counted to ${TARGET} together after ${state.resets} reset${state.resets === 1 ? '' : 's'}!`);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now >= state.deadline) finish(state, ctx, `Time ran out at ${state.count}. The best run reached ${state.best}.`);
  },

  bot(state, pid, ctx) {
    if (state.over) return null;
    if (ctx.players.length > 1 && state.lastPid === pid) return null;
    const at = state.botAt[pid];
    if (at == null || ctx.now < at) return null;
    return { t: 'say' };
  },

  board(state, ctx) {
    const last = state.lastPid ? ctx.player(state.lastPid) : null;
    return V.col([
      V.row([V.badge(`Counting to ${TARGET}`), V.timer(state.deadline)], { center: true }),
      V.text(String(state.count), { size: 'xl', center: true, bold: true, color: state.count ? 'green' : 'gray' }),
      V.progress(state.count, TARGET),
      last ? V.row([V.players([{ name: last.name, color: last.color }]), V.text(`said ${state.count}`, { size: 'lg' })], { center: true, wrap: true }) : null,
      V.text(state.msg, { center: true, muted: true }),
      V.spacer(),
      V.text(`Best run: ${state.best}  ·  Resets: ${state.resets}`, { muted: true, center: true, size: 'sm' }),
      V.scores(ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], highlight: p.id === state.lastPid })).sort((a, b) => b.score - a.score).slice(0, 8)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const solo = ctx.players.length === 1;
    const blocked = !solo && state.lastPid === pid;
    return V.col([
      V.row([V.timer(state.deadline), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true }),
      V.text(blocked ? 'You said the last number. Let someone else go.' : `Next number is ${state.count + 1}. Tap when you dare.`, { size: 'lg', center: true, bold: !blocked }),
      V.text(`Count: ${state.count}`, { size: 'xl', center: true, color: 'green' }),
      V.button('Say the next number', { t: 'say' }, { variant: 'primary', wide: true, disabled: blocked }),
      V.text(state.msg, { center: true, muted: true, size: 'sm' }),
    ], { center: true });
  },
};

function finish(state, ctx, summary) {
  const winners = winnersByScore(state.scores);
  state.over = { winners, scores: { ...state.scores }, summary: `${summary} ${fmtList(winners.map((w) => ctx.name(w)))} top${winners.length === 1 ? 's' : ''} the table.` };
}
