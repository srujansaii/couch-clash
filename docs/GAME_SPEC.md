# Couch Clash — game module contract

Every game is one ES module in `js/games/<id>.js` with a default export. The host
device (a TV or the host's phone) runs the game; phones only send actions and
render the view tree the host sends back. Games therefore contain **no DOM code**:
they are pure state + reducers + view builders, and run unchanged in Node for tests.

```js
import { V } from '../core/view.js';          // view builders
import { makeDeck, cardLabel } from '../core/cards.js'; // optional, card games

export default {
  id: 'dropfour',            // unique, lowercase, matches file name
  name: 'Drop Four',
  emoji: '🔴',
  category: 'board',         // 'party' | 'card' | 'board' | 'dice'
  players: [2, 2],           // [min, max]
  bots: true,                // can bots fill empty seats? (then bot() is required)
  minutes: 5,                // typical length, shown in the lobby
  blurb: 'One sentence shown on the game card.',
  howTo: ['Short rule line.', 'Another rule line.', '...'],

  // Build the initial state. ctx = { players, rng, now }
  //   players: [{ id, name, color, bot }]  (seat order = array order)
  //   rng:     { int(n), pick(arr), shuffle(arr) -> arr, chance(p) }
  //   now:     ms timestamp
  setup(ctx) { return { /* plain JSON-serializable object */ }; },

  // Apply one player action. MUTATE state in place. Ignore invalid actions
  // (return without changing anything) — never throw on bad input, because
  // phones can send stale actions. `action` is whatever you attached to a
  // button/cell in a view: { t: 'drop', col: 3 }.
  act(state, pid, action, ctx) {},

  // Optional: called every ~250ms by the host with ctx.now. Use for deadlines:
  // store absolute timestamps in state (state.deadline = ctx.now + 30000).
  tick(state, ctx) {},

  // Required when bots: true. Return an action for the bot `pid`, or null if it
  // is not the bot's turn / nothing to do. Called repeatedly with delays.
  bot(state, pid, ctx) { return null; },

  // Views. Return a view node (see below). Build them fresh every call; the
  // host diffs and only sends changes.
  board(state, ctx) {},        // the TV / shared screen
  phone(state, pid, ctx) {},   // one player's phone
};
```

## Ending a game

Set `state.over = { winners: [pid, ...], scores: { pid: number }, summary: 'text' }`.
`scores` is optional. The room then shows the results screen; the game's own
views are no longer called once `over` is set, so there is no need to build a
results view inside the game.

## Players leaving

`ctx.players` always has the players the game started with. A player who
disconnects keeps their seat; the room marks `ctx.players[i].connected = false`.
Games may skip disconnected players' turns if they want (optional). Leader can
always end the game from the menu.

## Timers

Never use `setTimeout`. Put absolute deadlines in state and compare against
`ctx.now` in `tick`. Use `V.timer(state.deadline)` in views so phones show a
countdown.

## View nodes

Create with the `V` helpers in `js/core/view.js`. All are plain objects.

| helper | renders as |
|---|---|
| `V.col(items, {center, gap})` / `V.row(items, {center, gap, wrap})` | flex containers |
| `V.title(text, sub?)` | big heading |
| `V.text(text, {size:'sm'|'md'|'lg'|'xl', muted, center, color, bold})` | paragraph |
| `V.badge(text, color?)` | small pill |
| `V.button(label, action, {variant:'primary'|'ghost'|'danger'|'soft', disabled, color, wide, small})` | tappable button; `action` sent to `act()` |
| `V.grid(cols, cells, {size:'sm'|'md'|'lg', gap})` | grid; cell = `{ label?, emoji?, color?, bg?, action?, disabled?, dim? }` |
| `V.cards(cards, {small, overlap})` | playing cards; card = `{ id, rank, suit, action?, selected?, faceDown?, disabled? }` |
| `V.input(action, {placeholder, maxLen, submitLabel, key, multiline, numeric})` | text field + submit; sends `{...action, text}` |
| `V.draw(action, {key, seconds, live})` | drawing canvas + Done; sends `{...action, strokes}`; with `live: true` it also sends `{...action, live: true, strokes}` (throttled) after every stroke so the TV can show the sketch as it grows |
| `V.sketch(strokes, {size})` | shows strokes someone drew |
| `V.timer(until, {label})` | countdown to host timestamp `until` |
| `V.scores(rows)` | scoreboard; row = `{ name, color, score, note?, highlight? }` |
| `V.players(items)` | chips; item = `{ name, color, status?, dim? }` |
| `V.dice(values, {held, action})` | dice; tapping die i sends `{...action, index:i}` |
| `V.progress(value, max)` | bar |
| `V.spacer(size?)` | empty space |
| `V.hr()` | divider |
| `V.hand(...)` alias of cards |

Colors: use player colours from `ctx.players[i].color` (CSS color strings) or
the named palette tokens `'red' 'orange' 'yellow' 'green' 'teal' 'blue' 'purple' 'pink' 'gray'`.

## Shared helpers

- `js/core/cards.js`: `makeDeck({jokers})` → `[{id, rank, suit}]` where rank is
  2..14 (11 J, 12 Q, 13 K, 14 A) and suit ∈ `'♠♥♦♣'`; `cardLabel(card)`, `rankName(rank)`.
- `js/core/util.js`: `nextIndex(i, n)`, `clamp`, `shuffleInPlace(arr, rng)`, `sum`, `maxBy`.
- `ctx.players` helpers: `ctx.player(pid)` returns the player object; `ctx.name(pid)`.

## Testing

`node test/fuzz.mjs` loads every game, creates rooms with min and max players
(bots where allowed), reads each phone view, collects every action it offers,
and fires random ones for thousands of steps. It fails on any thrown error, any
non-serializable state, a view that isn't valid, or a game that never ends when
timers are advanced. Write games so random play always terminates.

## Quality bar (every game)

- The phone always says what to do right now at the top ("Your turn: pick a column", "Waiting for Sam…") and shows the player's own score/hand. The TV never shows secret information.
- All timing via `state.deadline` + `tick()`; show `V.timer(state.deadline)`. Never `setTimeout`.
- `act()` ignores every invalid/stale action silently (wrong phase, wrong player, out-of-range index, bad types). Never throw. Sanitize text: trim, slice to max 60 chars, empty = no answer. Validate strokes arrays.
- Disconnected humans (`ctx.player(pid).connected === false`) never block: phases advance when all CONNECTED non-bot players have acted, or on the deadline; turn-based games auto-move for them on the deadline (same move the bot would make).
- End with `state.over = { winners, scores?, summary }`; `winners` is an array of pids (empty = draw).
- Must terminate under random play (the fuzz test fires random actions and jumps time); add a hard cap on rounds/turns as a safety net.
- State is plain JSON. All names, prompts, words and rule text are original writing.
- Verify: `node --check js/games/<id>.js && node test/fuzz.mjs --file js/games/<id>.js --steps 4000 --runs 3`, then `node scripts/build-registry.mjs`.

Lowest-score-wins games: pass the real totals and set `state.over.lowerIsBetter = true`; the results screen then sorts ascending and says "Lowest score wins".

Bots in creative games: writing games draw from a shared pool (`js/data/botquips.js`, per-fact `fakes` in `js/data/fibs.js`); drawing games build procedural doodles with `js/core/botart.js` (`doodleStroke` for live stroke-by-stroke drawing, `doodle` for a finished sketch). Bots should get the right answer only some of the time so humans can still win.
