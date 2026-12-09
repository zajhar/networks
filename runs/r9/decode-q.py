# Decode blind answer grades (runs/r9/qscores-<judge>.txt) with qjudge-key.json -> mean score and hallucination rate per concept
import json, re, sys, collections
key = json.load(open('runs/r9/qjudge-key.json')); agg = collections.defaultdict(lambda: [0, 0, 0]); perq = collections.defaultdict(lambda: collections.defaultdict(list))
for f in sys.argv[1:]:
    for line in open(f):
        m = re.match(r'\s*(Q\d+):\s*(.*)', line)
        if not m: continue
        q = m.group(1)
        for a, sc, h in re.findall(r'(a\d+)=(\d)(H?)', m.group(2)):
            c = key[q][a].rsplit('-', 1)[0]; agg[c][0] += int(sc); agg[c][1] += 1; agg[c][2] += bool(h); perq[c][q].append(int(sc))
print('| concept | answers graded | mean score (0-2) | with a false fact |\n|---|---|---|---|')
for c, (s, n, h) in sorted(agg.items(), key=lambda x: -x[1][0] / x[1][1]):
    print(f'| {c} | {n} | {s/n:.2f} | {100*h/n:.0f}% |')
qs = sorted({q for c in perq for q in perq[c]})
print('\n| concept | ' + ' | '.join(qs) + ' |\n|---|' + '---|' * len(qs))
for c in sorted(perq): print(f'| {c} | ' + ' | '.join(f'{sum(perq[c][q])/len(perq[c][q]):.1f}' if perq[c][q] else '–' for q in qs) + ' |')
