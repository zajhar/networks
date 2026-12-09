# Decode blind scores: python3 decode.py <key.json> <scores-a.txt> <scores-b.txt>
import json, sys
from collections import defaultdict
K = json.load(open(sys.argv[1])); key, same = K['key'], K['same']
norm = lambda a: {'h11':'h1','h12':'h1','h31':'h3','h32':'h3','fend1':'fend','fend2':'fend','full1':'full','full2':'full'}.get(a, a)
sc = defaultdict(lambda: defaultdict(list))
for f in sys.argv[2:]:
    for l in open(f):
        c, L, s = l.split()[:3]; a = key[c][L]
        for x in [a] + [x for g in same.get(c, []) if a in g for x in g if x != a]: sc[c][x].append(int(s))
for c in sc: print(c, '  '.join(f"{a}:{sum(v)/len(v):.1f}" for a, v in sorted(sc[c].items(), key=lambda t: -sum(t[1]) / len(t[1]))))
for grp, pick in [('series', lambda c: c[0] == 'S'), ('singles', lambda c: c[0] != 'S')]:
    agg = defaultdict(list)
    for c in sc:
        if pick(c):
            for a, v in sc[c].items(): agg[norm(a)].extend(v)
    print(grp, {a: round(sum(v) / len(v), 2) for a, v in sorted(agg.items(), key=lambda t: -sum(t[1]) / len(t[1]))})
