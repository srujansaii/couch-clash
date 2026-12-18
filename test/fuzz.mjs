// Fuzz every game: random legal play from phones, bots, and advancing timers.
// Usage: node test/fuzz.mjs [gameId] [--steps N] [--seed S] [--runs R]
import { GAMES } from '../js/core/games.js';
import { Room } from '../js/core/room.js';
import { makeRng } from '../js/core/rng.js';
import { validateView, collectActions } from '../js/core/view.js';

const args = process.argv.slice(2);
const only = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')) && a !== '--file');
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? Number(args[i + 1]) : d; };
const STEPS = opt('steps', 4000);
const RUNS = opt('runs', 3);
const SEED0 = opt('seed', 1);

const WORDS = ['apple', 'banana', 'cat', 'dog', 'elephant', 'fish', 'green', 'house', 'ice', 'jump', 'kite', 'lemon', 'moon', 'night', 'ocean', 'pizza', 'queen', 'river', 'sun', 'tree', 'yes', 'no', '7', '12', '42', 'a', 'the end', 'paris', 'blue', 'red'];
function fakeStrokes(rng) {
  const n = 1 + rng.int(4), out = [];
  for (let i = 0; i < n; i++) { const p = []; const k = 2 + rng.int(6); for (let j = 0; j < k; j++) p.push(rng.int(400), rng.int(300)); out.push({ c: '#111', w: 6, p }); }
  return out;
}
function synth(a, rng) {
  if (a.kind === 'input') {
    let text = a.numeric ? String(rng.int(100)) : rng.pick(WORDS);
    if (rng.chance(0.1)) text = 'x'.repeat(200);
    if (rng.chance(0.05)) text = '<script>alert(1)</script>';
    if (a.maxLen) text = text.slice(0, a.maxLen);
    return { ...a.action, text };
  }
  if (a.kind === 'draw') return { ...a.action, strokes: fakeStrokes(rng) };
  return a.action;
}
function checkSerializable(state, g) {
  const s = JSON.stringify(state);
  const back = JSON.parse(s);
  if (JSON.stringify(back) !== s) throw new Error(`${g.id}: state not stable under JSON round trip`);
  if (s.length > 2_000_000) throw new Error(`${g.id}: state too large (${s.length} bytes)`);
}

let failures = 0;
// --file js/games/x.js tests one module directly (does not load the registry).
const fileIdx = args.indexOf('--file');
let pool = GAMES;
if (fileIdx >= 0) {
  const { pathToFileURL } = await import('node:url');
  const path = await import('node:path');
  pool = [(await import(pathToFileURL(path.resolve(args[fileIdx + 1])).href)).default];
}
const games = pool.filter((g) => !only || g.id === only);
if (!games.length) { console.error('No such game', only); process.exit(1); }

for (const g of games) {
  const t0 = Date.now();
  let finished = 0, totalSteps = 0;
  const counts = new Set([g.players[0], g.players[1], Math.min(g.players[1], Math.max(g.players[0], 3)), Math.min(g.players[1], Math.max(g.players[0], 4))]);
  let run = 0;
  outer: for (const nPlayers of counts) {
    for (let r = 0; r < RUNS; r++, run++) {
      const seed = SEED0 + run * 7919;
      const rng = makeRng(seed);
      let now = 1_700_000_000_000;
      const room = new Room({ code: 'TEST', games: [g], rng: makeRng(seed + 1), now: () => now });
      room.botDelayMs = 0;
      const humans = Math.max(1, nPlayers - (g.bots ? rng.int(nPlayers) : 0));
      for (let i = 0; i < humans; i++) room.addPlayer({ token: 'tok' + i, name: 'P' + i, color: null });
      for (let i = humans; i < nPlayers; i++) room.addBot();
      try {
        room.startGame(g.id, room.leaderId);
        if (room.phase !== 'game') throw new Error('did not start: ' + room.lastError);
        const humansIds = room.gamePlayers.filter((p) => !p.bot).map((p) => p.id);
        let step = 0, idleTicks = 0;
        for (; step < STEPS && room.phase === 'game'; step++) {
          // every so often jump time forward to fire deadlines
          if (rng.chance(0.08)) now += 5000; else now += 100 + rng.int(300);
          room.tick();
          if (room.phase !== 'game') break;
          const board = room.boardView();
          validateView(board);
          const pid = rng.pick(humansIds);
          const view = room.phoneView(pid);
          validateView(view);
          const acts = collectActions(view);
          if (acts.length && rng.chance(0.9)) {
            const a = rng.pick(acts);
            room.dispatch(pid, { t: 'act', a: synth(a, rng) });
            idleTicks = 0;
          } else {
            idleTicks++;
            // garbage actions must be ignored, never crash
            if (rng.chance(0.05)) room.dispatch(pid, { t: 'act', a: { t: rng.pick(['nope', 'drop', 'pick', 'play', 'buzz', 'answer', 'vote']), i: rng.int(99), col: rng.int(99), id: 'bogus', text: 'zzz' } });
          }
          if (step % 97 === 0) checkSerializable(room.state, g);
          if (idleTicks > 2000) { now += 60000; }
          if (room.lastError) throw new Error('room error: ' + room.lastError);
        }
        totalSteps += step;
        if (room.phase === 'game') {
          // Give timers a big push, then give up.
          for (let k = 0; k < 400 && room.phase === 'game'; k++) {
            now += 10000; room.tick();
            for (const pid of humansIds) { const acts = collectActions(room.phoneView(pid)); if (acts.length) room.dispatch(pid, { t: 'act', a: synth(rng.pick(acts), rng) }); }
          }
        }
        if (room.phase !== 'results') throw new Error(`never ended after ${step} steps (players=${nPlayers}, seed=${seed})`);
        // results view must render for everyone
        validateView(room.boardView());
        for (const pid of humansIds) validateView(room.phoneView(pid));
        if (!room.results || !Array.isArray(room.results.winners)) throw new Error('bad results');
        // play again should work
        room.dispatch(room.leaderId, { t: 'again' });
        if (room.phase !== 'game') throw new Error('play again failed: ' + room.lastError);
        room.dispatch(room.leaderId, { t: 'end' });
        if (room.phase !== 'results') throw new Error('end game failed');
        room.dispatch(room.leaderId, { t: 'lobby' });
        if (room.phase !== 'lobby') throw new Error('back to lobby failed');
        finished++;
      } catch (e) {
        failures++;
        console.error(`✗ ${g.id} (players=${nPlayers}, seed=${seed}): ${e.stack || e}`);
        break outer;
      }
    }
  }
  if (finished) console.log(`✓ ${g.id.padEnd(14)} ${finished} games, ${totalSteps} steps, ${Date.now() - t0}ms`);
}
console.log(failures ? `\n${failures} game(s) failed` : `\nAll ${games.length} games passed`);
process.exit(failures ? 1 : 0);
