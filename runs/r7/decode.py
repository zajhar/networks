# decode blind pairwise judge output (runs/r7/judge/scores-*.txt) with judge-key.json -> per-variant table
import json, re, sys, collections
import os
key = json.load(open(os.environ.get('KEY', 'runs/r7/judge-key.json')))
res = collections.defaultdict(list)
for f in sys.argv[1:]:
    judge = f.split('scores-')[-1].replace('.txt', '')
    for line in open(f):
        m = re.match(r'CASE ([pqc]\d+): A=(\d+) B=(\d+) \| winner=(A|B|tie)', line.strip())
        if not m: continue
        n, a, b, w = m.group(1), int(m.group(2)), int(m.group(3)), m.group(4)
        k = key[n]; var = a if k['A'] != 'base' else b; base = b if k['A'] != 'base' else a
        won = 'tie' if w == 'tie' else ('var' if k[w] != 'base' else 'base')
        res[k['variant']].append((judge, k['case'], var, base, won))
for v, rows in res.items():
    W = sum(r[4] == 'var' for r in rows); L = sum(r[4] == 'base' for r in rows); T = len(rows) - W - L
    d = sum(r[2] - r[3] for r in rows) / len(rows)
    print(f'{v:4} W{W} L{L} T{T}  mean diff {d:+.2f}  ' + '; '.join(f'{r[0][:1]}:{r[1]} {r[2]}-{r[3]}' for r in rows))
