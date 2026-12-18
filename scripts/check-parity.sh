#!/bin/sh
# The WebAssembly engine must give exactly upstream's puzzles: compares puzzles
# (start, goal, par and shortest route) for many seeds, every length and
# difficulty, from upstream built natively and from letterlift.wasm.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
seeds="0 1 2 3 7 42 999 4242 65535 123456 482913 993001 999999 1000001 1000049 1000365 4294967295 4294967296 9007199254"
out=$(mktemp)
trap 'rm -f "$out"' EXIT
(cd "$ROOT/engine" && cargo run -q --locked --release --example dump -- $seeds) > "$out"
node "$ROOT/scripts/parity.mjs" "$ROOT/worker/public" "$out"
