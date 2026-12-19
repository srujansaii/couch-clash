import { V } from '../core/view.js';
import { SPECTRUMS } from '../data/spectrums.js';
import { fmtList } from '../core/util.js';

const ROUNDS = 8;
const CLUE_MS = 45000;
const DIAL_MS = 45000;
const SIDE_MS = 30000;
const REVEAL_MS = 5000;
const CELLS = 21; // 0, 5, 10 … 100
const TEAM_NAMES = ['Team Sun', 'Team Moon'];
const TEAM_COLORS = ['orange', 'blue'];

const teamOf = (state, pid) => (state.teams[0].includes(pid) ? 0 : state.teams[1].includes(pid) ? 1 : -1);
const connected = (ctx, pid) => { const p = ctx.player(pid); return !!p && (p.connected !== false || p.bot); };

function startRound(state, ctx) {
  const team = state.round % 2;
  const members = state.teams[team];
  const psychic = members[state.psychicIdx[team] % members.length];
  state.psychicIdx[team]++;
  state.active = team;
  state.psychic = psychic;
  state.spectrum = state.pool[state.round % state.pool.length];
  state.target = ctx.rng.int(101);
  state.clue = null;
  state.picks = {};
  state.locked = {};
  state.guess = null;
  state.sides = {};
  state.side = null;
  state.result = null;
  state.phase = 'clue';
  state.deadline = ctx.now + CLUE_MS;
}

function toDial(state, ctx) {
  if (state.clue == null) state.clue = '(no clue given)';
  state.phase = 'dial';
  state.deadline = ctx.now + DIAL_MS;
  // if nobody on the team can dial, the guess lands in the middle
  if (!dialers(state, ctx).length) toSide(state, ctx);
}

const dialers = (state, ctx) => state.teams[state.active].filter((pid) => pid !== state.psychic && connected(ctx, pid));
const voters = (state, ctx) => state.teams[1 - state.active].filter((pid) => connected(ctx, pid));

function currentGuess(state) {
  const vals = Object.values(state.picks);
  if (!vals.length) return null;
  return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
}

function toSide(state, ctx) {
  const g = currentGuess(state);
  state.guess = g == null ? 50 : g;
  state.phase = 'side';
  state.deadline = ctx.now + SIDE_MS;
  if (!voters(state, ctx).length) toReveal(state, ctx);
}

function toReveal(state, ctx) {
  const diff = Math.abs(state.guess - state.target);
  const pts = diff <= 5 ? 4 : diff <= 10 ? 3 : diff <= 20 ? 2 : 0;
  let left = 0, right = 0;
  for (const s of Object.values(state.sides)) { if (s === 'left') left++; else right++; }
  const side = left > right ? 'left' : right > left ? 'right' : null;
  const truth = state.target < state.guess ? 'left' : state.target > state.guess ? 'right' : null;
  const sidePts = side && side === truth ? 1 : 0;
  state.side = side;
  state.result = { pts, sidePts, diff };
  state.scores[state.active] += pts;
  state.scores[1 - state.active] += sidePts;
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}

function nextRound(state, ctx) {
  if (state.round + 1 >= ROUNDS) {
    const [a, b] = state.scores;
    const winners = a > b ? state.teams[0] : b > a ? state.teams[1] : [];
    const scores = {};
    for (const p of ctx.players) scores[p.id] = state.scores[teamOf(state, p.id)] || 0;
    state.over = {
      winners,
      scores,
      summary: winners.length ? `${TEAM_NAMES[a > b ? 0 : 1]} wins ${Math.max(a, b)}–${Math.min(a, b)}: ${fmtList(winners.map((w) => ctx.name(w)))}.` : `A ${a}–${b} draw. Both teams were dialled in.`,
    };
    return;
  }
  state.round++;
  startRound(state, ctx);
}

function cleanClue(text) {
  const s = String(text == null ? '' : text).replace(/[\u0000-\u001f<>]/g, '').trim().replace(/\s+/g, ' ').slice(0, 40);
  return s.length ? s : null;
}

export default {
  id: 'dialin',
  name: 'Dial In',
  emoji: '🎯',
  category: 'party',
  players: [4, 16],
  bots: false,
  minutes: 12,
  blurb: 'One teammate knows where the needle points on a spectrum. One clue. Dial it in.',
  howTo: [
    'Players split into two teams. Each round one player on the active team is the Psychic.',
    'The Psychic sees a spectrum (like Cold ↔ Hot) and a secret target. They type a one- or two-word clue.',
    'Their teammates each set a dial; the team guess is the average. Within 5 scores 4, within 10 scores 3, within 20 scores 2.',
    'The other team then bets whether the target is LEFT or RIGHT of the guess for 1 point.',
    'Teams alternate for 8 rounds. Most points wins.',
  ],

  setup(ctx) {
    const teams = [[], []];
    ctx.players.forEach((p, i) => teams[i % 2].push(p.id));
    const state = {
      teams, scores: [0, 0], psychicIdx: [0, 0], round: 0,
      pool: ctx.rng.shuffle(SPECTRUMS).slice(0, ROUNDS),
    };
    startRound(state, ctx);
    return state;
  },

  act(state, pid, action, ctx) {
    if (state.over || !action || typeof action !== 'object') return;
    const team = teamOf(state, pid);
    if (team < 0) return;

    if (state.phase === 'clue') {
      if (action.t !== 'clue' || pid !== state.psychic) return;
      const clue = cleanClue(action.text);
      if (!clue) return;
      state.clue = clue;
      toDial(state, ctx);
      return;
    }

    if (state.phase === 'dial') {
      if (team !== state.active || pid === state.psychic) return;
      if (action.t === 'dial') {
        const i = Number(action.i);
        if (!Number.isInteger(i) || i < 0 || i >= CELLS) return;
        if (state.locked[pid]) return;
        state.picks[pid] = i * 5;
        return;
      }
      if (action.t === 'lock') {
        if (state.picks[pid] == null) return;
        state.locked[pid] = true;
        if (dialers(state, ctx).every((d) => state.locked[d])) toSide(state, ctx);
      }
      return;
    }

    if (state.phase === 'side') {
      if (team === state.active || action.t !== 'side') return;
      if (action.side !== 'left' && action.side !== 'right') return;
      state.sides[pid] = action.side;
      if (voters(state, ctx).every((v) => state.sides[v])) toReveal(state, ctx);
    }
  },

  tick(state, ctx) {
    if (state.over) return;
    // disconnected players should never hold a phase up
    if (state.phase === 'clue' && !connected(ctx, state.psychic)) { toDial(state, ctx); return; }
    if (state.phase === 'dial' && dialers(state, ctx).every((d) => state.locked[d])) { toSide(state, ctx); return; }
    if (state.phase === 'side' && voters(state, ctx).every((v) => state.sides[v])) { toReveal(state, ctx); return; }
    if (ctx.now < state.deadline) return;
    if (state.phase === 'clue') toDial(state, ctx);
    else if (state.phase === 'dial') toSide(state, ctx);
    else if (state.phase === 'side') toReveal(state, ctx);
    else nextRound(state, ctx);
  },

  bot() { return null; },

  board(state, ctx) {
    const [left, right] = state.spectrum;
    const active = TEAM_NAMES[state.active];
    const head = V.row([
      V.badge(`Round ${state.round + 1} of ${ROUNDS}`),
      V.badge(`${TEAM_NAMES[0]} ${state.scores[0]}`, TEAM_COLORS[0]),
      V.badge(`${TEAM_NAMES[1]} ${state.scores[1]}`, TEAM_COLORS[1]),
      V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }),
    ], { center: true, wrap: true });

    let status;
    if (state.phase === 'clue') status = `${ctx.name(state.psychic)} (${active}) is writing a clue…`;
    else if (state.phase === 'dial') status = `${active} is dialling in… ${dialers(state, ctx).filter((d) => state.locked[d]).length} of ${dialers(state, ctx).length} locked`;
    else if (state.phase === 'side') status = `${TEAM_NAMES[1 - state.active]}: is the target LEFT or RIGHT of ${state.guess}?`;
    else status = `${active} scores ${state.result.pts} (off by ${state.result.diff}). ${TEAM_NAMES[1 - state.active]} ${state.side ? `said ${state.side.toUpperCase()}` : 'could not agree'}${state.result.sidePts ? ' and scores 1!' : '.'}`;

    const showGuess = state.phase === 'side' || state.phase === 'reveal';
    const showTarget = state.phase === 'reveal';
    return V.col([
      head,
      V.text(status, { size: 'lg', center: true }),
      state.clue != null ? V.text(`Clue: “${state.clue}”`, { size: 'xl', center: true, bold: true }) : V.text('Clue: …', { size: 'xl', center: true, muted: true }),
      V.row([V.text(`◀ ${left}`, { bold: true }), V.text(`${right} ▶`, { bold: true })], { center: true, gap: 40 }),
      dialGrid({ guess: showGuess ? state.guess : null, target: showTarget ? state.target : null, color: TEAM_COLORS[state.active] }, 'lg'),
      showGuess ? V.text(`Team guess: ${state.guess}${showTarget ? ` · Target: ${state.target}` : ''}`, { center: true, muted: true }) : null,
      V.spacer(),
      V.row([
        V.players(state.teams[0].map((pid) => ({ name: ctx.name(pid), color: ctx.color(pid), status: pid === state.psychic ? 'psychic' : '', dim: !connected(ctx, pid) }))),
        V.players(state.teams[1].map((pid) => ({ name: ctx.name(pid), color: ctx.color(pid), status: pid === state.psychic ? 'psychic' : '', dim: !connected(ctx, pid) }))),
      ], { center: true, wrap: true, gap: 24 }),
    ], { center: true });
  },

  phone(state, pid, ctx) {
    const team = teamOf(state, pid);
    const [left, right] = state.spectrum;
    const mine = team === state.active;
    const isPsychic = pid === state.psychic;
    const head = V.row([
      V.badge(`R${state.round + 1}/${ROUNDS}`),
      V.badge(`${TEAM_NAMES[team]} · ${state.scores[team]} pts`, TEAM_COLORS[team]),
      V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }),
    ], { center: true, wrap: true });
    const spectrumLine = V.row([V.text(`◀ ${left}`, { bold: true }), V.text(`${right} ▶`, { bold: true })], { center: true, gap: 24 });

    if (state.phase === 'clue') {
      if (isPsychic) {
        return V.col([
          head,
          V.text('You are the Psychic: type a one- or two-word clue', { size: 'lg', center: true, bold: true }),
          spectrumLine,
          dialGrid({ target: state.target, color: TEAM_COLORS[team] }, 'sm'),
          V.text(`The target is at ${state.target}. Only you can see it.`, { center: true, muted: true, size: 'sm' }),
          V.input({ t: 'clue' }, { placeholder: 'Your clue', maxLen: 40, submitLabel: 'Send clue', key: `clue${state.round}` }),
        ], { center: true });
      }
      return V.col([
        head,
        V.text(`Waiting for ${ctx.name(state.psychic)} to write a clue…`, { size: 'lg', center: true }),
        spectrumLine,
        V.text(mine ? 'Get ready to set your dial.' : 'Soon you will bet LEFT or RIGHT of their guess.', { center: true, muted: true }),
      ], { center: true });
    }

    if (state.phase === 'dial') {
      if (mine && !isPsychic) {
        const my = state.picks[pid];
        const locked = !!state.locked[pid];
        const avg = currentGuess(state);
        return V.col([
          head,
          V.text(locked ? 'Locked in. Waiting for your teammates…' : (my == null ? 'Your turn: tap where the clue points' : 'Adjust your dial or lock it in'), { size: 'lg', center: true, bold: !locked }),
          V.text(`Clue: “${state.clue}”`, { size: 'xl', center: true }),
          spectrumLine,
          dialGrid({ pick: my, guess: avg, color: TEAM_COLORS[team], action: locked ? null : (i) => ({ t: 'dial', i }) }, 'sm'),
          V.text(`${my == null ? 'No pick yet' : `Your dial: ${my}`} · Team average: ${avg == null ? '—' : avg}`, { center: true, muted: true, size: 'sm' }),
          locked ? null : V.button('Lock it in', { t: 'lock' }, { variant: 'primary', wide: true, disabled: my == null }),
        ], { center: true });
      }
      return V.col([
        head,
        V.text(isPsychic ? 'Your teammates are dialling in… no hints!' : `${TEAM_NAMES[state.active]} is dialling in…`, { size: 'lg', center: true }),
        V.text(`Clue: “${state.clue}”`, { size: 'xl', center: true }),
        spectrumLine,
        isPsychic ? dialGrid({ target: state.target, color: TEAM_COLORS[team] }, 'sm') : null,
      ], { center: true });
    }

    if (state.phase === 'side') {
      if (!mine) {
        const my = state.sides[pid];
        return V.col([
          head,
          V.text(my ? `You said ${my.toUpperCase()}. Waiting for your team…` : 'Your turn: is the target LEFT or RIGHT of their guess?', { size: 'lg', center: true, bold: !my }),
          V.text(`Clue: “${state.clue}”`, { size: 'lg', center: true, muted: true }),
          spectrumLine,
          dialGrid({ guess: state.guess, color: TEAM_COLORS[state.active] }, 'sm'),
          V.text(`They guessed ${state.guess}`, { center: true, muted: true, size: 'sm' }),
          my ? null : V.row([
            V.button(`◀ LEFT (${left})`, { t: 'side', side: 'left' }, { variant: 'primary' }),
            V.button(`RIGHT (${right}) ▶`, { t: 'side', side: 'right' }, { variant: 'primary' }),
          ], { center: true, wrap: true }),
        ], { center: true });
      }
      return V.col([
        head,
        V.text(`Your team guessed ${state.guess}. ${TEAM_NAMES[1 - team]} is betting left or right…`, { size: 'lg', center: true }),
        spectrumLine,
        dialGrid({ guess: state.guess, target: isPsychic ? state.target : null, color: TEAM_COLORS[team] }, 'sm'),
      ], { center: true });
    }

    // reveal
    const r = state.result;
    const gotPts = mine ? r.pts : r.sidePts;
    return V.col([
      head,
      V.text(gotPts ? `+${gotPts} for ${TEAM_NAMES[team]}!` : `No points for ${TEAM_NAMES[team]} this round`, { size: 'xl', center: true, color: gotPts ? 'green' : 'red' }),
      V.text(`Target ${state.target} · Guess ${state.guess} · Off by ${r.diff}`, { center: true, muted: true }),
      spectrumLine,
      dialGrid({ guess: state.guess, target: state.target, color: TEAM_COLORS[state.active] }, 'sm'),
      V.text(`${TEAM_NAMES[0]} ${state.scores[0]} — ${state.scores[1]} ${TEAM_NAMES[1]}`, { center: true }),
    ], { center: true });
  },
};

// 21-cell dial. guess = team guess (outlined), target = revealed target (filled),
// pick = this player's own dial (filled with their team colour), action(i) makes cells tappable.
function dialGrid({ guess = null, target = null, pick = null, color, action = null }, size) {
  const near = (v, i) => v != null && Math.round(v / 5) === i;
  const cells = [];
  for (let i = 0; i < CELLS; i++) {
    const isTarget = near(target, i);
    const isGuess = near(guess, i);
    const isPick = near(pick, i);
    cells.push({
      label: String(i * 5),
      bg: isTarget ? 'green' : isPick ? color : (isGuess && pick == null ? color : '#1f2b45'),
      outline: isGuess,
      textColor: isTarget || isPick || (isGuess && pick == null) ? '#0b0f1a' : undefined,
      action: action ? action(i) : undefined,
    });
  }
  // TV: one 21-cell line; phone: folded into 3 rows of 7 so cells stay tappable.
  return size === 'lg' ? V.grid(CELLS, cells, { size: 'sm', gap: 4 }) : V.grid(7, cells, { size, gap: 4 });
}
