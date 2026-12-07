# Pairs: notes vs one and dec vs one, same prompt and rep index; shuffled A/B; key in runs/r8/judge-key.json
import json,random,shutil,os
random.seed(8081); pairs=[]
for p in ['p1','p2','p3','p4']:
    for v in ['notes','dec']:
        for r in [1,2]: pairs.append((p,v,r))
random.shuffle(pairs); key={}; shutil.rmtree('runs/r8/judge',ignore_errors=True)
for i,(p,v,r) in enumerate(pairs):
    n=f'q{i+1:02d}'; d=f'runs/r8/judge/{n}'; os.makedirs(d); st=[v,'one']; random.shuffle(st); key[n]={'variant':v,'case':f'{p}-{r}'}
    for L,s in zip('AB',st): shutil.copy(f'screens/r8-{p}-{s}-{r}.png',f'{d}/{L}.png'); key[n][L]='base' if s=='one' else s
    shutil.copy(f'runs/prompts/{p}.txt',f'{d}/request.txt')
json.dump(key,open('runs/r8/judge-key.json','w'),indent=1)
