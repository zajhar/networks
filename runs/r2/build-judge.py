import os,random,shutil,json
random.seed(7)
S='screens'; J='runs/r2/judge'; os.makedirs(J,exist_ok=True)
arms=['A-dsl','A-json','A-yaml','A-mermaid','B-noplan','B-noexample','B-lean','C-2stage','C-patch','C-vision']
key={}
for p in ['p1','p2','p3']:
  items=[]
  for a in arms:
    for r in ['r1','r2']:
      f=f'{S}/r2-{a}-{p}-{r}.png'
      if os.path.exists(f): items.append((f'{a}-{p}-{r}',f))
  for r in ['r1','r2']:
    items.append((f'C-agent-{p}-{r}',f'{S}/C-agent-{p}-{r}.png'))
  random.shuffle(items)
  batches=[items[i::3] for i in range(3)]
  for bi,b in enumerate(batches):
    d=f'{J}/{p}-b{bi+1}'; os.makedirs(d,exist_ok=True)
    shutil.copy(f'{S}/tier-rails-p1.png',f'{d}/ANCHOR-7.png'); shutil.copy(f'{S}/baseline-p1.png',f'{d}/ANCHOR-3.png')
    for i,(name,f) in enumerate(b):
      code=f'{p.upper()}{bi+1}{chr(65+i)}'; shutil.copy(f,f'{d}/{code}.png'); key[code]=name
json.dump(key,open(f'{J}/key.json','w'),indent=1)
print({k:len(v) for k,v in [(p,[c for c in key if c.startswith(p.upper())]) for p in ['p1','p2','p3']]})
