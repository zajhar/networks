import json,sys,glob
for f in sys.argv[1:]:
  txt=open(f).read(); d=json.JSONDecoder().raw_decode(txt)[0]
  for k,v in sorted(d.items()):
    c=v.get('content',{}); cov=v.get('coverage',{})
    hit=cov.get('hit',cov.get('score','?')) if isinstance(cov,dict) else cov
    tot=cov.get('total','?') if isinstance(cov,dict) else ''
    miss=cov.get('missing',[]) if isinstance(cov,dict) else []
    print(f"{k:28s} s2={v['score2']:3d} hard={v['hardErrors']:2d} xr={v['crossingsReal']:2d} dev={c.get('devices')} fl={c.get('flows')} cov={hit}/{tot} miss={','.join(miss)[:70]}")
