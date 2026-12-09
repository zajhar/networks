# Aggregate runs/r9/<concept>-<rep>/summary.json -> per-concept table + per-task pass matrix (runs/r9/results.md)
import json, glob, collections, os, sys
PRICE = {'pro': (2.0, 12.0), 'oneshotpro': (2.0, 12.0)}; FLASH = (0.75, 3.75)
runs = collections.defaultdict(list)
for f in sorted(glob.glob('runs/r9/*-[0-9]/summary.json')):
    s = json.load(open(f)); runs[s['concept']].append(s)
tasks = sorted({r['id'] for v in runs.values() for s in v for r in s['rows'] if r.get('kind', 'edit') == 'edit'})
order = sys.argv[1:] or sorted(runs)
L = ['| concept | runs | edit pass | per run | tokens in / out per run | model calls | time per run | est. $ per run |', '|---|---|---|---|---|---|---|---|']
for c in order:
    v = runs.get(c);
    if not v: continue
    p = sum(s['editPass'] for s in v); n = sum(s['edits'] for s in v)
    ti = sum(s['tokens']['input'] for s in v) / len(v); to = sum(s['tokens']['output'] for s in v) / len(v)
    calls = sum(s['tokens']['calls'] for s in v) / len(v); ms = sum(s['tokens']['ms'] for s in v) / len(v)
    pi, po = PRICE.get(c, FLASH)
    L.append(f"| {c} | {len(v)} | **{p}/{n} ({100*p/n:.0f}%)** | {', '.join(str(s['editPass']) for s in v)} | {ti/1000:.0f}k / {to/1000:.1f}k | {calls:.0f} | {ms/1000:.0f} s | {(ti*pi+to*po)/1e6:.2f} |")
L += ['', '| task | ' + ' | '.join(order) + ' |', '|---|' + '---|' * len(order)]
for t in tasks:
    row = []
    for c in order:
        v = runs.get(c, []); res = [r for s in v for r in s['rows'] if r['id'] == t]
        row.append(''.join('✓' if r['pass'] else '✗' for r in res) or '–')
    L.append(f'| {t} | ' + ' | '.join(row) + ' |')
fails = collections.defaultdict(list)
for c in order:
    for s in runs.get(c, []):
        for r in s['rows']:
            if not r['pass']: fails[c].append(f"{r['id']}: {'; '.join(r['fails'])[:160]}")
L += ['', '## Failure reasons']
for c in order:
    if fails[c]: L += [f'**{c}**', *[f'- {x}' for x in fails[c]], '']
open('runs/r9/results.md', 'w').write('\n'.join(L)); print('\n'.join(L[:len(order)+2+len(tasks)+3]))
