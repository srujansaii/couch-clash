import { V } from '../core/view.js';
import { fmtList } from '../core/util.js';

const ROUNDS = 8;
const ROUND_MS = 60000;
const REVEAL_MS = 4000;
const PENALTY_MS = 1000;
const SIZES = [4, 4, 4, 5, 5, 5, 6, 6];
const POINTS = [5, 3, 2];

function newRound(state, ctx) {
  const size = SIZES[state.round];
  const n = size * size;
  state.size = size;
  state.layout = ctx.rng.shuffle(Array.from({ length: n }, (_, i) => i + 1));
  state.phase = 'play';
  state.startedAt = ctx.now;
  state.deadline = ctx.now + ROUND_MS;
  state.prog = {};
  state.finish = [];
  state.gained = {};
  state.botAt = {};
  for (const p of ctx.players) state.prog[p.id] = { next: 1, wrong: 0, done: null };
}

function finishRound(state, ctx) {
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
  // finishing order by effective time (finish time + penalties)
  const done = ctx.players.filter((p) => state.prog[p.id].done != null)
    .map((p) => ({ pid: p.id, t: state.prog[p.id].done - state.startedAt + state.prog[p.id].wrong * PENALTY_MS }))
    .sort((a, b) => a.t - b.t);
  state.finish = done.map((d) => d.pid);
  done.forEach((d, i) => {
    const pts = POINTS[i] != null ? POINTS[i] : 1;
    state.gained[d.pid] = pts;
    state.scores[d.pid] += pts;
  });
}

function endGame(state, ctx) {
  const top = Math.max(...Object.values(state.scores));
  const winners = ctx.players.filter((p) => state.scores[p.id] === top).map((p) => p.id);
  state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} tapped fastest with ${top} points.` };
}

export default {
  id: 'fastfingers',
  name: 'Fast Fingers',
  emoji: '👆',
  category: 'party',
  players: [1, 16],
  bots: true,
  minutes: 5,
  blurb: 'Tap the shuffled numbers in order before everyone else. Eight rounds, growing grids.',
  howTo: [
    'Your phone shows a grid of shuffled numbers. Tap them in order: 1, 2, 3…',
    'A wrong tap adds a one-second penalty to your time.',
    'First to finish scores 5, second 3, third 2, everyone else who finishes 1.',
    'Rounds 1–3 use a 4×4 grid, 4–6 a 5×5, 7–8 a 6×6. Most points after 8 rounds wins.',
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const state = { round: 0, scores, prog: {}, finish: [], gained: {}, botAt: {} };
    newRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || state.phase !== 'play' || !action || action.t !== 'tap') return;
    const me = state.prog[pid];
    if (!me || me.done != null) return;
    const n = Number(action.n);
    const total = state.size * state.size;
    if (!Number.isInteger(n) || n < 1 || n > total) return;
    if (n === me.next) {
      me.next++;
      if (me.next > total) {
        me.done = ctx.now;
        const everyone = ctx.players.every((p) => state.prog[p.id].done != null || (!p.connected && !p.bot));
        if (everyone) finishRound(state, ctx);
      }
    } else {
      me.wrong++;
    }
  },

  tick(state, ctx) {
    if (state.over || ctx.now < state.deadline) return;
    if (state.phase === 'play') { finishRound(state, ctx); return; }
    if (state.round + 1 >= ROUNDS) { endGame(state, ctx); return; }
    state.round++;
    newRound(state, ctx);
  },

  bot(state, pid, ctx) {
    if (state.phase !== 'play') return null;
    const me = state.prog[pid];
    if (!me || me.done != null) return null;
    if (state.botAt[pid] == null) state.botAt[pid] = ctx.now + 600 + ctx.rng.int(600);
    if (ctx.now < state.botAt[pid]) return null;
    state.botAt[pid] = ctx.now + 600 + ctx.rng.int(600);
    // occasionally fumble
    return { t: 'tap', n: ctx.rng.chance(0.08) ? 1 + ctx.rng.int(state.size * state.size) : me.next };
  },

  board(state, ctx) {
    const total = state.size * state.size;
    const head = V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.badge(`${state.size}×${state.size}`, 'gray'), V.timer(state.deadline, { label: state.phase === 'play' ? undefined : 'next' })], { center: true, wrap: true });
    if (state.phase === 'play') {
      const bars = ctx.players.map((p) => {
        const pr = state.prog[p.id];
        const place = pr.done != null ? ctx.players.filter((q) => state.prog[q.id].done != null && state.prog[q.id].done <= pr.done).length : 0;
        return V.row([
          V.players([{ name: p.name, color: p.color, status: pr.done != null ? `done #${place}` : (pr.wrong ? `${pr.wrong} slip${pr.wrong > 1 ? 's' : ''}` : ''), dim: !p.connected && !p.bot }]),
          V.progress(Math.min(total, pr.next - 1), total),
        ], { center: true, gap: 8 });
      });
      return V.col([head, V.text('Tap the numbers in order on your phone!', { center: true, muted: true }), V.col(bars, { gap: 6 })], { center: true });
    }
    const order = state.finish.map((pid, i) => ({ name: ctx.name(pid), color: ctx.color(pid), score: state.gained[pid] || 0, note: `#${i + 1}`, highlight: i === 0 }));
    const rows = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id], note: state.gained[p.id] ? `+${state.gained[p.id]}` : 'did not finish' })).sort((a, b) => b.score - a.score);
    return V.col([
      head,
      V.text(order.length ? 'Finishing order' : 'Nobody finished in time!', { size: 'lg', center: true }),
      order.length ? V.scores(order.slice(0, 8)) : null,
      V.hr(),
      V.text('Totals', { muted: true, size: 'sm', center: true }),
      V.scores(rows.slice(0, 8)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const me = state.prog[pid];
    const total = state.size * state.size;
    const head = V.row([V.badge(`R${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'play' ? undefined : 'next' }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true, wrap: true });
    if (state.phase === 'play') {
      if (me.done != null) {
        return V.col([head, V.text('Done! Waiting for the others…', { size: 'lg', center: true }), me.wrong ? V.text(`${me.wrong} wrong tap${me.wrong > 1 ? 's' : ''} (+${me.wrong}s)`, { muted: true, center: true }) : null, V.progress(total, total)], { center: true });
      }
      const cells = state.layout.map((n) => ({
        label: String(n),
        dim: n < me.next,
        disabled: n < me.next,
        bg: n < me.next ? '#1f2b45' : undefined,
        action: n < me.next ? undefined : { t: 'tap', n },
      }));
      return V.col([
        head,
        V.text(`Tap ${me.next} next`, { size: 'lg', center: true, bold: true }),
        me.wrong ? V.text(`${me.wrong} wrong tap${me.wrong > 1 ? 's' : ''} (+${me.wrong}s)`, { muted: true, center: true, size: 'sm' }) : null,
        V.grid(state.size, cells, { size: state.size >= 6 ? 'sm' : 'md', gap: 6 }),
      ], { center: true });
    }
    const place = state.finish.indexOf(pid);
    return V.col([
      head,
      V.text(place >= 0 ? `You finished #${place + 1}  +${state.gained[pid]}` : 'You did not finish this round', { size: 'xl', center: true, color: place === 0 ? 'green' : undefined }),
      V.text(`You have ${state.scores[pid]} points`, { center: true, muted: true }),
      V.text(state.round + 1 < ROUNDS ? 'Next round is coming up…' : 'Final scores coming up…', { center: true, muted: true, size: 'sm' }),
    ], { center: true });
  },
};
