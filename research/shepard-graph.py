"""Why the old Shepard design reads monotone, and what fixes it.
Row 1: perceived-pitch centroid of the OLD design (static profile x window).
Row 2: centroid of the NEW design (clean sliding gaussian + gentle tilt).
Row 3: constant ballast level vs descending dominant level (old vs new).
Row 4: per-voice amplitude strips of the NEW design.
Centroid proxy: sum(a_k * abs_octave_k) / sum(a_k) in stack-octave space,
where abs_octave_k = c + wrap5(o_k - c)."""
import math
from PIL import Image, ImageDraw

FREQS = [30, 60, 120, 240, 480]
O = [0, 1, 2, 3, 4]
OLD_PROFILE = [0.85, 1, 0.6, 0.35, 0.18]
NEW_PROFILE = [0.95, 1, 0.95, 0.85, 0.75]
OLD_SIGMA = 1.0
NEW_SIGMA = 0.75
PER = 5


def wrap(x):
    return x - PER * round(x / PER)


def amps(t, profile, sigma):
    c = 4 - t / 5
    a = []
    for k in range(5):
        d = wrap(O[k] - c)
        a.append(profile[k] * math.exp(-(d * d) / (2 * sigma * sigma)))
    return a, c


def centroid(t, profile, sigma):
    a, c = amps(t, profile, sigma)
    s = sum(a)
    # nearest wrapped image of each voice's octave to the window centre:
    # continuous descent within a cycle, one masked jump per cycle.
    tot = 0.0
    for k, ai in enumerate(a):
        img = O[k] + PER * round((c - O[k]) / PER)
        tot += ai * img
    return tot / s


def norm(t, profile, sigma):
    a, c = amps(t, profile, sigma)
    s = sum(a)
    return [SHEP_PEAK * ai / s for ai in a], c


SHEP_PEAK = 0.9

W, H = 1000, 760
img = Image.new('RGB', (W, H), (24, 22, 18))
d = ImageDraw.Draw(img)

T0, T1 = 0.0, 25.0
N = 500


def x_of(t):
    return 60 + (t - T0) / (T1 - T0) * (W - 90)


# --- rows: centroid traces ---
rows = [
    (60, 200, 'OLD: static profile x window -> centroid pinned mid-stack'),
    (230, 370, 'NEW: clean sliding gaussian + gentle tilt -> centroid falls'),
    (400, 540, 'LEVELS: constant ballast vs descending dominant (old = ballast louder)'),
    (570, 740, 'NEW: per-voice amplitude (30/60/120/240/480 top to bottom)'),
]
for y0, y1, label in rows:
    d.rectangle([40, y0, W - 30, y1], outline=(90, 85, 70))
    d.text((45, y0 - 16), label, fill=(220, 210, 180))

# row 1/2 centroid: map stack-octave 0..5 to row
def centroid_y(y0, y1, v):
    return y1 - (v / 5.0) * (y1 - y0)


for (y0, y1, profile, sigma, col) in [(rows[0][0], rows[0][1], OLD_PROFILE, OLD_SIGMA, (255, 120, 90)),
                               (rows[1][0], rows[1][1], NEW_PROFILE, NEW_SIGMA, (120, 220, 140))]:
    pts = []
    for i in range(N + 1):
        t = T0 + (T1 - T0) * i / N
        pts.append((x_of(t), centroid_y(y0, y1, centroid(t, profile, sigma))))
    # break the line at wrap jumps (centroid jumps +5)
    run = [pts[0]]
    for p in pts[1:]:
        if abs(p[1] - run[-1][1]) > (y1 - y0) * 0.5:
            d.line(run, fill=col, width=2)
            run = [p]
        else:
            run.append(p)
    d.line(run, fill=col, width=2)

# row 3: ballast vs dominant
y0, y1 = rows[2][0], rows[2][1]
hum = 0.055
old_ballast = 0.5 * hum          # sawtooth pre-gain 0.5 (old)
new_ballast = 0.15 * hum         # tamed
old_dom = []
new_dom = []
for i in range(N + 1):
    t = T0 + (T1 - T0) * i / N
    x = x_of(t)
    g_old, _ = norm(t, OLD_PROFILE, OLD_SIGMA)
    g_new, _ = norm(t, NEW_PROFILE, NEW_SIGMA)
    old_dom.append((x, y1 - (min(g_old) * hum * 0.75 / 0.02) * (y1 - y0)))
    new_dom.append((x, y1 - (max(g_new) * hum * 0.75 / 0.02) * (y1 - y0)))
# scale: 0.02 amplitude = full row height
def lvl_y(v):
    return y1 - min(1.0, v / 0.02) * (y1 - y0)
d.line([(x_of(t), lvl_y(old_ballast)) for t in [T0 + (T1 - T0) * i / N for i in range(N + 1)]],
       fill=(255, 120, 90), width=2)
d.line([(x_of(t), lvl_y(new_ballast)) for t in [T0 + (T1 - T0) * i / N for i in range(N + 1)]],
       fill=(255, 200, 90), width=2)
d.line([(x_of(t), lvl_y(max(norm(t, OLD_PROFILE, OLD_SIGMA)[0]) * hum * 0.75)) for t in [T0 + (T1 - T0) * i / N for i in range(N + 1)]],
       fill=(120, 160, 255), width=2)
d.line([(x_of(t), lvl_y(max(norm(t, NEW_PROFILE, NEW_SIGMA)[0]) * hum * 0.75)) for t in [T0 + (T1 - T0) * i / N for i in range(N + 1)]],
       fill=(120, 220, 140), width=2)
d.text((W - 320, y0 + 4), 'red: old ballast  yellow: new ballast', fill=(255, 160, 130))
d.text((W - 320, y0 + 20), 'blue: old dominant  green: new dominant', fill=(150, 200, 255))

# row 4: per-voice strips
y0, y1 = rows[3][0], rows[3][1]
strip_h = (y1 - y0) / 5
for k in range(5):
    yy = y0 + k * strip_h
    pts = []
    for i in range(N + 1):
        t = T0 + (T1 - T0) * i / N
        g, _ = norm(t, NEW_PROFILE, NEW_SIGMA)
        pts.append((x_of(t), yy + strip_h * (1 - min(1.0, g[k] / 0.4))))
    d.line(pts, fill=(120, 220, 140), width=2)
    d.text((8, yy + strip_h / 2 - 6), str(FREQS[k]), fill=(220, 210, 180))

img.save('/tmp/opencode/shepard-diagnosis.png')
print('saved')

# numeric summary
for name, profile, sigma in [('old', OLD_PROFILE, OLD_SIGMA), ('new', NEW_PROFILE, NEW_SIGMA)]:
    cs = [centroid(t, profile, sigma) for t in [i * 0.25 for i in range(0, 100)]]
    slopes = [cs[i + 1] - cs[i] for i in range(len(cs) - 1)]
    print(name, 'centroid range %.2f..%.2f' % (min(cs), max(cs)),
          'mean slope %.3f oct/s' % (sum(slopes) / len(slopes)),
          'fraction of steps descending %.2f' % (sum(1 for s in slopes if s < 0) / len(slopes)))