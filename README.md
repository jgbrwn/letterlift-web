# letterlift-web

**[letterlift](https://github.com/pravin/letterlift)**, the word-ladder puzzle for the terminal, **in your browser**,
with races against a friend or a stranger. Hosted on Cloudflare.

Climb from one word to another, one letter at a time: `GLOW → FLOW → FLEW → FLEE → GLEE → GLUE → CLUE`. Every step
has to be a real word. Can you match par, the fewest steps possible?

This is upstream's own engine, not a rewrite: its Rust (word lists, puzzle generation, rules, hints, shortest routes)
built as WebAssembly with one small patch (`patches/`, offered upstream). So puzzle numbers and the daily puzzle are
the same as in the terminal: `letterlift --puzzle 9930011` and `/p/9930011` are the same GLOW → CLUE.

```
 Browser                                          Cloudflare (worker/)
 ├─ the page (public/: HTML, CSS, ES modules) ─── /, /p/<n>, /daily/<n>, /c/<from>/<to>, /r/<code>
 ├─ letterlift.wasm: every solo game, offline     static files
 └─ a WebSocket per race  ─────────────────────── /api/rooms, /api/quick: a Durable Object per race room,
                                                  checking every step with the same letterlift.wasm
```

| | | |
| :---: | :---: | :---: |
| ![Climbing GLOW to CLUE on a phone](docs/img/phone.png) | ![A race: your ladder, and your opponent's as only the letters that match](docs/img/race-phone.png) | ![A race room](docs/img/lobby.png) |
| Puzzle 9930011 on a phone | A race (opponent on top) | A race room |

![A race on a computer: your ladder, your opponent's beside it](docs/img/race.png)

![After a race: both ladders and a shortest route](docs/img/results.png)

<details><summary>More: solved at par, no-colour mode</summary>

![Solved at par](docs/img/solved.png)
![No-colour mode](docs/img/no-colour.png)

</details>

## Play

- **Daily puzzle** at `/` (4 letters, medium, the same for everyone by local date; `/daily/<n>` for older ones),
  **new puzzles** (4 or 5 letters; easy, medium, hard), **puzzle numbers** (`/p/<number>`) and **your own puzzles**
  (`/c/cold/warm`).
- Keys as in the terminal: letters, **Enter** climbs, **Backspace** deletes or takes back a step, **?** hint,
  **!** reveal, **Esc** menu. Phones get an on-screen keyboard.
- **No colour** mode (menu): `<X>` goal, `[X]` matches the goal, as upstream's `--no-color`.
- Statistics and streaks as upstream's (the same fields as its `stats.json`), in your browser. A reload, or opening
  the site again, goes back to the game you were playing.
- **Install it** (the browser's *Install app* / *Add to Home Screen*): solo play works offline.

### Races

Two players, the same puzzle at the same time. **Find an opponent** pairs you with whoever is waiting for the same
length and difficulty; **Race a friend** makes a room to send a link (or its code) to. You see your opponent's
ladder only as which letters match the goal; both ladders are shown at the end. Fewest steps wins, each hint counting
as a step; time breaks ties. The server checks every step; a reload or a dropped connection rejoins as the same
player. Rooms close after two hours unused.

## Run your own

See [docs/DEPLOY.md](docs/DEPLOY.md). In short: `sh scripts/build.sh`, your own `wrangler.jsonc`, `wrangler deploy`.

## Layout

| Path | What |
|---|---|
| `engine/` | The engine for JavaScript: upstream's crate (built without its terminal UI) behind a small C ABI |
| `patches/` | Changes to upstream carried here until upstream has them |
| `upstream.lock` | The upstream release built, and its commit |
| `worker/public/` | The page: `app.js` (solo, menus), `race.js`, `ui.js`, `stats.js`, `engine.js` (the wasm's JavaScript side, shared with the Worker), service worker |
| `worker/src/` | The Worker: `index.ts` (files, API), `room.ts` (a race room), `match.ts` (race rules), `matchmaker.ts` |
| `scripts/` | Fetch upstream and apply patches, build, check the wasm gives upstream's exact puzzles |
| `test/` | End-to-end tests (Playwright; Chrome and Safari's WebKit, computer and phone) against a deploy |

## Development

```sh
sh scripts/build.sh                 # upstream + patches → worker/public/letterlift.wasm (Rust, wasm32-unknown-unknown)
sh scripts/check-parity.sh          # the wasm's puzzles = upstream's, natively
(cd worker && npm ci && npx tsc && npx vitest run && npx wrangler dev)
(cd test && npm ci && npx playwright install chromium webkit && npx playwright test)   # against wrangler dev
```

## Security

No accounts, no cookies, no analytics, nothing about you on the server: statistics stay in your browser. A race room
holds only the names typed in, the ladders and a random token per player (to rejoin), and deletes itself after two
hours unused. Strict Content Security Policy (everything from this site, nothing inline); the API takes requests only
from this site's own pages, rate-limited per IP. See [SECURITY.md](SECURITY.md).

## License

GPL-3.0-or-later, as letterlift. letterlift is by Pravin Paratey; this project is independent and not affiliated with
it. Word lists are derived from SCOWL, Copyright 2000-2018 by Kevin Atkinson and others (see NOTICE).
