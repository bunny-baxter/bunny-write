"""Option 3: a rabbit in a waistcoat writing in a notebook on a tree stump,
in a soft storybook watercolour style. Writes 3-storybook.svg."""
import math
import random
import sys

random.seed(4)
OUT = sys.argv[1] if len(sys.argv) > 1 else "3-storybook.svg"

# ---- shapes: (start, [(c1, c2, end), ...]) cubic paths ---------------------

HEAD = ((415, 470), [
    ((380, 430), (376, 352), (420, 312)),
    ((462, 274), (540, 268), (592, 300)),
    ((628, 322), (652, 360), (664, 394)),
    ((670, 414), (662, 436), (642, 446)),
    ((626, 459), (600, 470), (575, 473)),
    ((545, 477), (520, 490), (500, 502)),
    ((470, 500), (440, 488), (415, 470)),
])
EAR_NEAR = ((436, 320), [
    ((402, 262), (356, 182), (366, 140)),
    ((374, 108), (410, 108), (426, 136)),
    ((454, 182), (492, 248), (508, 292)),
    ((490, 306), (460, 316), (436, 320)),
])
EAR_NEAR_INNER = ((456, 292), [
    ((430, 244), (398, 186), (398, 154)),
    ((402, 138), (416, 144), (424, 160)),
    ((448, 206), (474, 252), (490, 288)),
    ((480, 294), (468, 294), (456, 292)),
])
EAR_FAR = ((486, 298), [
    ((468, 242), (446, 172), (458, 132)),
    ((466, 106), (496, 108), (506, 134)),
    ((522, 180), (534, 246), (538, 290)),
    ((520, 298), (502, 300), (486, 298)),
])
BODY = ((420, 440), [
    ((360, 500), (296, 580), (288, 682)),
    ((280, 762), (318, 832), (400, 848)),
    ((470, 858), (560, 854), (606, 834)),
    ((636, 792), (646, 702), (630, 620)),
    ((616, 552), (572, 502), (520, 482)),
    ((480, 466), (450, 452), (420, 440)),
])
VEST = ((402, 462), [
    ((462, 482), (560, 530), (624, 604)),
    ((646, 662), (650, 722), (634, 774)),
    ((604, 768), (590, 752), (566, 748)),
    ((480, 740), (380, 728), (292, 716)),
    ((284, 636), (322, 526), (402, 462)),
])
HAUNCH = ((300, 744), [
    ((310, 690), (420, 676), (470, 730)),
    ((506, 770), (490, 836), (420, 846)),
    ((350, 852), (296, 800), (300, 744)),
])
FOOT = ((392, 826), [
    ((450, 832), (540, 834), (596, 846)),
    ((612, 856), (570, 866), (520, 864)),
    ((468, 864), (418, 860), (392, 850)),
    ((380, 842), (382, 830), (392, 826)),
])
ARM = ((540, 556), [
    ((584, 562), (644, 606), (692, 646)),
    ((714, 662), (712, 694), (686, 694)),
    ((646, 690), (590, 654), (548, 624)),
    ((520, 606), (514, 566), (540, 556)),
])
STUMP = ((600, 740), [
    ((602, 800), (598, 850), (584, 892)),
    ((616, 902), (650, 896), (670, 910)),
    ((710, 934), (770, 932), (806, 908)),
    ((830, 896), (856, 900), (878, 888)),
    ((864, 830), (858, 780), (860, 740)),
    ((800, 760), (660, 760), (600, 740)),
])
STUMP_TOP = ((582, 704), [
    ((600, 668), (850, 668), (868, 704)),
    ((850, 740), (600, 740), (582, 704)),
])
PAGE_L = ((556, 702), [
    ((610, 690), (680, 682), (724, 690)),
    ((726, 715), (728, 740), (730, 764)),
    ((684, 756), (612, 760), (560, 776)),
    ((558, 752), (556, 727), (556, 702)),
])
PAGE_R = ((724, 690), [
    ((770, 680), (840, 684), (886, 698)),
    ((887, 722), (888, 747), (890, 772)),
    ((840, 758), (772, 754), (730, 764)),
    ((728, 740), (726, 715), (724, 690)),
])
COVER = ((548, 706), [
    ((610, 692), (690, 686), (727, 694)),
    ((770, 684), (846, 688), (896, 702)),
    ((898, 730), (899, 760), (900, 786)),
    ((840, 770), (772, 766), (730, 778)),
    ((684, 768), (610, 772), (552, 792)),
    ((549, 762), (548, 734), (548, 706)),
])


def d(shape):
    (x, y), segs = shape
    s = f"M {x} {y}"
    for (a, b, c) in segs:
        s += f" C {a[0]} {a[1]}, {b[0]} {b[1]}, {c[0]} {c[1]}"
    return s + " Z"


def flatten(shape, n=16):
    (x, y), segs = shape
    pts = [(x, y)]
    p0 = (x, y)
    for (a, b, c) in segs:
        for i in range(1, n + 1):
            t = i / n
            mt = 1 - t
            px = mt**3 * p0[0] + 3 * mt * mt * t * a[0] + 3 * mt * t * t * b[0] + t**3 * c[0]
            py = mt**3 * p0[1] + 3 * mt * mt * t * a[1] + 3 * mt * t * t * b[1] + t**3 * c[1]
            pts.append((px, py))
        p0 = c
    return pts


def inside(pt, poly):
    x, y = pt
    c = False
    j = len(poly) - 1
    for i in range(len(poly)):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            c = not c
        j = i
    return c


def fur(shape, count, angle_fn, palette, length=(7, 14), width=(0.8, 1.7), op=(0.12, 0.34), avoid=None):
    poly = flatten(shape)
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    avoid_polys = [flatten(a) for a in (avoid or [])]
    out = []
    tries = 0
    while len(out) < count and tries < count * 20:
        tries += 1
        p = (random.uniform(min(xs), max(xs)), random.uniform(min(ys), max(ys)))
        if not inside(p, poly) or any(inside(p, ap) for ap in avoid_polys):
            continue
        ang = math.radians(angle_fn(*p) + random.gauss(0, 12))
        L = random.uniform(*length)
        bend = random.gauss(0, 3)
        x0, y0 = p
        x1, y1 = x0 + math.cos(ang) * L, y0 + math.sin(ang) * L
        mx, my = (x0 + x1) / 2 - math.sin(ang) * bend, (y0 + y1) / 2 + math.cos(ang) * bend
        col = random.choice(palette)
        out.append(
            f'<path d="M {x0:.1f} {y0:.1f} Q {mx:.1f} {my:.1f} {x1:.1f} {y1:.1f}" '
            f'stroke="{col}" stroke-width="{random.uniform(*width):.2f}" '
            f'stroke-opacity="{random.uniform(*op):.2f}"/>'
        )
    return "\n".join(out)


FUR_DARK = ["#5e4232", "#6f4f3a", "#7c5a42"]
FUR_MID = ["#9a7656", "#a8835f", "#8a6a4f"]
FUR_LIGHT = ["#e8d7bd", "#f2e6d2", "#d9c2a2"]


def head_angle(x, y):
    # fur on the head sweeps back from the muzzle
    return 190 + (y - 380) * 0.25


def body_angle(x, y):
    # down the back and round the haunch
    return 100 + (x - 450) * 0.12


head_fur = (
    fur(HEAD, 900, head_angle, FUR_DARK + FUR_MID * 3, length=(6, 12))
    + fur(HEAD, 260, head_angle, FUR_LIGHT, length=(6, 11), op=(0.2, 0.5))
)
ear_fur = (
    fur(EAR_NEAR, 110, lambda x, y: 245, FUR_DARK + FUR_MID, length=(8, 16))
    + fur(EAR_FAR, 70, lambda x, y: 255, FUR_DARK, length=(8, 14))
)
body_fur = (
    fur(BODY, 1400, body_angle, FUR_DARK + FUR_MID * 3, length=(8, 15), avoid=[VEST])
    + fur(HAUNCH, 260, lambda x, y: 70 + (x - 400) * 0.5, FUR_DARK + FUR_MID * 2, length=(8, 14))
    + fur(BODY, 260, body_angle, FUR_LIGHT, length=(8, 13), op=(0.2, 0.5), avoid=[VEST])
)
arm_fur = fur(ARM, 220, lambda x, y: 30, FUR_MID * 2 + FUR_DARK, length=(6, 11))
foot_fur = fur(FOOT, 90, lambda x, y: 5, FUR_LIGHT + FUR_MID, length=(8, 14))

# tweed-ish weave on the waistcoat
weave = []
vpoly = flatten(VEST)
for i in range(700):
    p = (random.uniform(280, 660), random.uniform(450, 780))
    if not inside(p, vpoly):
        continue
    ang = random.choice([60, 150]) + random.gauss(0, 6)
    L = random.uniform(5, 10)
    a = math.radians(ang)
    weave.append(
        f'<path d="M {p[0]:.1f} {p[1]:.1f} l {math.cos(a)*L:.1f} {math.sin(a)*L:.1f}" '
        f'stroke="{random.choice(["#a85a3f", "#f6c3a4", "#c0704f"])}" stroke-width="1.6" '
        f'stroke-opacity="{random.uniform(0.18, 0.4):.2f}"/>'
    )
weave = "\n".join(weave)

# grass tufts along the ground
grass = []
for i in range(170):
    x = random.uniform(120, 910)
    y = random.uniform(830, 930)
    h = random.uniform(14, 40)
    lean = random.gauss(0, 8)
    grass.append(
        f'<path d="M {x:.1f} {y:.1f} q {lean/2:.1f} {-h/2:.1f} {lean:.1f} {-h:.1f}" '
        f'stroke="{random.choice(["#6f8a4e", "#8ea566", "#5c7542", "#a3b87c"])}" '
        f'stroke-width="{random.uniform(1.6, 3.2):.1f}" stroke-opacity="{random.uniform(0.35, 0.75):.2f}"/>'
    )
grass = "\n".join(grass)

# handwriting squiggles on the pages
def scribble(x0, y0, x1, slope, wob=2.2):
    pts = []
    x = x0
    while x < x1:
        y = y0 + (x - x0) * slope + random.uniform(-wob, wob)
        pts.append(f"{x:.1f} {y:.1f}")
        x += random.uniform(3, 6)
    return f'<polyline points="{" ".join(pts)}" fill="none" stroke="#5a4a6e" stroke-width="1.6" stroke-opacity="0.55" stroke-linejoin="round"/>'


writing = "\n".join(
    [scribble(578, 716 + i * 13, (712, 712, 688)[i], -0.075) for i in range(3)]
    + [scribble(744, 704 + i * 13, (872, 872, 872, 810)[i], 0.05) for i in range(4)]
)

svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <!-- Option 3: a rabbit in a waistcoat writing in a notebook on a tree
       stump, in a soft storybook watercolour style. Generated by 3-storybook.py. -->
  <defs>
    <clipPath id="squircle"><rect x="100" y="100" width="824" height="824" rx="186"/></clipPath>
    <filter id="drop" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000" flood-opacity="0.35"/>
    </filter>
    <!-- watercolour wash: wobbly edge, uneven pigment, darker rim -->
    <filter id="wash" x="-10%" y="-10%" width="120%" height="120%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="3" seed="2" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="9" xChannelSelector="R" yChannelSelector="G" result="w"/>
      <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="3" seed="8" result="blot"/>
      <feColorMatrix in="blot" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.9 0 0 0 0.3" result="blotA"/>
      <feComposite in="w" in2="blotA" operator="in" result="uneven"/>
      <feMorphology in="w" operator="erode" radius="2.5" result="er"/>
      <feComposite in="w" in2="er" operator="out" result="rim"/>
      <feGaussianBlur in="rim" stdDeviation="1" result="rimSoft"/>
      <feMerge><feMergeNode in="uneven"/><feMergeNode in="rimSoft"/></feMerge>
    </filter>
    <filter id="soft" x="-20%" y="-20%" width="140%" height="140%">
      <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves="2" seed="5" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="16" xChannelSelector="R" yChannelSelector="G" result="w"/>
      <feGaussianBlur in="w" stdDeviation="10"/>
    </filter>
    <filter id="line" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="3" result="warp"/>
      <feDisplacementMap in="SourceGraphic" in2="warp" scale="3" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <!-- cold-press paper grain, multiplied over everything -->
    <filter id="paper" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
      <feTurbulence type="fractalNoise" baseFrequency="0.5" numOctaves="3" seed="12" result="n"/>
      <feDiffuseLighting in="n" surfaceScale="1.4" lighting-color="#fff" result="lit">
        <feDistantLight azimuth="225" elevation="62"/>
      </feDiffuseLighting>
      <feComponentTransfer in="lit" result="grain">
        <feFuncR type="linear" slope="0.25" intercept="0.78"/>
        <feFuncG type="linear" slope="0.25" intercept="0.78"/>
        <feFuncB type="linear" slope="0.25" intercept="0.78"/>
      </feComponentTransfer>
      <feBlend in="SourceGraphic" in2="grain" mode="multiply"/>
    </filter>
    <radialGradient id="sky" cx="470" cy="470" r="420" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#cfdccb" stop-opacity="0.75"/>
      <stop offset="0.6" stop-color="#dfe6d2" stop-opacity="0.45"/>
      <stop offset="1" stop-color="#f4ecdb" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="feather" x1="0" y1="1" x2="1" y2="0">
      <stop offset="0" stop-color="#d9d4e6"/>
      <stop offset="1" stop-color="#ffffff"/>
    </linearGradient>
  </defs>

  <rect x="100" y="100" width="824" height="824" rx="186" fill="#f6efe0" filter="url(#drop)"/>
  <g clip-path="url(#squircle)">
   <g filter="url(#paper)">
    <rect x="100" y="100" width="824" height="824" fill="#f6efe0"/>

    <!-- background washes -->
    <ellipse cx="470" cy="500" rx="380" ry="360" fill="url(#sky)" filter="url(#soft)"/>
    <path d="M 100 850 C 260 800, 420 820, 560 812 C 700 804, 820 790, 924 810 L 924 924 L 100 924 Z"
          fill="#a9bd86" fill-opacity="0.55" filter="url(#wash)"/>
    <path d="M 100 890 C 300 860, 600 870, 924 860 L 924 924 L 100 924 Z"
          fill="#7f9a5c" fill-opacity="0.35" filter="url(#wash)"/>
    <ellipse cx="470" cy="856" rx="200" ry="20" fill="#5d6f63" fill-opacity="0.28" filter="url(#soft)"/>
    <g fill="none" stroke-linecap="round">{grass}</g>

    <!-- ears -->
    <path d="{d(EAR_FAR)}" fill="#8b6a50" fill-opacity="1" filter="url(#wash)"/>
    <path d="M 492 290 C 478 240, 462 180, 470 146 C 476 130, 490 134, 494 150 C 506 200, 516 250, 524 286 Z"
          fill="#d99a8c" fill-opacity="0.55" filter="url(#wash)"/>
    <g fill="none" stroke-linecap="round">{ear_fur}</g>

    <!-- body -->
    <path d="{d(BODY)}" fill="#a98466" fill-opacity="1" filter="url(#wash)"/>
    <path d="M 300 600 C 300 700, 330 800, 400 840 C 340 760, 330 660, 360 560 Z"
          fill="#6f523e" fill-opacity="0.35" filter="url(#wash)"/>
    <path d="M 520 486 C 566 500, 610 540, 626 600 C 580 560, 540 520, 500 496 Z" fill="#f5ecdc" fill-opacity="0.9" filter="url(#wash)"/>
    <path d="M 310 790 C 300 720, 360 690, 440 700 C 500 712, 520 780, 480 830 C 440 860, 340 850, 310 790 Z"
          fill="#7a5a43" fill-opacity="0.32" filter="url(#soft)"/>
    <path d="M 340 760 C 350 726, 400 716, 440 728" fill="none" stroke="#e8d5b8" stroke-width="10" stroke-opacity="0.35" filter="url(#soft)"/>
    <g fill="none" stroke-linecap="round">{body_fur}</g>

    <!-- waistcoat -->
    <path d="{d(VEST)}" fill="#eaa27d" fill-opacity="1" filter="url(#wash)"/>
    <path d="M 300 700 C 300 620, 330 540, 390 480 C 370 560, 360 640, 380 722 Z"
          fill="#b0603f" fill-opacity="0.38" filter="url(#soft)"/>
    <g fill="none" stroke-linecap="round">{weave}</g>
    <path d="M 404 466 C 462 484, 560 532, 622 604" fill="none" stroke="#8c4430" stroke-width="5"
          stroke-opacity="0.55" stroke-linecap="round" filter="url(#line)"/>
    <path d="M 622 604 C 644 662, 648 722, 634 774 C 604 768, 590 752, 566 748" fill="none"
          stroke="#8c4430" stroke-width="3.5" stroke-opacity="0.5" stroke-linecap="round" filter="url(#line)"/>
    <path d="M 500 690 l 46 2" stroke="#8c4430" stroke-width="3" stroke-opacity="0.5" stroke-linecap="round"/>
    <!-- watch chain -->
    <path d="M 624 686 C 600 716, 560 712, 530 690" fill="none" stroke="#c99a3e" stroke-width="2.6"
          stroke-dasharray="3 3" stroke-opacity="0.9"/>
    <g fill="#d6ab52" stroke="#8a6420" stroke-width="1.5">
      <circle cx="626" cy="640" r="7"/><circle cx="634" cy="686" r="7"/><circle cx="634" cy="732" r="7"/>
    </g>
    <g fill="#fff6dc"><circle cx="624" cy="638" r="2.2"/><circle cx="632" cy="684" r="2.2"/><circle cx="632" cy="730" r="2.2"/></g>

    <path d="M 420 470 C 470 500, 540 500, 600 476 C 560 520, 480 530, 420 500 Z" fill="#5a3b2c" fill-opacity="0.3" filter="url(#soft)"/>
    <!-- haunch and hind foot -->
    <path d="{d(FOOT)}" fill="#e2cfb3" fill-opacity="0.85" filter="url(#wash)"/>
    <g fill="none" stroke-linecap="round">{foot_fur}</g>

    <!-- head -->
    <path d="{d(HEAD)}" fill="#ab8668" fill-opacity="1" filter="url(#wash)"/>
    <path d="M 420 320 C 390 360, 392 430, 430 470 C 420 420, 425 360, 450 316 Z"
          fill="#6b4e3b" fill-opacity="0.3" filter="url(#soft)"/>
    <path d="M 642 404 C 656 424, 636 452, 600 462 C 572 468, 556 458, 570 444 C 596 434, 624 424, 642 404 Z"
          fill="#f6eddf" fill-opacity="0.75" filter="url(#soft)"/>
    <g fill="none" stroke-linecap="round">{head_fur}</g>

    <!-- near ear, over the head -->
    <path d="{d(EAR_NEAR)}" fill="#a3805f" fill-opacity="1" filter="url(#wash)"/>
    <path d="{d(EAR_NEAR_INNER)}" fill="#e6aa98" fill-opacity="0.6" filter="url(#wash)"/>
    <path d="M 378 150 C 392 210, 420 260, 440 300" fill="none" stroke="#5e4232" stroke-width="3"
          stroke-opacity="0.35" filter="url(#line)"/>

    <!-- face -->
    <ellipse cx="566" cy="352" rx="25" ry="26" fill="#efe1c8" fill-opacity="0.9"/>
    <ellipse cx="568" cy="352" rx="18" ry="20" fill="#2a1b13"/>
    <ellipse cx="570" cy="354" rx="11" ry="12" fill="#4a2f20" fill-opacity="0.7"/>
    <circle cx="574" cy="344" r="5.5" fill="#fffaf0"/>
    <circle cx="563" cy="361" r="2" fill="#fffaf0" fill-opacity="0.7"/>
    <path d="M 655 390 C 663 388, 670 394, 668 402 C 664 408, 656 406, 652 400 Z" fill="#b5706a" fill-opacity="0.85"/>
    <path d="M 660 404 C 660 416, 654 426, 644 430" fill="none" stroke="#5a3a2c" stroke-width="2.2"
          stroke-opacity="0.6" stroke-linecap="round"/>
    <g fill="none" stroke="#3d2a20" stroke-width="1.3" stroke-opacity="0.45" stroke-linecap="round">
      <path d="M 640 412 C 680 398, 712 392, 744 392"/>
      <path d="M 642 418 C 684 414, 716 416, 748 424"/>
      <path d="M 638 424 C 676 432, 702 444, 728 460"/>
    </g>

    <!-- stump -->
    <path d="{d(STUMP)}" fill="#8c6f55" fill-opacity="1" filter="url(#wash)"/>
    <path d="M 626 780 C 628 830, 624 870, 616 898 M 676 790 C 678 840, 676 880, 674 912 M 736 792 C 738 840, 736 890, 734 924 M 796 788 C 798 840, 796 880, 792 912 M 840 780 C 842 820, 842 860, 848 890"
          fill="none" stroke="#5b4a3a" stroke-width="3" stroke-opacity="0.45" filter="url(#line)"/>
    <path d="M 818 770 C 832 820, 846 860, 866 890 L 878 888 C 864 830, 858 780, 860 742 Z"
          fill="#4f4034" fill-opacity="0.35" filter="url(#wash)"/>
    <path d="M 760 820 C 770 830, 772 850, 760 860" fill="none" stroke="#7f9a5c" stroke-width="6" stroke-opacity="0.6" filter="url(#wash)"/>

    <!-- notebook -->
    <path d="{d(COVER)}" fill="#4b4593" fill-opacity="0.92" filter="url(#wash)"/>
    <path d="{d(PAGE_L)}" fill="#fbf6ea" filter="url(#line)"/>
    <path d="{d(PAGE_R)}" fill="#fdf9ef" filter="url(#line)"/>
    <path d="M 724 690 C 726 715, 728 740, 730 764" fill="none" stroke="#8e86b8" stroke-width="2.4" stroke-opacity="0.7"/>
    <g fill="none" stroke="#cfc6b4" stroke-width="1.4" stroke-opacity="0.9">
      <path d="M 560 781 C 612 765, 684 761, 730 769 C 772 759, 840 763, 891 777"/>
      <path d="M 556 786 C 610 770, 684 766, 730 774 C 772 764, 840 768, 894 782"/>
    </g>
    <path d="M 846 768 C 850 790, 846 806, 858 822" fill="none" stroke="#e4a07f" stroke-width="6" stroke-opacity="0.95" stroke-linecap="square"/>
    {writing}

    <!-- far paw resting on the page -->
    <ellipse cx="612" cy="742" rx="19" ry="11" fill="#b38f70" fill-opacity="0.95" filter="url(#wash)"/>
    <path d="M 618 746 l 10 -1 M 616 740 l 12 -2" stroke="#6f4f3a" stroke-width="1.6" stroke-opacity="0.5" stroke-linecap="round"/>

    <!-- arm, quill and paw -->
    <path d="{d(ARM)}" fill="#a98466" fill-opacity="1" filter="url(#wash)"/>
    <g fill="none" stroke-linecap="round">{arm_fur}</g>
    <path d="M 698 733 C 714 680, 742 610, 792 500" fill="none" stroke="#6a5a52" stroke-width="3.4" stroke-linecap="round"/>
    <path d="M 712 652 C 700 610, 734 540, 800 470 C 812 520, 784 590, 736 640 Z"
          fill="url(#feather)" fill-opacity="0.95" filter="url(#wash)"/>
    <path d="M 712 652 C 726 616, 760 560, 800 470" fill="none" stroke="#9a92b6" stroke-width="2" stroke-opacity="0.8"/>
    <g fill="none" stroke="#a9a2c4" stroke-width="1.2" stroke-opacity="0.6">
      <path d="M 730 610 l -18 -6"/><path d="M 742 590 l -20 -8"/><path d="M 754 568 l -20 -10"/>
      <path d="M 766 548 l -18 -12"/><path d="M 778 526 l -14 -12"/>
      <path d="M 736 616 l 14 2"/><path d="M 750 596 l 16 2"/><path d="M 762 576 l 16 0"/>
    </g>
    <path d="M 698 733 l 4 -12" stroke="#2c2440" stroke-width="3" stroke-linecap="round"/>
    <ellipse cx="704" cy="680" rx="20" ry="15" fill="#c4a283" fill-opacity="0.9" filter="url(#wash)"/>
    <path d="M 692 686 C 698 692, 708 694, 718 688" fill="none" stroke="#6f4f3a" stroke-width="2" stroke-opacity="0.5"/>

    <!-- a few fine sepia contour touches -->
    <g fill="none" stroke="#4a3426" stroke-width="2.2" stroke-opacity="0.38" stroke-linecap="round" filter="url(#line)">
      <path d="M 420 312 C 462 274, 540 268, 592 300 C 628 322, 652 360, 664 394"/>
      <path d="M 642 446 C 626 459, 600 470, 575 473"/>
      <path d="M 366 140 C 374 108, 410 108, 426 136 C 454 182, 492 248, 508 292"/>
      <path d="M 288 682 C 280 762, 318 832, 400 848"/>
    </g>
   </g>
  </g>
</svg>
"""

open(OUT, "w").write(svg)
print("wrote", OUT, len(svg) // 1024, "KB")
