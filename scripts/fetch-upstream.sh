#!/bin/sh
# Fetches upstream letterlift into build/upstream and applies patches/.
#   scripts/fetch-upstream.sh          the pinned release (upstream.lock), checked against its commit
#   scripts/fetch-upstream.sh <ref>    any tag, branch or commit (e.g. main, to see that patches still apply)
# A patch upstream already has (it applies in reverse) is skipped.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
tag=$(sed -n 's/^tag=//p' "$ROOT/upstream.lock")
commit=$(sed -n 's/^commit=//p' "$ROOT/upstream.lock")
ref=${1:-$tag}
dir="$ROOT/build/upstream"
rm -rf "$dir"
git clone -q https://github.com/pravin/letterlift "$dir"
git -C "$dir" -c advice.detachedHead=false checkout -q "$ref"
if [ "$ref" = "$tag" ] && [ "$(git -C "$dir" rev-parse HEAD)" != "$commit" ]; then
  echo "upstream $tag is $(git -C "$dir" rev-parse HEAD), not the pinned $commit" >&2
  exit 1
fi
for p in "$ROOT"/patches/*.patch; do
  [ -e "$p" ] || continue
  if git -C "$dir" apply --check "$p" 2>/dev/null; then
    git -C "$dir" apply "$p"
    echo "applied $(basename "$p")"
  elif git -C "$dir" apply --check -R "$p" 2>/dev/null; then
    echo "skipped $(basename "$p") (upstream has it)"
  else
    echo "patch $(basename "$p") doesn't apply to $ref" >&2
    exit 1
  fi
done
echo "$ref $(git -C "$dir" rev-parse HEAD)" > "$ROOT/build/upstream.ref"
