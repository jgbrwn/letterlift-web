#!/bin/sh
# Builds the engine (upstream's Rust with patches/, as WebAssembly) into
# worker/public/letterlift.wasm, with upstream's word-list notice beside it.
# Fetches upstream first when build/upstream is missing or the pin changed.
# Needs Rust with the wasm32-unknown-unknown target.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
tag=$(sed -n 's/^tag=//p' "$ROOT/upstream.lock")
if [ ! -f "$ROOT/build/upstream.ref" ] || [ "$(cut -d' ' -f1 "$ROOT/build/upstream.ref")" != "$tag" ]; then
  sh "$ROOT/scripts/fetch-upstream.sh"
fi
cd "$ROOT/engine"
cargo build --locked --release --target wasm32-unknown-unknown
cp target/wasm32-unknown-unknown/release/letterlift_engine.wasm "$ROOT/worker/public/letterlift.wasm"
cp "$ROOT/build/upstream/src/words/SCOWL-Copyright.txt" "$ROOT/worker/public/SCOWL-Copyright.txt"
echo "built worker/public/letterlift.wasm ($(wc -c < "$ROOT/worker/public/letterlift.wasm") bytes) from upstream $(cat "$ROOT/build/upstream.ref")"
