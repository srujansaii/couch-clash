# 🛋️ Couch Clash

Party games on your phones, with the TV as the board. Trivia, drawing, bluffing,
word games, card games, board games and dice games — everyone plays on their own
phone, no app, no accounts, free.

**Play it:** https://srujansaii.github.io/couch-clash/

## How it works

1. **One device hosts.** Open `/#/board` on the TV's browser (or on a laptop plugged
   into the TV) — it shows a 5-letter room code and a QR code. Or tap *Host from this
   phone* and your phone runs the room.
2. **Everyone joins on their phone.** Type the code and a name, pick a colour. The
   first person in is the leader.
3. **Vote, then the leader taps Start.** The leader can add bots to fill seats, end a
   game, or remove players from the ☰ menu.
4. **Play.** Your cards, answers and moves stay on your phone; the TV shows the shared
   board. Phone dropped out? Open the same link again and you get your seat back.

Friends in another home can join with the link and open `/#/watch/CODE` on their own
TV to see the same board.

## The games

| Party (22) | Cards (9) | Board (17) | Dice (3) |
|---|---|---|---|
| Bingo Blitz, Buzz Quiz, Code Grid, Colour Clash, Count Up, Dial In, Echo, Fast Fingers, Fibbing, Hot Seat, Hue Hints, Majority Rules, Math Blitz, Mind Meld, Odd Emoji, Odd One Out, Quick Draw, Quip Clash, Reflex, Scramble, Sketch Chain, True or False | Bluff, Deal Street, Eights Wild, Fuse, Go Fish, Hearts, Hold'em, Six-Card Golf, Twenty-One | Block Baron, Castle Roads, Code Breaker, Containment, Dots & Boxes, Draughts, Drop Four, Fleet Battle, Flip Disc, Gem Market, Island Settlers, Mansion Mystery, Memory Match, Rail Routes, Suspect Lineup, Tic Tac Toe, Tile Runs | Bust or Bank, Five Dice, Liar's Dice |

1–16 players. Bots fill empty seats in 45 of the 51 games, including the drawing and writing ones; the six clue-giving and social-deduction games (Code Grid, Dial In, Hot Seat, Hue Hints, Mind Meld, Odd One Out) need real players.

## Architecture

- **No backend required.** The host device (TV or phone) runs the whole room in the
  browser (`js/core/room.js`). Phones connect to it over WebRTC data channels
  ([PeerJS](https://peerjs.com) with its free public broker for signalling) and only
  send inputs and receive view trees. That is why it can run on GitHub Pages for free.
- **Optional relay server.** `node server.js` serves the site and relays messages
  over WebSockets instead of WebRTC — use it for a LAN party with no internet, when a
  network blocks WebRTC, or if you prefer your own server (`PORT` env var, works on
  Render/Railway/Fly/any Node host). The client picks the relay automatically when
  the page is served by it.
- **Games are pure modules.** Each game in `js/games/` is state + reducers + view
  builders with no DOM, so the same code runs in the browser and in Node tests. See
  [`docs/GAME_SPEC.md`](docs/GAME_SPEC.md) to add one.
- **Views are JSON.** Games describe screens with a small set of nodes (buttons,
  grids, cards, inputs, drawing canvas, timers, scoreboards); `js/client/render.js`
  turns them into DOM on phones and the TV.

## Develop

```bash
npm install          # only needed for the optional server (ws)
npm start            # http://localhost:8080
npm test             # fuzz every game with random play + relay server smoke test
node scripts/build-registry.mjs   # after adding a game file
```

`node test/fuzz.mjs <gameId> --steps 5000 --runs 5` hammers one game with random legal
actions, disconnects and time jumps until it ends.

## Deploy your own

- **GitHub Pages:** fork, enable Pages on the `main` branch root. Done.
- **Node host:** `npm install && npm start`.

## Licence

MIT. Game rules of classic public-domain games (crazy eights, blackjack, hearts,
reversi, draughts, dots and boxes, yacht dice, liar's dice…) are implemented from
scratch; all question banks, prompts and word lists are original.
