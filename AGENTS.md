# Agent guide

Read `docs/AGENT-CONTEXT.md` first (how the engine, page and Worker fit together), then `README.md`,
`CONTRIBUTING.md` and `SECURITY.md`.

## Rules
- **Puzzles must stay upstream's.** The engine is upstream letterlift's Rust (github.com/pravin/letterlift), built as
  WebAssembly. Never rewrite it or change which puzzle a number or date gives; changes to upstream code go in
  `patches/` (small, upstream's style, meant to be offered upstream). `sh scripts/check-parity.sh` must pass.
- **Security first, features intact.** Keep the strict CSP: no inline scripts or styles (not even `style=`
  attributes), nothing from other origins; text from players only ever as text. Keep the race server authoritative
  and the properties in `SECURITY.md`.
- **The page stays plain ES modules** with no build step and no runtime dependencies.
- **No secrets or install-specific details** (accounts, domains other than examples) in this repository: a real
  install keeps its config elsewhere (`docs/DEPLOY.md`).
- **Before a change is done**: `sh scripts/build.sh`, `sh scripts/check-parity.sh`,
  `cd worker && npx tsc && npx vitest run`, and the end-to-end tests in `test/` against `npx wrangler dev`.
- Commits: one change each, saying why.
