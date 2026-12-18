# Contributing

Thanks for helping! A few things to know:

- **letterlift itself is upstream.** The puzzles, word lists and rules are
  [pravin/letterlift](https://github.com/pravin/letterlift); fixes there help everyone (the terminal game too). This
  repository is the web version around it.
- **Changes to upstream code** go in `patches/` as small `git format-patch` files, each meant to be offered upstream
  and dropped once upstream has it (`scripts/fetch-upstream.sh` skips a patch upstream already has). Follow upstream's
  style (`cargo fmt`, `cargo clippy -- -D warnings`, tests).
- **Puzzles must stay upstream's.** Anything that would change which puzzle a number or a date gives is a change for
  upstream, not here. `sh scripts/check-parity.sh` must pass.
- **The Worker and page**: `cd worker && npm ci && npx tsc && npx vitest run`. The page is plain ES modules with no
  build step and no dependencies; keep it that way, and keep the security properties in [SECURITY.md](SECURITY.md).
- **End to end** (`test/`): `npm ci && npx playwright install --with-deps chromium webkit && BASE=<a deploy> npx playwright test`.
- Commits: one change each, saying why. By contributing you agree your work is licensed GPL-3.0-or-later.
