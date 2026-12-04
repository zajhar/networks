import json,glob,re,collections,statistics as st,os
J='runs/r2/judge'; key=json.load(open(f'{J}/key.json'))
EXCL={'A-dsl-p1-r1'}  # identical to ANCHOR-7
m2={}
for f in glob.glob('runs/r2/m2*-p?.txt'):
  d=json.JSONDecoder().raw_decode(open(f).read())[0]
  for k,v in d.items(): m2[k.replace('r2-','')]=v['score2']
rows=collections.defaultdict(lambda: collections.defaultdict(list))
per=collections.defaultdict(dict)
for f in glob.glob(f'{J}/p?-b?.*.json'):
  judge=f.split('.')[-2]
  try: d=json.load(open(f))
  except Exception as e: print('bad',f,e); continue
  for code,s in d.items():
    name=key.get(code)
    if not name or name in EXCL: continue
    per[name][judge]=s
for name,js in per.items():
  arm=re.sub(r'-p\d-r\d$','',name); p=re.search(r'-(p\d)-',name).group(1)
  for j,s in js.items():
    for dim in ['overall','layout','completeness','correctness','style']: rows[arm][(p,dim)].append(s[dim])
arms=sorted(rows,key=lambda a:-st.mean(rows[a][(p,'overall')][i] for p in ['p1','p2','p3'] for i in range(len(rows[a][(p,'overall')]))) )
print(f"{'arm':12s} | ovr P1 | ovr P2 | ovr P3 | ALL ovr | layout | compl | corr | style | n")
for a in arms:
  o=[st.mean(rows[a][(p,'overall')]) if rows[a][(p,'overall')] else float('nan') for p in ['p1','p2','p3']]
  allv=lambda dim: st.mean([x for p in ['p1','p2','p3'] for x in rows[a][(p,dim)]])
  n=sum(len(rows[a][(p,'overall')]) for p in ['p1','p2','p3'])
  print(f"{a:12s} | {o[0]:5.2f} | {o[1]:5.2f} | {o[2]:5.2f} | {allv('overall'):6.2f} | {allv('layout'):5.2f} | {allv('completeness'):5.2f} | {allv('correctness'):4.2f} | {allv('style'):4.2f} | {n}")
# judge agreement + score2 correlation
def rank(v): s=sorted(range(len(v)),key=lambda i:v[i]); r=[0]*len(v); [r.__setitem__(i,k) for k,i in enumerate(s)]; return r
def sp(x,y):
  rx,ry=rank(x),rank(y); n=len(x); mx,my=st.mean(rx),st.mean(ry)
  return sum((a-mx)*(b-my) for a,b in zip(rx,ry))/((sum((a-mx)**2 for a in rx)*sum((b-my)**2 for b in ry))**.5)
both=[n for n in per if 'opus' in per[n] and 'sonnet' in per[n]]
print('opus-vs-sonnet overall spearman', round(sp([per[n]['opus']['overall'] for n in both],[per[n]['sonnet']['overall'] for n in both]),2), 'n',len(both))
names=[n for n in per if n in m2]
mean_ov=[st.mean(s['overall'] for s in per[n].values()) for n in names]
print('score2-vs-judges spearman', round(sp([m2[n] for n in names],mean_ov),2),'n',len(names))
for p in ['p1','p2','p3']:
  ns=[n for n in names if f'-{p}-' in n]; print(p, 'score2 corr', round(sp([m2[n] for n in ns],[st.mean(s['overall'] for s in per[n].values()) for n in ns]),2))
json.dump(per,open(f'{J}/per-output.json','w'),indent=1)
