import json,glob,re,collections,statistics as st
J='runs/r3/judge'; key=json.load(open(f'{J}/key.json'))
per=collections.defaultdict(dict); refs=collections.defaultdict(dict)
for f in glob.glob(f'{J}/p?-b?.*.json'):
  judge=f.split('.')[-2]
  try: d=json.load(open(f))
  except Exception as e: print('bad',f,e); continue
  for code,s in d.items():
    if code in key:
      n=key[code]
      if n.startswith('REF:'): refs[n[4:]][judge]=s
      else: per[n][judge]=s
ov=lambda n: st.mean(s['overall'] for s in per[n].values())
dimv=lambda n,dim: st.mean(s[dim] for s in per[n].values())
# calibrate the separately judged T-nocov batch (b5) with re-scored reference items
if refs:
  rov=lambda n: st.mean(x['overall'] for x in refs[n].values())
  off5=st.mean(rov(n)-st.mean(x['overall'] for x in per[n].values()) for n in refs)
  print(f'b5 calibration: refs scored {off5:+.2f} vs main batches (n={len(refs)}); T-nocov adjusted by {-off5:+.2f}')
  for n in [n for n in per if n.startswith('T-nocov')]:
    for j in per[n]: per[n][j]=dict(per[n][j],overall=per[n][j]['overall']-off5)
arm=lambda n: re.sub(r'-p\d-r\d$','',n)
arms=collections.defaultdict(list)
for n in per: arms[arm(n)].append(n)
# N-select: selector picks
sk=json.load(open('runs/r3/select/key.json'))
for p in ['p1','p2','p3']:
  pick=sk[p+'-'+json.load(open(f'runs/r3/select/{p}.json'))['pick']]
  arms['N-select'].append(f'A-dsl3-{p}-{pick}')
  arms['N-oracle'].append(max([f'A-dsl3-{p}-r{i}' for i in (1,2,3)],key=ov))
rows=[]
for a,ns in arms.items():
  ns=[n for n in ns if n in per]
  byp=lambda p: [ov(n) for n in ns if f'-{p}-' in n]
  rows.append((st.mean(ov(n) for n in ns),a,[st.mean(byp(p)) if byp(p) else float('nan') for p in ['p1','p2','p3']],
    [st.mean(dimv(n,d) for n in ns) for d in ['layout','completeness','correctness','style']],len(ns)))
rows.sort(reverse=True)
print('arm          | ALL  | P1   | P2   | P3   | layout compl corr style | n')
for m,a,ps,ds,n in rows: print(f"{a:12s} | {m:4.2f} | "+' | '.join(f'{x:4.2f}' for x in ps)+' | '+' '.join(f'{x:4.2f}' for x in ds)+f' | {n}')
def paired(a,b,label):
  ds=[ov(x)-ov(y) for x,y in [(n,n.replace(a,b,1)) for n in per if n.startswith(a+'-')] if y in per]
  print(f'paired {label}: mean {st.mean(ds):+.2f} n={len(ds)} wins {sum(d>0 for d in ds)} ties {sum(d==0 for d in ds)} losses {sum(d<0 for d in ds)}')
paired('C-critic','A-dsl3','critic+patch vs its base (A-dsl3 same rep)')
paired('ENG','A-dsl','same r2 A-dsl output: new engine vs old engine')
noise=[abs(ov(f'A-dsl3-{p}-r{i}')-ov(f'A-dsl3-{p}-r{j}')) for p in ['p1','p2','p3'] for i,j in [(1,2),(1,3),(2,3)]]
print('A-dsl3 rep noise mean|ri-rj|', round(st.mean(noise),2))
both=[n for n in per if len(per[n])==2]
def rank(v): s=sorted(range(len(v)),key=lambda i:v[i]); r=[0]*len(v); [r.__setitem__(i,k) for k,i in enumerate(s)]; return r
def sp(x,y):
  rx,ry=rank(x),rank(y); mx,my=st.mean(rx),st.mean(ry)
  return sum((a-mx)*(b-my) for a,b in zip(rx,ry))/((sum((a-mx)**2 for a in rx)*sum((b-my)**2 for b in ry))**.5)
print('opus-vs-sonnet spearman', round(sp([per[n]['opus']['overall'] for n in both],[per[n]['sonnet']['overall'] for n in both]),2),'n',len(both))
# cross-round calibration via A-dsl r2-render items judged in both rounds
r2=json.load(open('runs/r2/judge/per-output.json'))
common=[n for n in per if n.startswith('A-dsl-') and n in r2]
r2ov=lambda n: st.mean(s['overall'] for s in r2[n].values())
off=st.mean(ov(n)-r2ov(n) for n in common)
print(f'calibration offset r3-r2 on {len(common)} shared items: {off:+.2f}')
r2arms=collections.defaultdict(list)
for n in r2:
  if n.startswith('A-dsl-p1-r1'): continue
  r2arms[arm(n)].append(r2ov(n)+off)
json.dump({'per':per,'rows':[(a,m,ps,ds,n) for m,a,ps,ds,n in rows],'r2cal':{a:(st.mean(v),len(v)) for a,v in r2arms.items()},'offset':off},open(f'{J}/agg.json','w'),indent=1)
print('r2 arms calibrated:',{a:round(st.mean(v),2) for a,v in sorted(r2arms.items(),key=lambda x:-st.mean(x[1]))})
