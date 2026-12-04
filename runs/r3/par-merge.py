# usage: python3 par-merge.py <skeleton> <site_dir> <out>   site files: <site_dir>/<siteId>.txt
import sys,re,os
sk,sd,out=sys.argv[1:4]; lines=[]; missing=[]
for l in open(sk).read().splitlines():
  if l.startswith('@@BRIEF'): continue
  m=re.match(r'@@SITE\s+(\S+)',l)
  if m:
    f=f'{sd}/{m.group(1)}.txt'
    if os.path.exists(f): lines+= [x for x in open(f).read().strip().splitlines() if not x.startswith('```')]
    else: missing.append(m.group(1))
  else: lines.append(l)
open(out,'w').write('\n'.join(lines)+'\n'); print('merged', out, 'missing', missing)
