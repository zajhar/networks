# Decode blind scores: python3 runs/r10/decode.py runs/r10/scores-*.txt
import json, re, sys, collections, os
key = json.load(open(os.environ.get('R10_KEY', 'runs/r10/judge-key.json')))
S = collections.defaultdict(list); best = collections.Counter(); per = collections.defaultdict(dict)
for f in sys.argv[1:]:
    j = f.split('-')[-1].split('.')[0]
    for line in open(f):
        m = re.match(r'\s*([CD]\d):\s*(.*?)\|\s*best=([A-G])', line)
        if not m: continue
        c = m.group(1)
        for L, v in re.findall(r'([A-G])=(\d+)', m.group(2)):
            a = key[c][L]; S[a].append(int(v)); per[c].setdefault(a, []).append(int(v))
        best[key[c][m.group(3)]] += 1
arms = sorted(S, key=lambda a: -sum(S[a]) / len(S[a]))
print('| strategy | mean score (1-10) | best in case (of 20 judge-cases) |\n|---|---|---|')
for a in arms: print(f'| {a} | {sum(S[a])/len(S[a]):.2f} | {best[a]} |')
print('\n| case | ' + ' | '.join(arms) + ' |\n|---|' + '---|' * len(arms))
for c in sorted(per): print(f'| {c} | ' + ' | '.join(f"{sum(per[c][a])/len(per[c][a]):.1f}" if a in per[c] else '-' for a in arms) + ' |')
