# Context for agents working on letterlift-web (read first)

## The project
letterlift-web (this repo, public, GPL-3.0-or-later) is upstream letterlift (github.com/pravin/letterlift, a Rust
terminal word-ladder game) in the browser on Cloudflare, with two-player races. Live install:
https://letterlift.techpique.com (deployed from a private deployment repository that pins this one as a submodule).

- `engine/`: upstream's crate (path dependency on `build/upstream`, fetched by `scripts/fetch-upstream.sh` at
  `upstream.lock`, with `patches/` applied, built `--no-default-features`, i.e. without its TUI) behind a C ABI
  (`ll_*` exports). `worker/public/engine.js` is its JavaScript side, used by the page and by the Worker.
- Puzzle numbers, daily numbering, stats fields and wording mirror upstream (`config.rs` PuzzleNumber, `daily.rs`,
  `stats.rs`, `ui.rs`). Never change which puzzle a number/date gives: `scripts/check-parity.sh` must pass.
- `worker/public/`: plain ES modules, no build step, no dependencies. Strict CSP: no inline scripts or styles (not
  even `style=` attributes), same-origin only.
- `worker/src/`: `index.ts` (assets with SPA fallback, security headers, `/api/rooms`, `/api/quick`,
  `/api/rooms/<code>[/ws]`), `room.ts` (Durable Object `Room`, hibernating WebSockets), `match.ts` (pure race rules,
  unit-tested), `matchmaker.ts` (Durable Object pairing strangers).

## How we change upstream
Never fork. Changes to upstream are `patches/NNN-name.patch` (`git format-patch`), small, in upstream's style
(rustfmt, clippy -D warnings, tests), each offered upstream as a PR and dropped when merged.

## Checks
`sh scripts/build.sh && sh scripts/check-parity.sh`; `cd worker && npx tsc && npx vitest run`;
`cd test && npx playwright test` against `npx wrangler dev` (port 8787) or `BASE=<deploy>`.

## Rules
- Security first; no secrets in this repo (it needs none). Never print secret values.
- Public repo commits use identity jgbrwn <11037782+jgbrwn@users.noreply.github.com>; no private details of the
  owner's install beyond its public URL.
- Don't push or deploy unless your task says so.
