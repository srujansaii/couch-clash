import { V } from '../core/view.js';
import { fmtList, winnersByScore } from '../core/util.js';

const TARGET = 100;
const TURN_MS = 30000;
const MAX_ROUNDS = 60;       // safety cap: after this many full rounds the highest score wins
const BOT_BANK_AT = 20;

export default {
  id: 'bustorbank',
  name: 'Bust or Bank',
  emoji: '🎲',
  category: 'dice',
  players: [2, 16],
  bots: true,
  minutes: 8,
  blurb: 'Keep rolling to grow your pile, or bank it before a 1 wipes it out.',
  howTo: [
    'On your turn roll two dice as often as you like. The sum of each roll is added to your turn pile.',
    'Roll a 1 on either die and the pile is gone, turn over. Roll two 1s and your whole banked score is gone too.',
    'Tap Bank at any time to add the pile to your score and pass the dice.',
    `First to ${TARGET} banked triggers the last lap: everyone else gets one more turn, then the highest score wins.`,
  ],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    return {
      scores,
      turn: 0,
      round: 1,
      pile: 0,
      dice: null,
      rolls: 0,
      note: '',               // what just happened, shown on the TV
      lastLoser: null,        // pid whose bust is being described in note
      finalLap: false,
      trigger: null,          // pid who crossed TARGET first
      deadline: ctx.now + TURN_MS,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over) return;
    const cur = ctx.players[state.turn];
    if (!cur || cur.id !== pid) return;
    if (action.t === 'roll') roll(state, pid, ctx);
    else if (action.t === 'bank') bank(state, pid, ctx);
  },

  tick(state, ctx) {
    if (state.over) return;
    const cur = ctx.players[state.turn];
    if (!cur) return;
    const gone = !cur.bot && cur.connected === false;
    if (!gone && ctx.now < state.deadline) return;
    // Auto move: for a vanished player we play like the bot, otherwise bank (or roll if nothing to bank).
    if (gone) {
      const a = botMove(state, cur.id, ctx);
      if (a && a.t === 'bank' && state.pile > 0) bank(state, cur.id, ctx); else roll(state, cur.id, ctx);
      return;
    }
    if (state.pile > 0) bank(state, cur.id, ctx); else roll(state, cur.id, ctx);
  },

  bot(state, pid, ctx) { return botMove(state, pid, ctx); },

  board(state, ctx) {
    const cur = ctx.players[state.turn];
    const rows = ctx.players.map((p) => ({
      name: p.name, color: p.color, score: state.scores[p.id],
      note: p.id === cur.id ? (state.pile ? `+${state.pile} in hand` : 'rolling') : (p.connected === false && !p.bot ? 'away' : ''),
      highlight: p.id === cur.id,
    }));
    return V.col([
      V.row([
        V.badge(state.finalLap ? 'Last lap!' : `Round ${state.round}`, state.finalLap ? 'orange' : undefined),
        V.badge(`First to ${TARGET}`, 'gray'),
        V.timer(state.deadline),
      ], { center: true, wrap: true }),
      V.row([V.players([{ name: cur.name, color: cur.color }]), V.text(`${cur.name} is rolling`, { size: 'lg' })], { center: true, wrap: true }),
      state.dice ? V.dice(state.dice) : V.text('Waiting for the first roll…', { muted: true, center: true }),
      V.text(state.pile > 0 ? `Pile: ${state.pile}` : (state.note || 'Nothing in the pile yet'), { size: 'xl', center: true, color: state.pile > 0 ? 'yellow' : undefined }),
      state.pile > 0 && state.note ? V.text(state.note, { muted: true, center: true, size: 'sm' }) : null,
      V.scores(rows.sort((a, b) => b.score - a.score).slice(0, 16)),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const cur = ctx.players[state.turn];
    const mine = cur.id === pid;
    const items = [
      V.row([V.timer(state.deadline), V.badge(`You: ${state.scores[pid]}`, 'gray'), state.finalLap ? V.badge('Last lap!', 'orange') : null], { center: true, wrap: true }),
      V.text(mine ? (state.pile > 0 ? 'Your turn: roll again or bank' : 'Your turn: roll the dice') : `Waiting for ${cur.name}…`, { size: 'lg', center: true, bold: mine }),
    ];
    if (state.dice) items.push(V.dice(state.dice));
    items.push(V.text(mine ? `Pile: ${state.pile}` : `${cur.name}'s pile: ${state.pile}`, { size: 'xl', center: true, color: 'yellow' }));
    if (state.note && !mine) items.push(V.text(state.note, { muted: true, center: true, size: 'sm' }));
    if (mine) {
      items.push(V.row([
        V.button('🎲 Roll', { t: 'roll' }, { variant: 'primary', wide: true }),
        V.button(state.pile > 0 ? `💰 Bank ${state.pile}` : 'Bank', { t: 'bank' }, { variant: 'soft', wide: true, disabled: state.pile === 0 }),
      ], { center: true }));
      if (state.finalLap) {
        const best = Math.max(...ctx.players.filter((p) => p.id !== pid).map((p) => state.scores[p.id]));
        items.push(V.text(`You need more than ${best} banked to win.`, { muted: true, center: true, size: 'sm' }));
      }
    }
    return V.col(items, { center: true });
  },
};

function botMove(state, pid, ctx) {
  if (state.over) return null;
  const cur = ctx.players[state.turn];
  if (!cur || cur.id !== pid) return null;
  const mine = state.scores[pid] + state.pile;
  if (state.pile > 0 && mine >= TARGET) return { t: 'bank' };
  if (state.finalLap) {
    // Only banking a lead is worth anything now; otherwise keep rolling.
    const best = Math.max(...ctx.players.filter((p) => p.id !== pid).map((p) => state.scores[p.id]));
    return state.pile > 0 && mine > best ? { t: 'bank' } : { t: 'roll' };
  }
  return state.pile >= BOT_BANK_AT ? { t: 'bank' } : { t: 'roll' };
}

function roll(state, pid, ctx) {
  const a = 1 + ctx.rng.int(6), b = 1 + ctx.rng.int(6);
  state.dice = [a, b];
  state.rolls++;
  const name = ctx.name(pid);
  if (a === 1 && b === 1) {
    state.scores[pid] = 0;
    state.pile = 0;
    state.note = `Snake eyes! ${name} loses everything.`;
    endTurn(state, ctx);
    return;
  }
  if (a === 1 || b === 1) {
    state.note = state.pile > 0 ? `Bust! ${name} drops ${state.pile}.` : `Bust! ${name} rolled a 1.`;
    state.pile = 0;
    endTurn(state, ctx);
    return;
  }
  state.pile += a + b;
  state.note = `${name} rolled ${a + b}`;
  state.deadline = ctx.now + TURN_MS;
}

function bank(state, pid, ctx) {
  if (state.pile <= 0) return;
  state.scores[pid] += state.pile;
  state.note = `${ctx.name(pid)} banked ${state.pile} (${state.scores[pid]} total).`;
  state.pile = 0;
  if (!state.finalLap && state.scores[pid] >= TARGET) {
    state.finalLap = true;
    state.trigger = pid;
    state.note = `${ctx.name(pid)} hit ${state.scores[pid]}! Everyone else gets one last turn.`;
  }
  endTurn(state, ctx);
}

function endTurn(state, ctx) {
  const n = ctx.players.length;
  state.pile = 0;
  state.rolls = 0;
  state.turn = (state.turn + 1) % n;
  if (state.turn === 0) state.round++;
  const next = ctx.players[state.turn];
  if (state.finalLap && next.id === state.trigger) { finish(state, ctx); return; }
  if (state.round > MAX_ROUNDS) { finish(state, ctx); return; }
  state.deadline = ctx.now + TURN_MS;
}

function finish(state, ctx) {
  const winners = winnersByScore(state.scores);
  const top = state.scores[winners[0]];
  state.over = {
    winners,
    scores: { ...state.scores },
    summary: winners.length === 1 ? `${ctx.name(winners[0])} banked ${top} points.` : `${fmtList(winners.map((w) => ctx.name(w)))} tied on ${top}.`,
  };
}
