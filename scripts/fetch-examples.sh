#!/usr/bin/env bash
# Fetches the examples from examples/webapp/ of Kind 2 into public/examples/:
# one <Name>.luce each, and their names, sorted, in index.json.
#
# EXAMPLES_REPO and EXAMPLES_REF choose where to get them from. The default is
# the main branch of kind2-mc/kind2.
set -euo pipefail

REPO=${EXAMPLES_REPO:-https://github.com/kind2-mc/kind2.git}
REF=${EXAMPLES_REF:-main}
DIR=examples/webapp

root=$(cd "$(dirname "$0")/.." && pwd)
out=$root/public/examples
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

git clone --quiet --depth 1 --branch "$REF" --filter=blob:none --sparse "$REPO" "$tmp/kind2"
git -C "$tmp/kind2" sparse-checkout set "$DIR"

rm -rf "$out"
mkdir -p "$out"
shopt -s nullglob
files=("$tmp/kind2/$DIR"/*.luce)
if [ ${#files[@]} -eq 0 ]; then
  echo "No examples in $DIR of $REPO at $REF" >&2
  exit 1
fi
cp "${files[@]}" "$out/"

names=()
for f in "${files[@]}"; do names+=("$(basename "$f" .luce)"); done
printf '%s\n' "${names[@]}" | LC_ALL=C sort | jq -R . | jq -s . > "$out/index.json"
echo "Fetched ${#names[@]} examples from $REPO at $REF"
