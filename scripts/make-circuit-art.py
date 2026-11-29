"""Renders the post art for every circuit: the full circuit with its slot rails, the logo in the centre, the heading,
the flag, the circuit name and its city. Run from the project root: python3 scripts/make-circuit-art.py
Writes public/circuits/<key>.png (CIRCUIT OF THE DAY) and public/circuits-record/<key>.png (NEW FASTEST LAP)."""
import json, math, os, subprocess
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
data = json.loads(subprocess.check_output(['node', '-e',
    "import('./src/client/game/circuit-data.js').then(m=>process.stdout.write(JSON.stringify({l:m.CIRCUIT_LIST,f:m.FALLBACK})))"]))
names = {'figure8': 'Classic Figure-8'}
for c in data['l']:
    names[c['id']] = c['name']
cities = json.loads(subprocess.check_output(['node', '-e',
    "import('./src/shared/circuit-names.ts').catch(()=>null)"]) or b'null') if False else None
src = open('src/shared/circuit-names.ts', encoding='utf8').read()
block = src[src.index('export const circuitCities'):]
block = block[block.index('{'):block.rindex('};')+1]
cities = json.loads(block.replace("'", '"'))
S = 1080
BG = (18, 20, 28)
LOGO = Image.open('src/client/logo.webp').convert('RGBA')
LOGO = LOGO.resize((1000, round(LOGO.height * 1000 / LOGO.width)), Image.LANCZOS)

def font(sz):
    for p in ['/System/Library/Fonts/Supplemental/Arial Black.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf']:
        if os.path.exists(p):
            return ImageFont.truetype(p, sz)
    return ImageFont.load_default()

def fit(draw, text, max_w, start):
    size = start
    while size > 20 and draw.textlength(text, font=font(size)) > max_w:
        size -= 2
    return font(size)

def project(pts):
    if pts is None:
        return [(math.sin(t), math.sin(t) * math.cos(t)) for t in [i / 240 * 2 * math.pi for i in range(240)]]
    k = math.cos(math.radians(sum(p[1] for p in pts) / len(pts)))
    return [(p[0] * k, -p[1]) for p in pts]

def flag(size):
    f = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    g = ImageDraw.Draw(f)
    n = 6
    cell = size / n
    for r in range(n):
        for c in range(n):
            g.rectangle([c * cell, r * cell, (c + 1) * cell, (r + 1) * cell],
                        fill=(255, 255, 255, 255) if (r + c) % 2 == 0 else (20, 20, 20, 255))
    g.rectangle([0, 0, size - 1, size - 1], outline=(255, 255, 255, 255), width=3)
    return f

def make(key, pts, heading, out_dir):
    P = project(pts)
    xs = [p[0] for p in P]
    ys = [p[1] for p in P]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    sc = (S * 0.98) / max(x1 - x0, y1 - y0)
    ox = (S - (x1 - x0) * sc) / 2
    oy = (S - (y1 - y0) * sc) / 2
    Q = [(ox + (x - x0) * sc, oy + (y - y0) * sc) for x, y in P]
    n = len(Q)

    def lane(off):
        out = []
        for i in range(n):
            a = Q[i - 1]
            b = Q[(i + 1) % n]
            dx, dy = b[0] - a[0], b[1] - a[1]
            L = math.hypot(dx, dy) or 1
            out.append((Q[i][0] - dy / L * off, Q[i][1] + dx / L * off))
        return out + [out[0]]

    img = Image.new('RGBA', (S, S), BG + (255,))
    g = ImageDraw.Draw(img)
    g.line(Q + [Q[0]], fill=(74, 78, 92, 255), width=54, joint='curve')
    for off in (12, -12):
        g.line(lane(off), fill=(255, 106, 51, 255), width=8, joint='curve')
    for off in (12, -12):
        g.line(lane(off), fill=(14, 14, 18, 255), width=3, joint='curve')
    img.alpha_composite(LOGO, ((S - LOGO.width) // 2, (S - LOGO.height) // 2))
    d = ImageDraw.Draw(img)
    d.text((S / 2, 120), heading, font=fit(d, heading, 1000, 104), fill=(255, 106, 51), anchor='mm')
    name = names.get(key, key).upper()
    city = cities.get(key, '').upper()
    f = fit(d, name, 1000 - 170, 112)
    x = (S - d.textlength(name, font=f) - 170) / 2
    img.alpha_composite(flag(150), (int(x), S - 250))
    d.text((x + 170, S - 175), name, font=f, fill=(255, 255, 255), anchor='lm')
    if city:
        cf = fit(d, city, 1000, 64)
        d.text((S / 2, S - 90), city, font=cf, fill=(255, 106, 51), anchor='mm')
    os.makedirs(out_dir, exist_ok=True)
    img.convert('RGB').resize((720, 720), Image.LANCZOS).quantize(colors=96, method=Image.Quantize.MEDIANCUT).save(
        f'{out_dir}/{key}.png', optimize=True)

for key, pts in [('figure8', None)] + [(c['id'], data['f'][c['id']]) for c in data['l']]:
    make(key, pts, 'CIRCUIT OF THE DAY', 'public/circuits')
    make(key, pts, 'NEW FASTEST LAP', 'public/circuits-record')
print('rendered', len(names), 'circuits x 2 sets')
