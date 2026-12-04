#!/bin/bash
# usage: scripts/r3-batch.sh <concept> <file...>   (name = r3-<basename>; compile errors -> runs/r3/out/<b>.compile.err)
cd "$(dirname "$0")/.."
concept=$1; shift; names=()
for f in "$@"; do b=$(basename "$f" .txt); n="r3-$b"
  npx tsx scripts/compile.ts "$concept" "$f" "$n" >/dev/null 2>../runs/r3/out/$b.compile.err && names+=("$n") || echo "COMPILE FAIL $b"
done
npx tsx scripts/shot.ts "${names[@]}" >/dev/null && echo "shot ${#names[@]}"
