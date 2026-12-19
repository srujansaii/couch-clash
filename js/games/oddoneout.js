import { V } from '../core/view.js';
import { ODD_SETS } from '../data/oddwords.js';
import { fmtList, winnersByScore } from '../core/util.js';

const ROUNDS = 3;
const CLUE_ROUNDS = 2;
const CLUE_MS = 30000;
const VOTE_MS = 45000;
const GUESS_MS = 20000;
const REVEAL_MS = 6000;
const MAX_LEN = 20;
const TIMEOUT_CLUE = '…';

const clean = (t) => (typeof t === 'string' ? t.replace(/[\u0000-\u001f<>]/g, '').trim().split(/\s+/)[0].slice(0, MAX_LEN) : '');
const active = (p) => p.bot || p.connected !== false;

export default {
  id: 'oddoneout',
  name: 'Odd One Out',
  emoji: '🕵️',
  category: 'party',
  players: [3, 10],
  bots: false,
  minutes: 10,
  blurb: 'Everyone knows the secret word except one player. Find the faker.',
  howTo: ['Everyone gets a secret word on their phone, except the Odd One, who only sees the category.', 'In turn, each player types a one-word clue about the secret word. Be clear enough for the group but vague enough to fool the Odd One.', 'After two clue rounds, everyone votes for who they think the Odd One is.', 'Catch the Odd One and the group scores 2 each; the Odd One can still earn 2 by guessing the word. Escape unnoticed and the Odd One scores 3.', 'Three rounds with a different Odd One each time.'],

  setup(ctx) {
    const scores = {};
    for (const p of ctx.players) scores[p.id] = 0;
    const order = ctx.rng.shuffle(ctx.players.map((p) => p.id));
    const state = { round: 0, sets: ctx.rng.shuffle(ODD_SETS).slice(0, ROUNDS), oddOrder: order, scores };
    startRound(state, ctx);
    return state;
  },
  act(state, pid, action, ctx) {
    if (state.over || !action) return;
    if (state.phase === 'clue' && action.t === 'clue') {
      if (currentCluer(state, ctx) !== pid) return;
      const text = clean(action.text);
      if (!text) return;
      state.clues[state.clueRound].push({ pid, text });
      advanceClue(state, ctx);
      return;
    }
    if (state.phase === 'vote' && action.t === 'vote') {
      if (state.votes[pid] != null) return;
      const target = String(action.pid || '');
      if (target === pid || !ctx.player(target)) return;
      state.votes[pid] = target;
      if (ctx.players.every((p) => !active(p) || state.votes[p.id] != null)) tallyVotes(state, ctx);
      return;
    }
    if (state.phase === 'guess' && action.t === 'guess') {
      if (pid !== state.odd || state.guess != null) return;
      const i = Number(action.i);
      if (!Number.isInteger(i) || i < 0 || i >= 6) return;
      state.guess = i;
      if (i === state.wordIdx) { state.scores[pid] += 2; state.oddGained = 2; }
      reveal(state, ctx);
    }
  },
  tick(state, ctx) {
    if (state.over) return;
    if (state.phase === 'clue') {
      const cur = currentCluer(state, ctx);
      const p = cur && ctx.player(cur);
      if (ctx.now >= state.deadline || (p && !active(p))) {
        state.clues[state.clueRound].push({ pid: cur, text: TIMEOUT_CLUE });
        advanceClue(state, ctx);
      }
      return;
    }
    if (ctx.now < state.deadline) return;
    if (state.phase === 'vote') tallyVotes(state, ctx);
    else if (state.phase === 'guess') reveal(state, ctx);
    else if (state.phase === 'reveal') nextRound(state, ctx);
  },
  board(state, ctx) {
    const set = state.sets[state.round];
    const head = V.row([V.badge(`Round ${state.round + 1} of ${ROUNDS}`), V.badge(set.category, 'gray'), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined })], { center: true, wrap: true });
    const clueRows = ctx.players.map((p) => {
      const c = state.clues.map((list) => { const e = list.find((x) => x.pid === p.id); return e ? e.text : ''; }).filter(Boolean);
      return { name: p.name, color: p.color, score: c.length, note: c.join('  ·  ') || '—', highlight: state.phase === 'clue' && currentCluer(state, ctx) === p.id };
    });
    if (state.phase === 'clue') {
      const cur = currentCluer(state, ctx);
      return V.col([
        head,
        V.title(`Clue round ${state.clueRound + 1}`, `${ctx.name(cur)} is typing a one-word clue…`),
        V.scores(clueRows),
      ], { center: true });
    }
    if (state.phase === 'vote') {
      const voted = Object.keys(state.votes).length;
      return V.col([
        head,
        V.title('Who is the Odd One?', `Vote on your phone — ${voted} of ${ctx.players.length} voted`),
        V.scores(clueRows),
      ], { center: true });
    }
    if (state.phase === 'guess') {
      return V.col([
        head,
        V.title(`${ctx.name(state.odd)} was the Odd One!`, 'Caught! Now they get one guess at the secret word…'),
        V.grid(3, set.words.map((w) => ({ label: w, bg: '#1f2b45' })), { size: 'md', gap: 10, maxWidth: 800 }),
      ], { center: true });
    }
    const top = ctx.players.map((p) => ({ name: p.name, color: p.color, score: state.scores[p.id] })).sort((a, b) => b.score - a.score);
    return V.col([
      head,
      V.title(`${ctx.name(state.odd)} was the Odd One`, state.caught ? (state.oddGained ? 'Caught, but guessed the word! +2 for the Odd One, +2 for the group.' : 'Caught! +2 for everyone else.') : 'Escaped! +3 for the Odd One.'),
      V.text(`The secret word was ${set.words[state.wordIdx]}`, { size: 'lg', center: true, color: 'green' }),
      state.guess != null ? V.text(`${ctx.name(state.odd)} guessed ${set.words[state.guess]}`, { center: true, muted: true }) : null,
      V.scores(top),
    ], { center: true });
  },
  phone(state, pid, ctx) {
    const set = state.sets[state.round];
    const odd = pid === state.odd;
    const head = V.row([V.badge(`R${state.round + 1}/${ROUNDS}`), V.timer(state.deadline, { label: state.phase === 'reveal' ? 'next' : undefined }), V.badge(`${state.scores[pid]} pts`, 'gray')], { center: true });
    const secret = state.phase === 'reveal' || !odd
      ? V.text(`${set.category}: ${set.words[state.wordIdx]}`, { center: true, bold: true, color: 'green' })
      : V.text(`You are the Odd One. Blend in! (${set.category})`, { center: true, bold: true, color: 'orange' });
    if (state.phase === 'clue') {
      const cur = currentCluer(state, ctx);
      if (cur === pid) {
        return V.col([
          head,
          V.text('Your turn: type a one-word clue', { size: 'lg', center: true }),
          secret,
          V.input({ t: 'clue' }, { key: `c${state.round}-${state.clueRound}`, placeholder: 'One word…', maxLen: MAX_LEN, submitLabel: 'Send clue' }),
        ], { center: true });
      }
      return V.col([head, V.text(`Waiting for ${ctx.name(cur)}'s clue…`, { size: 'lg', center: true }), secret, cluesSoFar(state, ctx)], { center: true });
    }
    if (state.phase === 'vote') {
      if (state.votes[pid] != null) return V.col([head, V.text(`You voted for ${ctx.name(state.votes[pid])}. Waiting…`, { size: 'lg', center: true }), secret, cluesSoFar(state, ctx)], { center: true });
      return V.col([
        head,
        V.text(odd ? 'Vote for someone else to stay hidden!' : 'Tap who you think is the Odd One', { size: 'lg', center: true }),
        secret,
        V.grid(2, ctx.players.filter((p) => p.id !== pid).map((p) => ({ label: p.name, bg: p.color, textColor: '#0b0f1a', action: { t: 'vote', pid: p.id } })), { size: 'md', gap: 8 }),
        cluesSoFar(state, ctx),
      ], { center: true });
    }
    if (state.phase === 'guess') {
      if (odd) {
        return V.col([
          head,
          V.text('You were caught! Guess the secret word for 2 points', { size: 'lg', center: true }),
          V.grid(2, set.words.map((w, i) => ({ label: w, bg: 'blue', textColor: '#0b0f1a', action: { t: 'guess', i } })), { size: 'md', gap: 8 }),
        ], { center: true });
      }
      return V.col([head, V.text(`${ctx.name(state.odd)} was caught and is guessing the word…`, { size: 'lg', center: true }), secret], { center: true });
    }
    const gained = odd ? (state.oddGained || 0) : (state.caught ? 2 : 0);
    return V.col([
      head,
      V.text(gained ? `+${gained}` : 'No points this round', { size: 'xl', center: true, color: gained ? 'green' : 'red' }),
      V.text(odd ? (state.caught ? 'You were caught!' : 'You escaped!') : `${ctx.name(state.odd)} was the Odd One`, { center: true }),
      secret,
      V.text(`You have ${state.scores[pid]} points`, { center: true, muted: true }),
    ], { center: true });
  },
};

function cluesSoFar(state, ctx) {
  const items = [];
  state.clues.forEach((list) => list.forEach((c) => items.push(V.badge(`${ctx.name(c.pid)}: ${c.text}`, 'gray'))));
  return items.length ? V.row(items, { center: true, wrap: true }) : null;
}
function currentCluer(state, ctx) {
  const p = ctx.players[state.cluer];
  return p ? p.id : null;
}
function startRound(state, ctx) {
  const n = ctx.players.length;
  state.odd = state.oddOrder[state.round % n];
  state.wordIdx = ctx.rng.int(6);
  state.phase = 'clue';
  state.clueRound = 0;
  state.cluer = 0;
  state.clues = [[], []];
  state.votes = {};
  state.caught = false;
  state.guess = null;
  state.oddGained = 0;
  state.deadline = ctx.now + CLUE_MS;
}
function advanceClue(state, ctx) {
  state.cluer++;
  if (state.cluer >= ctx.players.length) {
    state.cluer = 0;
    state.clueRound++;
    if (state.clueRound >= CLUE_ROUNDS) {
      state.phase = 'vote';
      state.deadline = ctx.now + VOTE_MS;
      return;
    }
  }
  state.deadline = ctx.now + CLUE_MS;
}
function tallyVotes(state, ctx) {
  const count = {};
  for (const t of Object.values(state.votes)) count[t] = (count[t] || 0) + 1;
  const max = Math.max(0, ...Object.values(count));
  state.caught = max > 0 && count[state.odd] === max;
  if (state.caught) {
    for (const p of ctx.players) if (p.id !== state.odd) state.scores[p.id] += 2;
    state.phase = 'guess';
    state.deadline = ctx.now + GUESS_MS;
  } else {
    state.scores[state.odd] += 3;
    state.oddGained = 3;
    reveal(state, ctx);
  }
}
function reveal(state, ctx) {
  state.phase = 'reveal';
  state.deadline = ctx.now + REVEAL_MS;
}
function nextRound(state, ctx) {
  if (state.round + 1 >= ROUNDS) {
    const winners = winnersByScore(state.scores);
    state.over = { winners, scores: { ...state.scores }, summary: `${fmtList(winners.map((w) => ctx.name(w)))} finished on top with ${state.scores[winners[0]]} points.` };
    return;
  }
  state.round++;
  startRound(state, ctx);
}
