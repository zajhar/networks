#!/bin/bash
# usage: scripts/r2-batch.sh <concept> <file...>   (files in ../runs/r2/out, *.txt; name = r2-<basename>)
cd "$(dirname "$0")/.."
concept=$1; shift; names=()
for f in "$@"; do b=$(basename "$f" .txt); n="r2-$b"
  npx tsx scripts/compile.ts "$concept" "$f" "$n" >/dev/null 2>../runs/r2/out/$b.compile.err && names+=("$n") || echo "COMPILE FAIL $b"
done
npx tsx scripts/shot.ts "${names[@]}" >/dev/null && echo "shot ${#names[@]}"
