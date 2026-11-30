"""
Final Series only variant of the broadcast matchboard (bigger boxes, no Qualifying Series).

Reads  server/fixtures/matchboard/background.png + layout.json
Writes server/fixtures/matchboard/background-final.png + layout-final.json

The board colour is taken from background.png: the boxes, bars and lines are masked out and the board under them is filled
from the plain board around them (normalized Gaussian convolution); the MATCHBOARD lettering on the left is kept as it is.
Boxes, header pills, badges, connectors and bars are then drawn again at SCALE, with the tints measured on the artwork.

    pip install numpy pillow scipy
    python3 final_series.py            # from this folder
"""
import json, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter, binary_dilation

HERE = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(HERE, '..', '..', 'server', 'fixtures')
SRC_BG = os.path.join(FIX, 'matchboard', 'background.png')
SRC_LAYOUT = os.path.join(FIX, 'matchboard', 'layout.json')
OUT_BG = os.path.join(FIX, 'matchboard', 'background-final.png')
OUT_LAYOUT = os.path.join(FIX, 'matchboard', 'layout-final.json')
GROTESK = os.path.join(FIX, 'fonts', 'SpaceGrotesk-Bold.ttf')

SCALE = 1.30          # boxes, rows and team texts
HEAD_SCALE = 1.15     # stage names and dates in the header pills
SS = 4                # supersampling for the drawn shapes

# original box geometry (artwork): box top = first row - 19.4, bottom = last row + 3.5, label baseline = first row - 6.2
BAND, PAD, LABEL_UP = 19.4, 3.5, 6.2
BADGE_W, BADGE_H, BADGE_TIP = 23.0, 18.0, 5.0
BOX_R = 8.0

# new frame
FRAME = (345.0, 129.0, 1712.0, 968.0)      # x0, y0, x1, y1 of the Final Series frame
BAR = (345.0, 112.0, 1712.0, 146.0)         # Final Series title bar
PILL_TOP, PILL_W, PILL_H = 160.0, 150.0, 70.0
BOX_TOP, GAP = 232.0, 18.0
COL_X0, COL_X1 = 360.0, 1697.0              # pills span

lay = json.load(open(SRC_LAYOUT))
src = np.asarray(Image.open(SRC_BG).convert('RGBA')).astype(np.float64)
H, W = src.shape[:2]
slots = {s['id']: s for s in lay['slots']}
texts = {t['id']: t for t in lay['texts']}

# ---------------------------------------------------------------- 1) empty board
obj = np.zeros((H, W), bool)
def mark(x0, y0, x1, y1):
    obj[max(0, int(y0)):min(H, int(np.ceil(y1))), max(0, int(x0)):min(W, int(np.ceil(x1)))] = True
rgb = src[..., :3]
# boxes with their badges, the header pills, the title bars, the Qualifying panels and the DRAW pill
for g in lay['groups']:
    sl = [slots[i] for i in g['slots']]
    mark(sl[0]['x'] - 6, sl[0]['y'] - BAND - 6, sl[0]['x'] + sl[0]['w'] + BADGE_W + 8, sl[-1]['y'] + sl[-1]['h'] + PAD + 6)
for t in lay['texts']:
    if t['id'].endswith('-name') and t['section'].startswith('stage'): mark(t['x'] - 70, 176, t['x'] + 70, 280)
mark(322, 108, 1730, 160)
mark(322, 160, 790, 975)
mark(740, 550, 830, 600)
# thin light lines (frames, connectors): lighter than the board around them
lum = rgb.mean(-1)
obj |= binary_dilation((lum - gaussian_filter(lum, 4)) > 6, iterations=3)
board = src[..., 3] >= 238
plain = board & ~obj
# also keep the thin board strip between the content and the board edge as known
fill = rgb.copy()
known = plain.astype(np.float64)
for sigma in (6, 15, 35, 80, 160):
    num = np.stack([gaussian_filter(fill[..., c] * known, sigma) for c in range(3)], -1)
    den = gaussian_filter(known, sigma)[..., None]
    est = num / np.maximum(den, 1e-9)
    todo = (known < 0.5) & board & (den[..., 0] > 0.02)
    fill[todo] = est[todo]
    known = np.where(todo, 1.0, known)
# the plain board between the boxes has a fine diagonal texture; under the new shapes a smooth fill is used everywhere on
# the right, blended into the untouched lettering side
smooth = np.stack([gaussian_filter(fill[..., c], 3) for c in range(3)], -1)
x = np.arange(W)[None, :, None]
t = np.clip((x - 298) / 26.0, 0, 1)
base = rgb * (1 - t) + smooth * t
base = np.where(board[..., None], base, rgb)

# ---------------------------------------------------------------- 2) geometry of the new board
s = SCALE
stage_ids = [sec['id'] for sec in lay['sections'] if sec['kind'] == 'final']
pitch = (COL_X1 - COL_X0 - PILL_W) / (len(stage_ids) - 1)
centers = {sid: COL_X0 + PILL_W / 2 + i * pitch for i, sid in enumerate(stage_ids)}
groups = [g for g in lay['groups'] if g['section'] in stage_ids]

def orig_box(g):
    sl = [slots[i] for i in g['slots']]
    return sl[0]['y'] - BAND, sl[-1]['y'] + sl[-1]['h'] + PAD

def box_h(g):
    y0, y1 = orig_box(g)
    return (y1 - y0) * s

std_h = box_h(next(g for g in groups if g['section'] == stage_ids[0]))
row_tops = [BOX_TOP + j * (std_h + GAP) for j in range(4)]
tops = {}
for g in groups:
    sec = g['section']
    same = [x for x in groups if x['section'] == sec]
    j = same.index(g)
    if len(same) == 4: tops[g['id']] = row_tops[j]
    elif sec == 'stage-semifinals': tops[g['id']] = row_tops[1 + j]
    else: tops[g['id']] = None
# Final and Petit Final: the Final centred on the semifinal bracket, Petit Final below
sf = [g for g in groups if g['section'] == 'stage-semifinals']
sf_mid = (tops[sf[0]['id']] + tops[sf[-1]['id']] + box_h(sf[-1])) / 2
fin = [g for g in groups if g['section'] == stage_ids[-1]]
tops[fin[0]['id']] = sf_mid - box_h(fin[0]) / 2
tops[fin[1]['id']] = tops[fin[0]['id']] + box_h(fin[0]) + GAP

new_box = {}
for g in groups:
    sl0 = slots[g['slots'][0]]
    w = sl0['w'] * s
    cx = centers[g['section']]
    new_box[g['id']] = (cx - w / 2, tops[g['id']], cx + w / 2, tops[g['id']] + box_h(g))

# ---------------------------------------------------------------- 3) drawing (supersampled layers composited over the board)
img = base.copy()
def canvas():
    return Image.new('L', (W * SS, H * SS), 0)
def down(m):
    return np.asarray(m.resize((W, H), Image.LANCZOS)).astype(np.float64) / 255.0
def over(mask, color, alpha=1.0):
    global img
    a = (mask * alpha)[..., None]
    img = img * (1 - a) + np.array(color, float)[None, None, :] * a
def tint(mask, factor):
    """darken: the boxes are the board seen through a dark film"""
    global img
    a = mask[..., None]
    img = img * (1 - a) + img * np.array(factor, float)[None, None, :] * a
def S(v): return v * SS

# frame of the section
m = canvas(); d = ImageDraw.Draw(m)
fx0, fy0, fx1, fy1 = FRAME
d.rounded_rectangle([S(fx0), S(fy0), S(fx1), S(fy1)], radius=S(22), outline=255, width=int(S(1.2)))
over(down(m), (255, 255, 255), 0.75)

# header pills (dark at the top, fading out)
for sid, cx in centers.items():
    m = canvas(); d = ImageDraw.Draw(m)
    d.rounded_rectangle([S(cx - PILL_W / 2), S(PILL_TOP), S(cx + PILL_W / 2), S(PILL_TOP + PILL_H)], radius=S(16), fill=255)
    mm = down(m)
    yy = np.arange(H)[:, None]
    fade = np.clip(1 - (yy - PILL_TOP) / PILL_H, 0, 1) ** 1.2
    tint(mm * fade, (0.80, 0.82, 0.81))

# boxes
for g in groups:
    x0, y0, x1, y1 = new_box[g['id']]
    m = canvas(); d = ImageDraw.Draw(m)
    d.rounded_rectangle([S(x0), S(y0), S(x1), S(y1)], radius=S(BOX_R * s), fill=255)
    tint(down(m), (0.80, 0.90, 0.89))
    sl = [slots[i] for i in g['slots']]
    oy = sl[0]['y'] - BAND
    for k, r in enumerate(sl):
        if k % 2 == 1:
            m = canvas(); d = ImageDraw.Draw(m)
            ry = y0 + (r['y'] - oy) * s
            d.rectangle([S(x0), S(ry), S(x1), S(ry + r['h'] * s)], fill=255)
            tint(down(m), (0.93, 0.975, 0.975))
    # separator under the label: a light line fading at both ends
    sy = y0 + BAND * s
    m = canvas(); d = ImageDraw.Draw(m)
    d.rectangle([S(x0 + 5 * s), S(sy - 0.5), S(x1 - 5 * s), S(sy + 0.5)], fill=255)
    mm = down(m)
    xx = (np.arange(W)[None, :] - (x0 + x1) / 2) / ((x1 - x0) / 2 - 5 * s)
    over(mm * np.clip(1 - xx ** 2, 0, 1), (255, 255, 255), 0.75)

# badges 1ST / 2ND at rows 2 and 3 (not on the Final and Petit Final)
font_big = ImageFont.truetype(GROTESK, int(S(11.2 * s * 0.95)))
font_sup = ImageFont.truetype(GROTESK, int(S(6.2 * s)))
for g in groups:
    if g['section'] == stage_ids[-1]: continue
    x0, y0, x1, y1 = new_box[g['id']]
    sl = [slots[i] for i in g['slots']]
    oy = sl[0]['y'] - BAND
    for k, (num, sup) in ((1, ('1', 'ST')), (2, ('2', 'ND'))):
        r = sl[k]
        cy = y0 + (r['y'] - oy + r['h'] / 2) * s
        bw, bh, tip = BADGE_W * s, BADGE_H * s, BADGE_TIP * s
        bx = x1
        poly = [(bx, cy - bh / 2), (bx + bw - tip, cy - bh / 2), (bx + bw, cy), (bx + bw - tip, cy + bh / 2), (bx, cy + bh / 2)]
        m = canvas(); d = ImageDraw.Draw(m)
        d.polygon([(S(px), S(py)) for px, py in poly], fill=255)
        tint(down(m), (0.20, 0.70, 0.66))
        m = canvas(); d = ImageDraw.Draw(m)
        tx = S(bx + 3.6 * s)
        base_y = S(cy + 4.2 * s)
        d.text((tx, base_y), num, font=font_big, fill=255, anchor='ls')
        nw = d.textlength(num, font=font_big)
        d.text((tx + nw + S(0.3 * s), base_y - S(4.0 * s)), sup, font=font_sup, fill=255, anchor='ls')
        over(down(m), (255, 255, 255), 1.0)

# connectors: a bracket after each column (from its first box to its last), ticks to the boxes of the next column
LINE = 1.2
for i, sid in enumerate(stage_ids[:-1]):
    cur = [new_box[g['id']] for g in groups if g['section'] == sid]
    nxt_sec = stage_ids[i + 1]
    nxt = [new_box[g['id']] for g in groups if g['section'] == nxt_sec]
    if nxt_sec == stage_ids[-1]: nxt = nxt[:1]          # Semifinals → Final only
    right = max(b[2] for b in cur) + BADGE_W * s
    left_next = min(b[0] for b in nxt)
    vx = (right + left_next) / 2
    top = min(b[1] for b in cur) + 6 * s
    bot = max(b[3] for b in cur) - 6 * s
    hook, rr = 9 * s, 5 * s
    m = canvas(); d = ImageDraw.Draw(m)
    lw = max(1, int(S(LINE)))
    d.line([(S(vx), S(top + rr)), (S(vx), S(bot - rr))], fill=255, width=lw)
    d.arc([S(vx - 2 * rr), S(top), S(vx), S(top + 2 * rr)], 270, 360, fill=255, width=lw)
    d.line([(S(vx - hook), S(top)), (S(vx - rr), S(top))], fill=255, width=lw)
    d.arc([S(vx - 2 * rr), S(bot - 2 * rr), S(vx), S(bot)], 0, 90, fill=255, width=lw)
    d.line([(S(vx - hook), S(bot)), (S(vx - rr), S(bot))], fill=255, width=lw)
    for b in nxt:
        cy = (b[1] + b[3]) / 2
        d.line([(S(vx), S(cy)), (S(b[0] - 7 * s), S(cy))], fill=255, width=lw)
    over(down(m), (255, 255, 255), 0.9)

# title bar: light, pointed ends
bx0, by0, bx1, by1 = BAR
h2 = (by1 - by0) / 2
m = canvas(); d = ImageDraw.Draw(m)
d.polygon([(S(px), S(py)) for px, py in [(bx0, by0 + h2), (bx0 + h2 * 0.55, by0), (bx1 - h2 * 0.55, by0), (bx1, by0 + h2), (bx1 - h2 * 0.55, by1), (bx0 + h2 * 0.55, by1)]], fill=255)
mm = down(m)
xx = np.abs((np.arange(W)[None, :] - (bx0 + bx1) / 2) / ((bx1 - bx0) / 2))
edge = np.array([223, 234, 247], float); mid = np.array([254, 254, 254], float)
col = mid[None, None, :] * (1 - xx[..., None] ** 2) + edge[None, None, :] * (xx[..., None] ** 2)
a = mm[..., None]
img = img * (1 - a) + np.broadcast_to(col, (H, W, 3)) * a

alpha = np.where(board, 243.0, src[..., 3])
alpha = alpha * (1 - mm) + 255.0 * mm   # the title bar is opaque, as in the artwork
out = np.dstack([np.clip(img, 0, 255), alpha]).round().astype(np.uint8)
Image.fromarray(out, 'RGBA').save(OUT_BG, optimize=True)

# ---------------------------------------------------------------- 4) layout
def r1(v): return round(v, 1)
new_slots, new_texts = [], []
for g in groups:
    x0, y0, x1, y1 = new_box[g['id']]
    sl = [slots[i] for i in g['slots']]
    oy = sl[0]['y'] - BAND
    for r in sl:
        ny = y0 + (r['y'] - oy) * s
        new_slots.append({**{k: v for k, v in r.items()}, 'x': r1(x0), 'y': r1(ny), 'w': r1(r['w'] * s), 'h': r1(r['h'] * s),
                          'cy': r1(ny + r['h'] * s / 2), 'baseline': r1(ny + (r['baseline'] - r['y']) * s), 'size': r1(r['size'] * s)})
    lab = texts[g['labelId']]
    new_texts.append({**lab, 'x': r1((x0 + x1) / 2), 'baseline': r1(y0 + (BAND - LABEL_UP) * s), 'size': r1(lab['size'] * s)})
ft = texts['final-series']
new_texts.insert(0, {**ft, 'x': r1((BAR[0] + BAR[2]) / 2), 'baseline': r1(BAR[1] + (BAR[3] - BAR[1]) / 2 + ft['size'] * 0.36), 'size': ft['size']})
for sid, cx in centers.items():
    for part, dy in (('name', 26.0), ('date', 46.0)):
        t0 = texts[f'{sid}-{part}']
        new_texts.append({**t0, 'x': r1(cx), 'baseline': r1(PILL_TOP + dy), 'size': r1(t0['size'] * HEAD_SCALE)})
out_layout = {
    'width': lay['width'], 'height': lay['height'],
    'sections': [x for x in lay['sections'] if x['id'] == 'titles' or x['kind'] == 'final'],
    'texts': new_texts, 'groups': groups, 'slots': new_slots,
}
json.dump(out_layout, open(OUT_LAYOUT, 'w'), indent=1)
print('scale', s, 'row height', r1(new_slots[0]['h']), 'team text', new_slots[0]['size'], 'pitch', r1(pitch))
