# usage: python3 retrieve.py <base_sys.md> <prompt.txt> <out_sys.md>  -> appends the most similar archetype example
import sys,json,re
base,prompt,out=sys.argv[1:4]
idx=json.load(open('examples/index.json')); words=set(re.findall(r'[a-z0-9]+',open(prompt).read().lower()))
def score(e):
  return sum(1 for k in e['keywords'] if all(t in words for t in re.findall(r'[a-z0-9]+',k.lower())))
best=max(idx,key=score)
ex=open('examples/'+best['file']).read().strip()
s=open(base).read().rstrip()+f"\n\n## Second worked example (retrieved: most similar archetype = {best['archetype']})\nStudy it for structure and density; do not copy its content.\n```\n{ex}\n```\n"
open(out,'w').write(s); print(prompt, '->', best['file'], {e['file']:score(e) for e in idx})
