#!/bin/bash
# route every delta + controls, then check
cd "$(dirname "$0")/../../app"
for c in p1-r1 p1-r2 p2-r1 p2-r2 p3-r1 p3-r2 big; do
  npx tsx scripts/llm-engine.ts route $c ../runs/r5/delta/empty.json r5-CODE-$c >/dev/null 2>&1 || echo "FAIL CODE $c"
  for m in png text thumb schema; do
    f=../runs/r5/delta/$m-$c.json
    [ -f $f ] && { npx tsx scripts/llm-engine.ts route $c $f r5-$m-$c > ../runs/r5/delta/$m-$c.route.log 2>&1 || echo "FAIL $m $c"; } || echo "MISSING $m $c"
  done
done
for c in p1-r1 p1-r2 p2-r1 p2-r2 p3-r1 p3-r2 big; do for a in CODE png text thumb schema; do
  npx tsx scripts/llm-engine.ts check r5-$a-$c 2>&1 | grep '^{' || echo "ERR r5-$a-$c"; done; done > ../runs/r5/check.jsonl
echo done
