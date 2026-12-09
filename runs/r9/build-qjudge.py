# Blind grading set for the question tasks: every answer of every concept-rep, shuffled and anonymised.
# Writes runs/r9/qjudge/Qxx.md (question, ground truth, answers a1..aN) + runs/r9/qjudge-key.json
import json, glob, random, os, shutil
KEEP = {'base', 'lean', 'irops', 'snap2', 'think', 'pro', 'plan', 'best', 'bestplan', 'bestseq'}
random.seed(909); shutil.rmtree('runs/r9/qjudge', ignore_errors=True); os.makedirs('runs/r9/qjudge'); key = {}
for q in ['Q01','Q02','Q03','Q04','Q05','Q06','Q07']:
    ans = []
    for f in glob.glob(f'runs/r9/*-[0-9]/{q}.json'):
        if f.split('/')[2].rsplit('-', 1)[0] not in KEEP: continue
        d = json.load(open(f)); ans.append((f.split('/')[2], d['text'].strip(), d['says'][0], d['truth']))
    if not ans: continue
    random.shuffle(ans); key[q] = {}
    L = [f'# {q}', '', f'**Question:** {ans[0][2]}', '', f'**Ground truth (from the diagram source):** {ans[0][3]}', '']
    for i, (run, text, _, _) in enumerate(ans):
        k = f'a{i+1:02d}'; key[q][k] = run; L += [f'## {k}', text or '(empty answer)', '']
    open(f'runs/r9/qjudge/{q}.md', 'w').write('\n'.join(L))
json.dump(key, open('runs/r9/qjudge-key.json', 'w'), indent=1); print({q: len(v) for q, v in key.items()})
