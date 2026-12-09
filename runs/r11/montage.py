# Blind montage per case: BEFORE on top, candidates (shuffled, letters A..) below. Key -> runs/r11/judge-key.json
import json, random, sys, os
from PIL import Image, ImageDraw, ImageFont
ARMS = os.environ.get('R11_ARMS', 'sweep,compact,h11,h12,full1,full2').split(',')
CASES = os.environ.get('R11_CASES', 'C1,C2,C3,C4,C5,C6,D1,D2,D3,D4').split(',')
S = '../screens'; OUT = os.environ.get('R11_OUT', 'runs/r11/judge'); os.makedirs(OUT, exist_ok=True)
random.seed(int(os.environ.get('R11_SEED', '10'))); key = {}
try: font = ImageFont.truetype('/System/Library/Fonts/Supplemental/Arial Bold.ttf', 44)
except Exception: font = ImageFont.load_default()
def load(p, w): im = Image.open(p).convert('RGB'); r = w / im.width; return im.resize((w, int(im.height * r)))
import hashlib
def dedupe(c, arms):
    # identical results (same doc) are shown once; the key lists every arm behind a letter
    seen = {}; out = []
    for a in arms:
        h = hashlib.md5(open(f'app/public/out/r11-{a}-{c}.json','rb').read()).hexdigest()
        if h in seen: seen[h].append(a)
        else: seen[h] = [a]; out.append(a)
    dup[c] = [v for v in seen.values() if len(v) > 1]; return out
dup = {}
for c in CASES:
    fix = 'r10-fix' if c[0] == 'C' or c == 'S1' else 'r10-fixdc'
    arms = [a for a in ARMS if os.path.exists(f'screens/r11-{a}-{c}-native.png')]
    arms = dedupe(c, arms); random.shuffle(arms); key[c] = {chr(65 + i): a for i, a in enumerate(arms)}
    W = 1100; cols = 2
    tiles = [('BEFORE', load(f'screens/{fix}-native.png', W))] + [(chr(65 + i), load(f'screens/r11-{a}-{c}-native.png', W)) for i, a in enumerate(arms)]
    rows = [tiles[0:1]] + [tiles[1 + i:1 + i + cols] for i in range(0, len(tiles) - 1, cols)]
    H = sum(max(t[1].height for t in r) + 70 for r in rows)
    img = Image.new('RGB', (W * cols + 30, H), 'white'); d = ImageDraw.Draw(img); y = 0
    for r in rows:
        x = 0
        for lab, t in r:
            d.text((x + 20, y + 10), lab, fill='black' if lab == 'BEFORE' else (200, 30, 30), font=font); img.paste(t, (x, y + 64)); x += W + 30
        y += max(t[1].height for t in r) + 70
    img.save(f'{OUT}/{c}.png'); print(c, img.size, ''.join(key[c].keys()))
json.dump({'key': key, 'same': dup}, open(OUT + '-key.json', 'w'), indent=1)
