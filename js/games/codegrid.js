import { V } from '../core/view.js';
import { GRID_WORDS } from '../data/gridwords.js';
import { fmtList } from '../core/util.js';

const PHASE_MS = 90000;
const MAX_TURNS = 40; // safety cap; a normal game is well under this
const MAX_TEXT = 60;
const TEAMS = [{ id: 'red', name: 'Red', color: '#ff6b6b' }, { id: 'blue', name: 'Blue', color: '#54a0ff' }];
const NEUTRAL_BG = '#1f2b45';
const KIND_BG = { red: '#ff6b6b', blue: '#54a0ff', neutral: '#b2bec3', trap: '#111111' };

function cleanText(t) {
  if (typeof t !== 'string') return '';
  return t.replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
}
const teamOf = (ctx, pid) => { const i = ctx.players.findIndex((p) => p.id === pid); return i < 0 ? null : i % 2; };
const members = (ctx, team) => ctx.players.filter((_, i) => i % 2 === team);
const spymaster = (ctx, team) => members(ctx, team)[0];
const remaining = (state, team) => state.key.filter((k, i) => k === TEAMS[team].id && !state.revealed[i]).length;
function canGuess(state, ctx, pid) {
  const team = teamOf(ctx, pid);
  if (team !== state.turn) return false;
  const sm = spymaster(ctx, team);
  if (pid !== sm.id) return true;
  // The spymaster may only tap when no other teammate is connected.
  return !members(ctx, team).some((p) => p.id !== sm.id && p.connected !== false);
}

export default {
  id: 'codegrid',
  name: 'Code Grid',
  emoji: '🟥🟦',
  category: 'party',
  players: [4, 12],
  bots: false,
  minutes: 15,
  blurb: 'Two teams, one word grid. Give a one-word clue that points at your words, not the trap.',
  howTo: [
    'Seats split into Red and Blue. The first player on each team is the Spymaster and sees which words belong to whom.',
    'The Spymaster types a one-word clue and a number. Teammates tap words they think the clue points at.',
    'Your own word: keep going (up to number + 1 taps). A neutral or rival word ends the turn. The trap loses the game instantly.',
    'First team to find all of its words wins.',
  ],

  setup(ctx) {
    const words = ctx.rng.shuffle(GRID_WORDS).slice(0, 25);
    const start = ctx.rng.int(2);
    const key = [];
    for (let i = 0; i < 9; i++) key.push(TEAMS[start].id);
    for (let i = 0; i < 8; i++) key.push(TEAMS[1 - start].id);
    for (let i = 0; i < 7; i++) key.push('neutral');
    key.push('trap');
    return {
      words, key: ctx.rng.shuffle(key), revealed: Array(25).fill(false),
      turn: start, phase: 'clue', clue: '', num: null, picksLeft: 0, turnCount: 1,
      log: [], deadline: ctx.now + PHASE_MS,
    };
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const team = teamOf(ctx, pid);
    if (team == null) return;
    if (state.phase === 'clue') {
      if (team !== state.turn || pid !== spymaster(ctx, team).id) return;
      if (action.t === 'clue' && action.turn === state.turnCount) {
        const text = cleanText(action.text).split(' ')[0];
        if (!text) return;
        state.clue = text;
      } else if (action.t === 'num') {
        const n = Number(action.n);
        if (!Number.isInteger(n) || n < 0 || n > 5) return;
        state.num = n;
      } else return;
      if (state.clue && state.num != null) {
        state.phase = 'guess';
        state.picksLeft = state.num + 1;
        state.deadline = ctx.now + PHASE_MS;
      }
    } else if (state.phase === 'guess') {
      if (!canGuess(state, ctx, pid)) return;
      if (action.t === 'pass') { endTurn(state, ctx, `${TEAMS[team].name} ended their turn.`); return; }
      if (action.t !== 'tap') return;
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= 25 || state.revealed[i]) return;
      state.revealed[i] = true;
      const kind = state.key[i];
      const word = state.words[i];
      if (kind === 'trap') {
        const other = 1 - team;
        finish(state, ctx, other, `${ctx.name(pid)} tapped the trap (${word}). ${TEAMS[other].name} wins!`);
        return;
      }
      if (kind === TEAMS[team].id) {
        if (remaining(state, team) === 0) { finish(state, ctx, team, `${TEAMS[team].name} found all their words!`); return; }
        state.picksLeft--;
        if (state.picksLeft <= 0) endTurn(state, ctx, `${TEAMS[team].name} used all their taps.`);
        return;
      }
      if (kind === TEAMS[1 - team].id && remaining(state, 1 - team) === 0) {
        finish(state, ctx, 1 - team, `${ctx.name(pid)} revealed the last ${TEAMS[1 - team].name} word for them!`);
        return;
      }
      endTurn(state, ctx, `${word} was ${kind === 'neutral' ? 'neutral' : TEAMS[1 - team].name + "'s"}. Turn over.`);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    if (ctx.now < state.deadline) return;
    endTurn(state, ctx, state.phase === 'clue' ? `${TEAMS[state.turn].name}'s Spymaster ran out of time.` : `${TEAMS[state.turn].name} ran out of time.`);
  },

  board(state, ctx) {
    const t = TEAMS[state.turn];
    const cells = state.words.map((w, i) => ({ label: w, bg: state.revealed[i] ? KIND_BG[state.key[i]] : NEUTRAL_BG, textColor: state.revealed[i] && state.key[i] !== 'trap' ? '#0b0f1a' : '#ffffff', dim: state.revealed[i] }));
    const status = state.phase === 'clue' ? `${t.name}'s Spymaster is thinking of a clue…` : `Clue: “${state.clue}” for ${state.num} — ${t.name} has ${state.picksLeft} tap${state.picksLeft === 1 ? '' : 's'} left`;
    return V.col([
      V.row([
        V.badge(`Red: ${remaining(state, 0)} left`, 'red'),
        V.badge(`Blue: ${remaining(state, 1)} left`, 'blue'),
        V.badge(`Turn ${state.turnCount}`, 'gray'),
        V.timer(state.deadline),
      ], { center: true, wrap: true }),
      V.text(status, { size: 'lg', center: true, color: t.color }),
      V.grid(5, cells, { size: 'lg', gap: 8, maxWidth: 1000 }),
      state.log.length ? V.text(state.log[state.log.length - 1], { muted: true, center: true, size: 'sm' }) : null,
      V.players(ctx.players.map((p, i) => ({ name: p.name, color: TEAMS[i % 2].color, status: i < 2 ? 'spymaster' : '', dim: i % 2 !== state.turn }))),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const team = teamOf(ctx, pid);
    const t = TEAMS[team];
    const sm = spymaster(ctx, team);
    const isSm = pid === sm.id;
    const myTurn = team === state.turn;
    const head = V.row([V.badge(`You: ${t.name}`, t.id), V.badge(`${remaining(state, team)} words left`, 'gray'), V.timer(state.deadline)], { center: true, wrap: true });
    if (!myTurn) {
      return V.col([head, V.title(`${TEAMS[state.turn].name} is playing`, 'Watch the TV and wait for your turn'), isSm ? keyGrid(state) : publicGrid(state, null)], { center: true });
    }
    if (state.phase === 'clue') {
      if (!isSm) return V.col([head, V.title(`Waiting for ${sm.name}…`, 'Your Spymaster is writing a clue'), publicGrid(state, null)], { center: true });
      return V.col([
        head,
        V.title('Give a one-word clue', `Your words are ${t.name.toLowerCase()}. Avoid the black trap!`),
        keyGrid(state),
        state.clue ? V.text(`Clue: ${state.clue}`, { center: true, bold: true }) : V.input({ t: 'clue', turn: state.turnCount }, { key: 'clue' + state.turnCount, placeholder: 'One word', maxLen: MAX_TEXT, submitLabel: 'Set clue' }),
        V.text(state.num != null ? `Number: ${state.num}` : 'How many words does it point at?', { center: true, muted: true, size: 'sm' }),
        V.grid(6, [0, 1, 2, 3, 4, 5].map((n) => ({ label: String(n), action: { t: 'num', n }, bg: state.num === n ? t.color : NEUTRAL_BG })), { size: 'sm', gap: 6 }),
      ], { center: true });
    }
    // guess phase, my team
    if (!canGuess(state, ctx, pid)) {
      return V.col([head, V.title(`“${state.clue}” for ${state.num}`, 'Your teammates are tapping words'), keyGrid(state)], { center: true });
    }
    return V.col([
      head,
      V.title(`“${state.clue}” for ${state.num}`, `Tap a word. ${state.picksLeft} tap${state.picksLeft === 1 ? '' : 's'} left`),
      publicGrid(state, { t: 'tap' }),
      V.button('End turn', { t: 'pass' }, { variant: 'soft', wide: true }),
    ], { center: true });
  },
};

function publicGrid(state, action) {
  return V.grid(5, state.words.map((w, i) => {
    const cell = { label: w, bg: state.revealed[i] ? KIND_BG[state.key[i]] : NEUTRAL_BG, textColor: state.revealed[i] && state.key[i] !== 'trap' ? '#0b0f1a' : '#ffffff', dim: state.revealed[i] };
    if (action && !state.revealed[i]) cell.action = { ...action, i };
    return cell;
  }), { size: 'sm', gap: 4 });
}
function keyGrid(state) {
  return V.grid(5, state.words.map((w, i) => ({ label: w, bg: KIND_BG[state.key[i]], textColor: state.key[i] === 'trap' ? '#ffffff' : '#0b0f1a', dim: state.revealed[i], outline: state.revealed[i] })), { size: 'sm', gap: 4 });
}
function endTurn(state, ctx, note) {
  state.log.push(note);
  if (state.log.length > 6) state.log.shift();
  if (state.turnCount >= MAX_TURNS) {
    const r0 = remaining(state, 0), r1 = remaining(state, 1);
    if (r0 === r1 || !state.revealed.some(Boolean)) { state.over = { winners: [], summary: 'Turn limit reached. It is a draw.' }; return; }
    finish(state, ctx, r0 < r1 ? 0 : 1, 'Turn limit reached. The team with fewer words left wins.');
    return;
  }
  state.turn = 1 - state.turn;
  state.turnCount++;
  state.phase = 'clue';
  state.clue = '';
  state.num = null;
  state.picksLeft = 0;
  state.deadline = ctx.now + PHASE_MS;
}
function finish(state, ctx, team, summary) {
  const winners = members(ctx, team).map((p) => p.id);
  state.over = { winners, summary: `${summary} (${fmtList(winners.map((w) => ctx.name(w)))})` };
}
