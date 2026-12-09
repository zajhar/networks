#!/bin/bash
# Round 9 matrix: each line = concept-name|bench args. Runs 3 concept processes at a time.
cd "$(dirname "$0")/../.."
run() { IFS='|' read -r name args <<< "$1"; for rep in $REPS; do npx tsx --env-file=.env scripts/r9/edit-bench.ts --concept "$name" --rep "$rep" $args 2>&1 | grep -E "^[a-z0-9]+-[0-9]+: edits" ; done; }
export -f run
printf '%s\n' "$@" | xargs -P 3 -I{} bash -c 'run "{}"'
