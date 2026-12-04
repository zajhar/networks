import os,random,shutil,json
random.seed(13)
S='screens'; J='runs/r3/judge'; os.makedirs(J,exist_ok=True)
key={}
for p in ['p1','p2','p3']:
  items=[]
  def add(name,f):
    if os.path.exists(f): items.append((name,f))
    else: print('missing',f)
  for r in ['r1','r2']:
    if not (p=='p1' and r=='r1'):  # A-dsl-p1-r1 is the ANCHOR-7 content
      add(f'A-dsl-{p}-{r}',f'{S}/r2-A-dsl-{p}-{r}.png'); add(f'ENG-{p}-{r}',f'{S}/r3-ENG-{p}-{r}.png')
    for a in ['C-critic','R-few','T-ops','AM']: add(f'{a}-{p}-{r}',f'{S}/r3-{a}-{p}-{r}.png')
  for r in ['r1','r2','r3']: add(f'A-dsl3-{p}-{r}',f'{S}/r3-A-dsl3-{p}-{r}.png')
  add(f'PAR-{p}-r1',f'{S}/r3-PAR-{p}-r1.png')
  random.shuffle(items); nb=3
  for bi in range(nb):
    b=items[bi::nb]; d=f'{J}/{p}-b{bi+1}'; os.makedirs(d,exist_ok=True)
    shutil.copy(f'{S}/tier-rails-p1.png',f'{d}/ANCHOR-7.png'); shutil.copy(f'{S}/baseline-p1.png',f'{d}/ANCHOR-3.png')
    for i,(name,f) in enumerate(b):
      code=f'{p.upper()}{bi+1}{chr(65+i)}'; shutil.copy(f,f'{d}/{code}.png'); key[code]=name
  print(p,len(items))
json.dump(key,open(f'{J}/key.json','w'),indent=1)
