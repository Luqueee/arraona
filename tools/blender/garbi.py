"""Source of public/models/garbi.glb: the Garbí 3.0 Biturbo, an invented grand tourer in the manner of the nineties.

Run: Blender --background --python tools/blender/garbi.py

Built with the tools of car.py: the same two cages, cut into panels in their unrolled domain. The lid of the lower cage
is visible all round here: it forms the bonnet, the shelf the low cabin sits on, the haunches and the tail.
"""
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import car as base
from car import Mesh, add_solid, grow, lathe, loft, region, round_corners, rounded_box, skin, smooth, spline, superellipse, ticks, tube, unit

# car.py measures everything from its own module constants, so the second car replaces them. Same frame as there.
vars(base).update(
    LENGTH=4.48, WIDTH=1.82, HEIGHT=1.27, AXLE=1.29, HUB_X=.77, WHEEL_R=.322, WHEEL_W=.245, NOSE=2.28, TAIL=-2.20, ARCH_R=.368,
)
from car import AXLE, GAP, EDGE, GAUGE, GAUGE_TILT, HUB_X, STEER_TILT, WHEEL_HUB, WHEEL_R, WHEEL_W

# The cabin is modelled where the Vallesa has it, then moved here: the driver keeps the same posture, lower and further back.
CABIN = np.array([0, -.20, -.13])
O = GAP / 2 + EDGE
# Rear lamps, outer to inner: x, z and radius of each round.
ROUNDS = ((.655, .690, .066), (.510, .706, .050), (.399, .718, .036))


def side(y, z):
    return "side", y, z


def rear(x, z):
    return "rear", x, z


def lower_cage():
    plan = np.array([
        (0, 2.28), (.21, 2.270), (.42, 2.228), (.60, 2.135), (.725, 1.99),
        (.80, 1.82), (.845, 1.64), (.872, 1.46), (.884, 1.29), (.881, 1.10), (.873, .90), (.866, .68),
        (.862, .44), (.862, .14), (.866, -.16), (.874, -.45), (.887, -.72), (.902, -.95), (.910, -1.12),
        (.911, -1.29), (.905, -1.47), (.884, -1.66), (.835, -1.84),
        (.752, -1.99), (.615, -2.09), (.42, -2.15), (.21, -2.185), (0, -2.20),
    ])
    zf = np.array([.150, .170, .225, .30, .39, .470, .535, .585, .628, .662, .690])
    zs = np.array([.150, .172, .225, .31, .45, .585, .680, .735, .785, .825, .852])
    zr = np.array([.215, .24, .30, .39, .50, .605, .700, .775, .838, .880, .908])
    df = np.array([.10, .045, .015, .003, 0, .010, .028, .052, .085, .130, .185])
    ds = np.array([.10, .058, .036, .012, .026, .024, .012, 0, .026, .062, .115])
    dr = np.array([.12, .06, .02, .003, 0, .006, .016, .030, .055, .095, .150])
    y = plan[:, 1:2]
    front, back = smooth((y - .70) / 1.35), smooth((-.35 - y) / 1.6)
    ahead, behind = smooth((y - 1.25) / .8), smooth((-1.35 - y) / .7)
    z = zs + (zf - zs) * front + (zr - zs) * back
    d = ds + (df - ds) * ahead + (dr - ds) * behind
    # The front wings rise a little over the wheels.
    z[:, 8:] += (.022 * np.exp(-(((y - 1.22) / .33) ** 2)))
    drum = base.drum_points(plan, z, d)
    ys = [-2.3, -2.12, -1.95, -1.75, -1.4, -1.0, -.5, 0, .5, .8, 1.0, 1.29, 1.55, 1.8, 1.98, 2.1, 2.3]
    zs = [.905, .916, .921, .922, .920, .910, .899, .893, .893, .890, .880, .848, .810, .765, .728, .700, .66]
    lid = base.lid_points(drum, 4, ys, zs, 2.7, 7, .015)
    creases = [((u, 7), (u + 1, 7), .5 if 8 <= u <= 20 else .25) for u in range(5, 23)]
    creases += [((u, 3), (u + 1, 3), .3) for u in range(9, 19)]
    creases += [((u, 1), (u + 1, 1), .4) for u in range(27)]
    # Two long folds frame the bonnet; a turned-up lip ends the tail.
    lines = [((i, 2), (i + 1, 2), .6) for i in range(1, 9)]
    creases += [((u, 10), (u + 1, 10), .55) for u in range(22, 27)]
    return base.subdivide("garbi_lower", drum, lid, 4, creases, lines)


def greenhouse_cage():
    foot = np.array([
        (0, .80, .845), (.20, .785, .845), (.39, .73, .84), (.545, .635, .835), (.63, .515, .825),
        (.672, .37, .82), (.69, .20, .815), (.699, .02, .815), (.702, -.16, .815), (.702, -.34, .82), (.699, -.52, .825),
        (.691, -.70, .835), (.677, -.88, .845), (.655, -1.06, .86), (.622, -1.24, .875), (.575, -1.42, .885),
        (.505, -1.58, .895), (.39, -1.675, .90), (.265, -1.72, .90), (.13, -1.738, .90), (0, -1.745, .90),
    ])
    crest = np.array([
        (0, -.02, 1.205), (.16, -.025, 1.204), (.31, -.045, 1.198), (.42, -.085, 1.190), (.485, -.145, 1.180),
        (.513, -.215, 1.174), (.528, -.30, 1.172), (.536, -.385, 1.170), (.539, -.47, 1.168), (.538, -.555, 1.164), (.533, -.64, 1.158),
        (.525, -.72, 1.150), (.512, -.795, 1.141), (.495, -.865, 1.131), (.470, -.93, 1.121), (.435, -.985, 1.113),
        (.38, -1.025, 1.110), (.285, -1.052, 1.115), (.19, -1.068, 1.120), (.095, -1.076, 1.123), (0, -1.08, 1.124),
    ])
    drum = base.house_points(foot, crest, 7, .030)
    ys = [-1.08, -.95, -.80, -.60, -.40, -.25, -.10, -.02]
    zs = [1.130, 1.166, 1.200, 1.233, 1.250, 1.249, 1.229, 1.208]
    lid = base.lid_points(drum, 4, ys, zs, 2.6, 5)
    creases = [((u, 6), (u + 1, 6), .18) for u in range(20)]
    return base.subdivide("garbi_house", drum, lid, 4, creases, [])


class Garbi(base.Car):
    def __init__(self):
        super().__init__("garbi")
        self.number = "ARR 3024"

    def surfaces(self):
        return lower_cage(), greenhouse_cage()

    def shapes(self):
        low, high = self.low, self.high
        off = 1.0
        s = self.s = {}
        s["arch_f"], s["arch_r"] = self.arch(AXLE), self.arch(-AXLE)
        s["bumper_f"] = low([("uv", -off, -2), ("uv", -off, 14), ("uv", 5.1, 14), ("uv", 5.1, 7.6), side(1.80, .47), side(1.765, .36), side(1.76, .05)], [0, 0, 0, .03, .05, 0, 0])
        s["door"] = low([("uv", 11.45, 16), side(.575, .78), side(.60, .50), side(.585, .250), side(-.45, .255), side(-.535, .40), side(-.565, .62), side(-.57, .80), ("uv", 15.45, 16)], [0, .2, .3, .07, .10, .15, .2, 0, 0])
        s["sill"] = low([side(1.0, .196), side(-1.0, .206), ("uv", 18.6, -2), ("uv", 9.0, -2)])
        s["bumper_r"] = low([("uv", 28, -2), ("uv", 28, 4.55), ("uv", 24.4, 4.55), ("uv", 23.0, 4.75), ("uv", 21.8, 4.75), side(-1.735, .46), side(-1.74, .05)], [0, 0, .2, .05, .04, .02, 0])
        s["tail"] = low([("uv", 28, 4.55), ("uv", 25.42, 4.55), ("uv", 25.42, 14), ("uv", 28, 14)], [0, .04, 0, 0])
        s["lamp_f"] = low([("uv", 2.75, 7.35), ("uv", 4.1, 7.15), ("uv", 5.6, 7.55), ("uv", 6.7, 8.75), ("uv", 5.7, 9.35), ("uv", 4.1, 9.35), ("uv", 2.85, 8.8)], [.05, .4, .4, .02, .4, .4, .05])
        s["intake"] = low([("uv", -off, 1.35), ("uv", 2.5, 1.35), ("uv", 3.25, 1.9), ("uv", 3.0, 3.1), ("uv", 2.3, 3.65), ("uv", -off, 3.65)], [0, .06, .05, .05, .06, 0])
        s["vent"] = low([("uv", 3.75, 1.9), ("uv", 4.8, 2.0), ("uv", 4.9, 4.4), ("uv", 3.75, 4.2)], [.045, .05, .06, .05])
        s["lip"] = low([("uv", -off, -2), ("uv", 5.6, -2), ("uv", 5.6, 1.0), ("uv", -off, 1.0)])
        s["diffuser"] = low([("uv", 28, 2.35), ("uv", 25.2, 2.35), ("uv", 24.0, 1.25), ("uv", 21.7, 1.25), ("uv", 21.7, -2), ("uv", 28, -2)], [0, .06, .08, 0, 0, 0])
        foot, head = (self.lower.look("rear", .002, z)[1] for z in (.638, .762))
        s["recess"] = low([("uv", 28, foot), rear(.292, .638), rear(.284, .762), ("uv", 28, head)], [0, .02, .02, 0])
        for i, (x, z, r) in enumerate(ROUNDS):
            s[f"round_{i}"] = low([rear(x + r * math.cos(t), z + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 36, endpoint=False)])
        s["gill"] = low([side(.815, .505), side(.690, .505), side(.655, .635), side(.780, .635)], .014)
        s["flap"] = low([side(-1.42, .745), side(-1.57, .745), side(-1.57, .835), side(-1.42, .835)], .04)
        s["reflector"] = low([("uv", 22.7, 2.3), ("uv", 24.2, 2.6), ("uv", 24.2, 3.0), ("uv", 22.7, 2.75)], .010)

        s["screen"] = high([("uv", -off, -2), ("uv", 4.05, -2), ("uv", 4.05, 5.78), ("uv", -off, 5.78)], [0, 0, .06, 0])
        s["screen_in"] = high([("uv", -off, 1.35), ("uv", 3.6, 1.35), ("uv", 3.92, 1.7), ("uv", 3.88, 5.35), ("uv", 3.4, 5.5), ("uv", -off, 5.5)], [0, .04, .05, .04, .04, 0])
        s["frame"] = high([("uv", 4.42, -2), ("uv", 4.42, 5.72), side(-.30, 1.186), side(-.62, 1.178), side(-.95, 1.128), side(-1.47, .955), ("uv", 15.7, -2)], [0, .07, 0, .3, .5, .05, 0])
        s["pane_f"] = high([("uv", 4.72, 2.4), side(.38, .925), side(-.505, .932), side(-.560, 1.166), side(-.25, 1.170), ("uv", 4.72, 5.35)], [.012, .02, .02, .02, .3, .05])
        s["pane_q"] = high([side(-.590, .934), side(-1.34, .972), side(-.95, 1.108), side(-.643, 1.160)], [.02, .03, .3, .02])
        s["rear"] = high([("uv", 21, -2), ("uv", 16.1, -2), ("uv", 16.1, 5.8), ("uv", 21, 5.8)], [0, 0, .06, 0])
        s["rear_in"] = high([("uv", 21, 1.0), ("uv", 16.6, 1.0), ("uv", 16.5, 5.3), ("uv", 21, 5.3)], [0, .06, .06, 0])

    # ------------------------------------------------------------ shell

    def deck(self, x, y):
        """Unrolled position on the lid seen from above."""
        return self.hood.points([("top", x, y)])[0]

    def panels(self):
        B, L, D, G, R, s = self.body, self.lower, self.hood, self.house, self.roof, self.s
        half = Mesh()
        us = ticks(L.nu, {0: 3, 1: 4, 2: 5, 3: 6, 4: 5, 5: 4, 6: 3, 21: 4, 22: 5, 23: 5, 24: 4, 25: 3, 26: 3, -1: 2, 9: 3, 10: 3})
        vs = np.sort(np.r_[ticks(L.nv, {0: 1, 1: 3, 2: 4, 3: 3, 7: 3, -1: 2}), [6.85, 7.15]])
        # Wings, doors and tailgate run on over the edge between drum and lid; only the bonnet leaves a gap there.
        edges = (0, 0, 0, 0)
        rounds = [f"round_{i}" for i in range(len(ROUNDS))]

        def panel(ins, outs, mat="paint", **k):
            reg = region(L, [grow(s[i], -O) for i in ins], [grow(s[i], O) for i in outs], us, vs, edges, k.pop("extra", None))
            skin(half, L, reg, mat, **k)

        # Handle cup pressed into the door skin.
        cup = L.points([side(-.41, .765)])[0]
        self.cups = [cup]
        axes = np.array([.075, .026])

        def relief(st):
            r = np.linalg.norm((st - cup) / axes, axis=1)
            return .012 * np.where(r < 1, (1 - np.clip(r, 0, 1) ** 4) ** 2, 0)

        rings = np.array([cup + axes * f * np.array([math.cos(t), math.sin(t)]) for f, m in ((.25, 6), (.5, 12), (.7, 18), (.84, 24), (.95, 28), (1.04, 28)) for t in np.linspace(0, 2 * math.pi, m, endpoint=False)])

        panel(["bumper_f"], ["lamp_f", "intake", "vent", "lip", "arch_f"])
        panel(["bumper_f", "lip"], ["arch_f"], "trim")
        panel([], ["bumper_f", "door", "tail", "bumper_r", "arch_f", "arch_r", "lamp_f", "sill", "gill", "recess", *rounds])
        panel(["sill"], ["arch_f", "arch_r", "bumper_f", "bumper_r"], "trim")
        panel(["door"], ["sill"], relief=relief, extra=rings)
        panel(["tail"], ["recess", *rounds])
        panel(["bumper_r"], ["arch_r", "diffuser", "reflector"])
        panel(["bumper_r", "diffuser"], ["arch_r"], "trim")

        # Lid: bonnet, scuttle, the shelf beside the cabin with the door's upper edge, tailgate and haunches.
        end = D.T[-1]
        lip = [self.deck(x, .83 - .25 * (x / .70) ** 2.2) for x in np.linspace(.002, .70, 24)]
        lip[0][1] = -1
        lip.append(np.array([lip[-1][0], end + .5]))
        lip = np.array(lip)
        tip = np.array([(-1, end + .5), (-1, -1)])
        bonnet = round_corners(np.vstack([lip, tip]), 0)
        scuttle = round_corners(np.vstack([lip + (.20, 0), lip[::-1]]), 0)
        a, b = (self.deck(.70, y)[0] for y in (.578, -.570))
        door = np.array([(a, -1), (b, -1), (b, end + .5), (a, end + .5)], float)
        gate = np.array([self.deck(x, y) for x, y in ((.560, -1.30), (.565, -1.52), (.50, -1.80), (.40, -2.00), (.372, -2.075))])
        gate = round_corners(np.vstack([(gate[0][0], -1), gate, (D.S[-1] + .5, gate[-1][1]), (D.S[-1] + .5, -1)]), [0, 0, .15, .15, .1, 0, 0, 0])
        hu, hv = ticks(D.nu, {0: 5, 1: 4, 17: 3, 18: 5, -1: 2}), ticks(D.nv, {-1: 2, 3: 6})
        # The cabin's footprint on the lid, drawn in a little so that the seal covers the cut.
        foot = []
        for u in np.linspace(0, G.nu, 81):
            col, n = G.sample(np.full(50, u), np.linspace(0, 4, 50))
            k = int(np.argmin([abs(p[2] - self.lid_height(abs(p[0]), p[1])) for p in col]))
            q = col[k] - unit(n[k] * (1, 1, 0)) * .010
            foot.append(self.deck(max(q[0], .002), q[1]))
        foot[0][1] = foot[-1][1] = -1
        cabin = round_corners(np.array(foot), 0)
        skin(half, D, region(D, [grow(bonnet, -O)], [], hu, hv, (GAP, 0, 0, GAP)), "paint")
        skin(half, D, region(D, [scuttle], [grow(door, O), cabin], hu, hv), "trim", offset=-.006, flange=False)
        skin(half, D, region(D, [grow(door, -O)], [grow(scuttle, .001), bonnet, cabin], hu, hv), "paint")
        skin(half, D, region(D, [], [grow(bonnet, O), grow(scuttle, .001), grow(door, O), grow(gate, O), cabin], hu, hv), "paint")
        skin(half, D, region(D, [grow(gate, -O)], [cabin], hu, hv), "paint")

        # Dark inner skins stop daylight showing through the shut gaps.
        openings = ["arch_f", "arch_r", "lamp_f", "intake", "vent", "recess", "gill", *rounds]
        cu, cv = ticks(L.nu, {-1: 1, 3: 2, 4: 2, 22: 2, 23: 2}), np.array([0, 1, 2, 3, 5, 7, 8, 9, 10.0])
        skin(half, L, region(L, [], [grow(s[i], .012) for i in openings], cu, cv), "shell", offset=-.018, flange=False)
        ahead = round_corners(np.vstack([lip + (.05, 0), tip]), 0)
        coarse = ticks(D.nu, {-1: 1}), ticks(D.nv, {-1: 2})
        skin(half, D, region(D, [ahead], [], *coarse), "shell", offset=-.02, flange=False)
        skin(half, D, region(D, [], [ahead, cabin], *coarse), "shell", offset=-.02, flange=False)

        gu = ticks(G.nu, {0: 3, 1: 3, 2: 3, 3: 4, 4: 4, 15: 4, 16: 4, 17: 3, -1: 2})
        gv = ticks(G.nv, {-1: 2})

        def house(ins, outs, mat, fit=O, **k):
            reg = region(G, [grow(s[i], -O) for i in ins], [grow(s[i], fit) for i in outs], gu, gv, (0, 0, 0, .001))
            skin(half, G, reg, mat, **k)

        house([], ["screen", "rear", "frame"], "paint")
        # Side glass lies flush with the black band around it.
        house(["frame"], ["pane_f", "pane_q"], "trim_gloss")
        windows = ["screen_in", "rear_in", "pane_f", "pane_q"]
        holes = [grow(s[i], .004) for i in windows]
        skin(half, G, region(G, [], holes, gu, gv), "shell", offset=-.012, flange=False)
        # Dark up to the window sills, light above.
        sill = round_corners(G.st(np.array([-1, 22, 22, -1.0]), np.array([-2, -2, 2.35, 2.35])), 0, .1)
        self.inner(self.half_cabin, G, region(G, [sill], holes, gu, gv), "dash", .024, .006)
        self.inner(self.half_cabin, G, region(G, [], [sill, *holes], gu, gv), "headliner", .024, .006)
        house(["screen"], ["screen_in"], "trim_gloss", 0, backing=(.004, "cabin"))
        house(["rear"], ["rear_in"], "trim_gloss", 0, backing=(.004, "cabin"))
        panes = Mesh()
        for name, fit in (("screen_in", 0), ("rear_in", 0), ("pane_f", O), ("pane_q", O)):
            reg = region(G, [grow(s[name], -fit)], [], gu, gv)
            skin(panes, G, reg, "glass", depth=.003, edge=.001, flange=bool(fit))
            skin(self.half_inside, G, reg, "glass_inside", offset=-.005, flange=False, flip=True)
        self.glass.merge_both(panes)

        skin(half, R, region(R, [], [], ticks(R.nu, {0: 3, 1: 3, -1: 2}), ticks(R.nv, {-1: 4, 3: 6}), (O, O, 0, .001)), "paint")
        whole = region(R, [], [], ticks(R.nu, {-1: 2}), ticks(R.nv, {-1: 2}))
        skin(half, R, whole, "shell", offset=-.012, flange=False)
        skin(self.half_cabin, R, whole, "headliner", offset=-.024, flange=False, flip=True)
        self.waist(half)
        B.merge_both(half)

    def waist(self, half):
        """Slim seal where the cabin rises out of the lid."""
        G, D = self.house, self.hood
        rows = []
        for u in np.linspace(0, G.nu, 90):
            col, n = G.sample(np.full(50, u), np.linspace(0, 4, 50))
            z = np.array([self.lid_height(abs(p[0]), p[1]) for p in col])
            k = int(np.argmin(np.abs(col[:, 2] - z)))
            p, m = col[k] * (1, 1, 0) + (0, 0, z[k]), n[k]
            flat = unit(m * (1, 1, 0))
            if abs(p[0]) < 1e-4:
                flat[0] = 0
            foot = p + flat * .013
            foot[2] = self.lid_height(abs(foot[0]), foot[1])
            rows.append([foot - (0, 0, .003), foot + (0, 0, .003) - flat * .002, p + m * .0035 + (0, 0, .010), p - m * .004 + (0, 0, .013)])
        v, f = loft(rows, closed=False)
        self.solid(half, v, f, "trim", 60, toward=(0, 0, 1))

    def lid_height(self, x, y):
        hit = self.hood.cast((x, y, 3), (0, 0, -1))
        if hit is None:
            return self.lower.sample(*self.lower.look("side", y, .83))[0][2]
        return self.hood.sample(*hit)[0][2]

    def front(self):
        L, s = self.lower, self.s
        half, lens, glow = Mesh(), Mesh(), Mesh()
        self.well(half, "lamp_f", .095, "trim_gloss", "lamp_housing", grid=2)
        self.well(half, "intake", .09, "trim", "shell")
        self.well(half, "vent", .06, "trim", "trim")
        us, vs = ticks(L.nu, {-1: 5}), ticks(L.nv, {-1: 2})
        skin(lens, L, region(L, [grow(s["lamp_f"], -.0025)], [], us, vs), "lens_clear", depth=.010)
        self.glass.merge_both(lens)
        # Three rounds that shrink towards the wing, answering the ones at the back.
        for u, v, r, deep in ((3.35, 8.15, .043, .038), (4.35, 8.32, .036, .036), (5.25, 8.52, .027, .032)):
            p, n = self.on(L, u, v)
            self.lamp_unit(half, glow, p - unit(n + (0, 1.2, 0)) * deep, r)
        path = spline([(2.95, 8.95), (4.1, 9.1), (5.4, 9.12), (6.35, 8.86)], 20)
        p, _ = self.on(L, path[:, 0], path[:, 1], -.013)
        v, f = tube(p, .0045, 8)
        add_solid(glow, v, f, "lamp_head", 50)
        self.strip(half, L, [(4.9, 7.72), (5.4, 7.85), (5.95, 8.2)], .016, -.024, "lamp_amber")
        self.head.merge_both(glow)

        for v in (1.95, 2.5, 3.05):
            self.strip(half, L, [(0, v), (1.6, v), (3.0, v + .03)], .012, -.030, "trim_gloss")
        for v in (2.9, 3.7):
            self.strip(half, L, [(3.6, v), (4.2, v + .05), (4.8, v + .1)], .012, -.016, "trim_gloss")
        # Splitter blade under the nose.
        edge = np.linspace(0, 5.2, 40)
        p, n = self.on(L, edge, np.full(40, .55))
        flat = unit(n * (1, 1, 0))
        fade = smooth((5.2 - edge) / 1.4)[:, None]
        q = p * (1, 1, 0) + (0, 0, .158)
        out = q + flat * (.004 + .030 * fade)
        rows = np.stack([q - flat * .02 + (0, 0, .012), out + (0, 0, .008), out + (0, 0, .001), q - flat * .02 - (0, 0, .004)], 1)
        v, f = loft([list(r) for r in rows], closed=False)
        self.solid(half, v, f, "trim", 30, toward=(0, 1, .3))
        self.body.merge_both(half)

        self.plate((0, 1), .428)
        self.emblem(L, "front", (0, .610), .034)
        self.wipers(((-.1, 1.42), (-3.05, 1.55), (-1.3, .95)), ((.25, 1.42), (2.7, 1.52), (1.4, .95)))

    def back(self):
        L, s = self.lower, self.s
        a, b = (L.sample(np.float64(L.nu - .01), np.float64(v))[0] for v in (5.0, 7.0))
        self.gate_tilt = math.atan2(b[1] - a[1], b[2] - a[2])
        half, lens, tail, brake, reverse = Mesh(), Mesh(), Mesh(), Mesh(), Mesh()
        us, vs = ticks(L.nu, {-1: 5}), ticks(L.nv, {-1: 2})
        self.well(half, "recess", .024, "paint", "trim", top=.010)

        def turned(mesh, at, normal, r, profile, seg, mat, angle=40):
            """Revolves (height along the normal, radius) in units of r."""
            m = np.array(base.frame(at, np.cross((0, 0, 1), normal), np.cross(normal, np.cross((0, 0, 1), normal))))
            v, f = lathe([(h * r, q * r) for h, q in profile], seg, "z")
            self.solid(mesh, np.array(v) @ m[:3, :3].T + at, f, mat, angle, toward=normal)

        for i, (x, z, r) in enumerate(ROUNDS):
            name = f"round_{i}"
            self.well(half, name, .046, "trim_gloss", "lamp_housing")
            last = i == len(ROUNDS) - 1
            skin(lens, L, region(L, [grow(s[name], -.002)], [], us, vs), "lens_clear" if last else "lens_red", depth=.008)
            p, n = L.sample(*L.look("rear", x, z))
            at = p - n * .024
            if last:
                turned(reverse, at, n, r, [(.06, .0), (.02, .46), (-.1, .52)][::-1], 24, "lamp_reverse")
                turned(half, at, n, r, [(-.1, .60), (.05, .66), (.05, .84), (-.1, .90)][::-1], 28, "lamp_amber")
            else:
                turned(brake, at, n, r, [(.06, .0), (.02, .44), (-.1, .50)][::-1], 28, "lamp_brake")
                turned(tail, at, n, r, [(-.1, .62), (.06, .67), (.06, .82), (-.1, .87)][::-1], 36, "lamp_tail")
            # Slim bezel around each round.
            ring = grow(s[name], .0005)
            q, m = L.at(ring)
            o, _ = L.at(grow(s[name], .0045))
            v, f = loft([list(q - m * .003), list(q * .5 + o * .5 + m * .0022), list(o - m * .001)], caps=(False, False))
            self.solid(half, v, f, "trim_gloss", 60, toward=n)
        skin(lens, L, region(L, [grow(s["reflector"], -.003)], [], us, vs), "lens_red", depth=.010)
        skin(half, L, region(L, [grow(s["reflector"], .003)], [], us, vs), "lamp_housing", offset=-.012, flange=False)
        self.glass.merge_both(lens)
        # Two broad ribs to each side, short enough to leave the lower edge unbroken.
        for u in (26.0, 25.3):
            self.strip(half, L, [(u, 1.45), (u, 1.75), (u, 2.08)], .050, .010, "trim")

        self.wing(half)
        self.body.merge_both(half)
        self.tail.merge_both(tail)
        self.brake.merge_both(brake)
        self.reverse.merge_both(reverse)

        self.plate((0, -1), .700)
        zb = .815
        self.emblem(L, "rear", (0, zb), .034)
        for word, x in (("Garbí", -.27), ("3.0 Biturbo", .225)):
            v2, f = base.text_mesh(word, "Inter.woff2", .026, 3, .0012, bold=True)
            out = np.zeros((len(v2), 3))
            for i, (tx, tz, h) in enumerate(v2):
                # Seen from behind, left on the car is left in the picture.
                u, w = L.look("rear", abs(x + tx), zb - .004 + tz)
                q, m = self.on(L, np.float64(u if x + tx > 0 else -u), np.float64(w))
                out[i] = q + m * (h + .0014)
            add_solid(self.body, out, f, "letters", 30)

        # One large oval tailpipe in the middle.
        y0 = L.sample(*L.look("rear", .01, .285))[0][1] - .022
        path = [(0, y0, .285), (0, y0 + .06, .285), (0, y0 + .22, .285)]
        outer = [superellipse(q, (0, 0, 1), (1, 0, 0), .043, .062, 2.1, 36) for q in path]
        bore = [superellipse(q, (0, 0, 1), (1, 0, 0), .0385, .0575, 2.1, 36) for q in path]
        v, f = loft([bore[2], bore[0], outer[0], outer[2]], caps=(False, False))
        # Dark from the lip inwards.
        self.solid(self.body, v, f[:36], "shell", 40)
        self.solid(self.body, v, f[36:], "chrome", 40)
        print("outlet", path[0])
        if not self.outward(v, f):
            raise AssertionError("tailpipe winding")
        self.body.add(bore[2], [(0, -1, 0)] * 36, [tuple(range(36)), tuple(reversed(range(36)))], "shell")

    def wing(self, half):
        """A blade with drooping tips on two swept uprights, bolted to the tailgate."""
        stations = np.linspace(0, .735, 26)
        rows = []
        for x in stations:
            t = x / .735
            droop = .075 * smooth((t - .80) / .20) ** 1.2
            chord = .225 - .020 * t**2
            y = -1.975 + .030 * t**2
            z = 1.128 + .012 * (1 - t**2) - droop
            ring = []
            for along, thick in ((0, 0), (.04, .011), (.18, .017), (.45, .015), (.80, .008), (.97, .0045), (1, 0), (.97, -.002), (.80, -.006), (.45, -.010), (.18, -.011), (.04, -.007)):
                lift = -.022 * along + .030 * along**2
                ring.append((x, y - along * chord, z + lift + thick))
            rows.append(ring)
        v, f = loft(rows, caps=(False, True))
        self.solid(half, v, f, "paint", 50)
        if not self.outward(v, f):
            half.f = [tuple(reversed(q)) if k >= len(half.f) - len(f) else q for k, q in enumerate(half.f)]
            o = len(half.n) - 1
            half.n[o] = -half.n[o]
        rings = []
        for t in np.linspace(0, 1, 9):
            y = -1.915 - .125 * t
            z0 = self.lid_height(.46, -1.915) - .012
            z = z0 + (1.129 - z0) * t
            deep = .046 - .010 * math.sin(math.pi * t) + .012 * t
            rings.append(superellipse((.46 + .02 * t, y - .02 * t, z), (0, 1, 0), (1, 0, 0), deep, .0095, 2.6, 20))
        self.closed(half, rings, "paint", 50)
        v, f = rounded_box((.26, .010, .009), .003, 2, Matrix.Translation((0, -2.1975, 1.139)))
        add_solid(self.brake, v, f, "lamp_brake", 40)

    def sides(self):
        L, s = self.lower, self.s
        half = Mesh()
        c = self.cups[0]
        rings = []
        for t in np.linspace(-1, 1, 15):
            q, n = L.at(c + (t * .092, 0))
            lift = .021 * (1 - abs(t) ** 5) - .003
            rings.append(superellipse(q[0] + n[0] * lift, (0, 0, 1), n[0], .0105 * (1 - .35 * abs(t) ** 4), .0055, 2.6, 12))
        self.closed(half, rings, "paint", 50)

        arm = ((.640, .425, .912), (.745, .430, .905), (.815, .440, .915), (.850, .445, .930))
        self.door_mirror(half, (.888, .445, .955), .086, .050, arm)
        # Air leaves the front wheel housing through three slats.
        self.well(half, "gill", .035, "trim", "shell")
        poly = s["gill"]
        lo, hi = poly.min(0), poly.max(0)
        for k in (.22, .5, .78):
            t = lo[1] + (hi[1] - lo[1]) * k
            q = np.array([(x, t) for x in np.linspace(lo[0], hi[0], 40)])
            q = q[base.inside(grow(poly, -.003), q)]
            p, n = L.at(q)
            back = np.linspace(.004, .020, len(q))[:, None]
            rows = np.stack([p - n * back + (0, 0, .013), p - n * (back - .003) + (0, 0, .002), p - n * (back + .004) - (0, 0, .010)], 1)
            v, f = loft([list(r) for r in rows], closed=False)
            self.solid(half, v, f, "trim_gloss", 40, toward=n.mean(0))
        self.housings(half)
        self.body.merge_both(half)
        self.fuel_flap()

    def underside(self):
        B = self.body
        self.floor(-2.02, 2.10, .165)
        self.closed(B, [superellipse((0, y, .235), (1, 0, 0), (0, 0, 1), .30, .055, 3.5, 16) for y in (-1.96, -1.94, -1.72, -1.70)], "exhaust")
        q, g = tube([(0, -1.71, .225), (0, -1.2, .215), (0, -.5, .20), (0, .6, .20)], .030, 8)
        add_solid(B, q, g, "exhaust", 60)
        for x in (-1, 1):
            for y in (AXLE, -AXLE):
                q, g = tube([(x * .30, y - .04, .235), (x * .66, y, .235)], [.045, .028], 8)
                add_solid(B, q, g, "trim", 60)

    # ------------------------------------------------------------ cabin

    def inside(self):
        real, self.cabin = self.cabin, Mesh()
        self.dashboard()
        self.console()
        moving, faces = self.pedals(self.cabin)
        self.moving.update(moving)
        self.points.update(faces)
        for x in (-.37, .37):
            self.bucket(x)
        self.back_seats()
        real.merge(self.cabin, Matrix.Translation(CABIN))
        self.cabin = real
        self.wheel_rim()
        self.needles = {k: (mesh, Matrix.Translation(CABIN) @ at) for k, (mesh, at) in self.needles.items()}
        self.moving = {k: (mesh, Matrix.Translation(CABIN) @ at) for k, (mesh, at) in self.moving.items()}
        self.points = {k: Matrix.Translation(CABIN) @ at for k, at in self.points.items()}
        self.doors_inside((("door", .42, -.44),), -.055)
        self.rear_mirror((0, .02, 1.108), (0, .075, 1.128), 1.150)
        for sx in (-1, 1):
            z = self.roof.sample(*self.roof.look("top", .32, -.16))[0][2]
            v, f = rounded_box((.30, .13, .014), .006, 2, Matrix.Translation((sx * .30, -.15, z - .046)) @ Matrix.Rotation(-.22, 4, "X"))
            add_solid(self.cabin, v, f, "headliner", 40)
        self.tub()
        self.cabin.merge_both(self.half_cabin)
        self.glass.merge_both(self.half_inside)

    def dashboard(self):
        """Low on the passenger's side; the middle turns to face the driver and joins the gauges in one sweep."""
        C = self.cabin
        section = spline([(1.035, .985), (.97, .962), (.88, .955), (.76, .962), (.64, .968), (.545, .964), (.498, .946), (.486, .915), (.494, .875), (.500, .84), (.486, .80), (.482, .755), (.500, .70), (.55, .64), (.64, .58), (.76, .50)], 40)
        xs = np.r_[np.linspace(-.76, -.24, 12), np.linspace(-.20, .13, 14), .150, .165, .178, .19, .205, np.linspace(.24, .76, 12)]
        TURN = .15

        def wrap(x):
            return TURN * smooth((x + .22) / .36) * (1 - smooth((x - .125) / .105))

        rows = []
        for x in xs:
            r = section.copy()
            face = np.interp(section[:, 1], [.5, .58, .68, .930, .964], [1, 1, 1, .94, 0]) * (section[:, 0] < .72)
            r[:, 0] -= face * wrap(x)
            r[:, 0] += face * .06 * (abs(x) / .76) ** 4
            r[:, 1] -= .014 * (abs(x) / .76) ** 3 * (section[:, 1] > .8)
            rows.append([(x, a, b) for a, b in r])
        v, f = loft(rows, closed=False)
        self.solid(C, v, f, "dash", 60, toward=(0, -1, .6))

        def face_y(x, z):
            i = int(np.clip(np.searchsorted(xs, x), 1, len(xs) - 1))
            w = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
            col = (1 - w) * np.array(rows[i - 1]) + w * np.array(rows[i])
            col = np.array([p for p in col if p[1] < .60 and p[2] < .945])
            order = np.argsort(col[:, 2])
            return np.interp(z, col[order, 2], col[order, 1])

        def on_face(x, z):
            """Frame on the turned middle face: x along it, -y out of it."""
            slope = math.atan2(face_y(x - .02, z) - face_y(x + .02, z), .04)
            return Matrix.Translation((x, face_y(x, z), z)) @ Matrix.Rotation(-slope, 4, "Z")

        for x in (-.045, .062):
            self.round_vent(C, on_face(x, .872) @ Matrix.Translation((0, -.006, 0)), .034)
        for x in (-.665, .36, .665):
            self.round_vent(C, on_face(x, .884) @ Matrix.Translation((0, -.006, 0)), .037)

        # Radio with its display, three rotary controls and a row of keys, all facing the driver.
        at = on_face(.008, .796)
        v, f = rounded_box((.200, .020, .072), .005, 2, at)
        add_solid(C, v, f, "trim_gloss", 40)
        A = np.array(at)
        out = A[:3, :3] @ (0, -1, 0)
        w, h = .056, .0286
        quad = np.array([(-w - .022, -.0103, -h), (w - .022, -.0103, -h), (w - .022, -.0103, h), (-w - .022, -.0103, h)])
        C.add(quad @ A[:3, :3].T + A[:3, 3], [out] * 4, [(0, 1, 2, 3)], "screen", [(0, 0), (1, 0), (1, 1), (0, 1)])

        def knob(at, r):
            K = np.array(at)
            v, f = lathe([(.012, 1.25 * r), (-.003, 1.25 * r), (-.005, 1.04 * r), (-.021, .94 * r), (-.0225, .8 * r), (-.0215, 0)], 28, "y")
            self.solid(C, np.array(v) @ K[:3, :3].T + K[:3, 3], f, "trim_gloss", 35, toward=K[:3, :3] @ (0, -1, 0))
            v, f = rounded_box((.0022, .002, .55 * r), .0006, 1, at @ Matrix.Translation((0, -.0228, .5 * r)))
            add_solid(C, v, f, "gauge_ink", 40)

        knob(at @ Matrix.Translation((.066, -.006, 0)), .016)
        for x in (-.062, .008, .078):
            knob(on_face(x, .700), .020)
        for i in range(5):
            v, f = rounded_box((.030, .012, .013), .003, 2, on_face(.008 + (i - 2) * .034, .744))
            add_solid(C, v, f, "lamp_red_dash" if i == 2 else "trim", 40)
        # Passenger's side: a long accent line over the glovebox.
        pts = [(x, face_y(x, .848) - .002, .848) for x in np.linspace(.215, .73, 16)]
        v, f = tube(pts, .0032, 6)
        add_solid(C, v, f, "accent", 60)
        for z in (.82, .68):
            v, f = tube([(x, face_y(x, z) - .001, z) for x in np.linspace(.27, .70, 10)], .0016, 4)
            add_solid(C, v, f, "shell", 60)
        v, f = rounded_box((.08, .014, .020), .005, 2, Matrix.Translation((.48, face_y(.48, .79) - .003, .792)))
        add_solid(C, v, f, "trim_gloss", 40)

        # Three round gauges under one hood, the engine's in the middle.
        gauges = Matrix.Translation(GAUGE) @ Matrix.Rotation(-GAUGE_TILT, 4, "X")
        G4 = np.array(gauges)
        put = lambda pts: np.asarray(pts, float) @ G4[:3, :3].T + G4[:3, 3]
        hood = []
        for d, k, lean in ((.12, 1.08, 0), (.0, 1.08, .2), (-.048, 1.07, 1), (-.055, 1.04, 1), (-.050, 1.00, 1), (0, .98, 0)):
            ring = np.array(superellipse((0, 0, .004), (1, 0, 0), (0, 0, 1), .170 * k, .068 * k, 2.4, 48))
            ring[:, 1] = d - lean * .045 * np.clip((ring[:, 2] + .02) / .08, 0, 1)
            hood.append(put(ring))
        v, f = loft(hood, caps=(False, False))
        self.solid(C, v, f, "dash", 45)
        if not self.outward(v, f):
            raise AssertionError("binnacle winding")
        disc = superellipse((0, .0005, .004), (1, 0, 0), (0, 0, 1), .168, .067, 2.4, 48)
        C.add(put(disc), [G4[:3, :3] @ (0, -1, 0)] * 48, [tuple(range(48))], "gauge_face")
        self.needles = base.three_dials(C, gauges)

        base.column(C, Matrix.Translation(WHEEL_HUB) @ Matrix.Rotation(-STEER_TILT, 4, "X"))

    def wheel_rim(self):
        base.sport_wheel(self.steering)
        self.badge(self.steering, np.array([0, -.0205, -.004]), np.array([1.0, 0, 0]), np.array([0, 0, 1.0]), np.array([0, -1.0, 0]), .017)
        base.horn_sign(self.steering, (0, -.0209, -.031), .8)

    def bucket(self, x):
        """Sports seat: deep bolsters, a waisted back that runs into the headrest and an opening for a harness."""
        C = self.cabin
        self.cushion((x, -.17, .380), (0, -1, -.16), (0, -.16, 1), .52, .50, .14, .072, .08, 34, 13)
        lean, up = unit((0, -.36, 1)), unit((0, 1, .36))
        middle = np.array((x, -.505, .672))
        self.cushion(middle, lean, up, .58, .53, .12, .080, .30, 34, 14)
        self.cushion(middle + lean * .375, lean, up, .24, .285, .095, .010, .22, 26, 11)
        for sx in (-.052, .052):
            v, f = rounded_box((.060, .012, .020), .005, 2, base.frame(middle + lean * .262 + up * .044 + (sx, 0, 0), (1, 0, 0), lean) @ Matrix.Rotation(math.pi / 2, 4, "X"))
            add_solid(C, v, f, "trim_gloss", 40)
        shell = []
        for t in np.linspace(0, 1, 8):
            w = .235 * (1 - .32 * t**1.6)
            shell.append(superellipse(middle + lean * (-.26 + .68 * t) - up * (.052 - .012 * t), (1, 0, 0), up, w, .030, 3, 20))
        self.closed(C, shell, "trim", 60)
        v, f = rounded_box((.42, .44, .10), .02, 2, Matrix.Translation((x, -.20, .305)))
        add_solid(C, v, f, "trim", 40)
        s = -1 if x > 0 else 1
        v, f = rounded_box((.022, .03, .085), .006, 2, Matrix.Translation((x + s * .272, -.36, .49)))
        add_solid(C, v, f, "trim", 40)

    def back_seats(self):
        lean, up = unit((0, -.55, 1)), unit((0, 1, .55))
        for x in (-.31, .31):
            self.cushion((x, -.80, .40), (0, -1, -.16), (0, -.16, 1), .36, .46, .13, .03, .05, 24, 9)
            self.cushion((x, -1.045, .590), lean, up, .38, .46, .11, .03, .12, 24, 9)

    def tub(self):
        """Floor, bulkhead, luggage deck under the rear window and the dark walls behind the doors."""
        C, H, L = self.cabin, self.half_cabin, self.lower
        rows = []
        for y, z, x in ((.86, .78, .72), (.82, .55, .78), (.74, .30, .80), (.62, .175, .80), (.50, .150, .80), (-.72, .150, .80), (-.80, .22, .80), (-.92, .28, .78), (-1.18, .34, .50), (-1.42, .76, .50), (-1.44, .800, .62), (-1.79, .840, .56), (-1.80, .893, .56)):
            top = min(z + .10, .895)
            rows.append([(-x, y, top), (-x, y, z), (0, y, z), (x, y, z), (x, y, top)])
        v, f = loft(rows, closed=False)
        self.solid(C, v, f, "carpet", 30, toward=(0, 0, 1))
        # Covers over the rear wheels, as seen from the cabin.
        rows = []
        for t in np.radians(np.linspace(-5, 185, 14)):
            y, z = -AXLE + .400 * math.cos(t), min(WHEEL_R + .400 * math.sin(t), .70)
            rows.append([(.86, y, z), (.50, y, z), (.485, -AXLE + .385 * math.cos(t), z - .012)])
        v, f = loft(rows, closed=False)
        v = np.array(v)
        hub = np.array([0, -AXLE, WHEEL_R])
        f = [q if np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]]) @ ((v[q[0]] - hub) * (0, 1, 1)) > 0 else tuple(reversed(q)) for q in f]
        add_solid(H, v, f, "carpet", 50)
        cheek = [r[-1] for r in rows]
        H.add(cheek, [(-1, 0, 0)] * len(cheek), [tuple(range(len(cheek)))], "carpet")
        a, b, c = (np.array(H.v[-1][i]) for i in (0, 1, 2))
        if np.cross(b - a, c - a)[0] > 0:
            H.f[-1] = tuple(reversed(H.f[-1]))
        for x in (-.37, .37):
            v, f = rounded_box((.38, .52, .012), .005, 1, Matrix.Translation((x, .22, .157)))
            add_solid(C, v, f, "rubber", 40)
        wall = round_corners(L.points([("uv", 9.6, 1.4), ("uv", 22.6, 1.4), ("uv", 22.6, 9.9), ("uv", 9.6, 9.9)]), 0)
        skin(H, L, region(L, [wall], [], ticks(L.nu, {-1: 1}), ticks(L.nv, {-1: 1})), "trim", offset=-.034, flange=False, flip=True)
        # Underside of the shelf between the flanks and the cabin.
        G, D = self.house, self.hood
        step = base.K
        rim = np.array([self.deck(max(p[0] - .012, .01), p[1]) for p in G.P[5 * step:16 * step + 1:step, 0]])
        shelf = round_corners(np.vstack([rim, (rim[-1][0], D.T[-1] + .5), (rim[0][0], D.T[-1] + .5)]), 0)
        skin(H, D, region(D, [shelf], [], ticks(D.nu, {-1: 1}), ticks(D.nv, {-1: 2})), "dash", offset=-.024, flange=False, flip=True)
        for sx in (-1, 1):
            p, _ = G.sample(*G.look("side", -.575, 1.05))
            a = p * (sx, 1, 1) + (-sx * .045, 0, 0)
            strap = [[q + (0, .022, 0), q + (0, -.022, 0)] for q in (a, a + (sx * .03, -.010, -.22), a + (sx * .05, -.015, -.45), a + (sx * .05, -.02, -.75))]
            v, f = loft(strap, closed=False)
            self.solid(C, v, f, "fabric", 40, toward=(-sx, 0, 0))
            v, f = rounded_box((.02, .05, .03), .006, 2, Matrix.Translation(a))
            add_solid(C, v, f, "trim", 40)


def wheel():
    """Five broad spokes, each split by a tapering slot and dished towards the hub. Right-hand, about its hub."""
    W, small = Mesh(), Mesh()
    base.tyre(small)
    # The Vallesa's tyre and barrel, stretched to this size.
    W.merge(small, Matrix.Diagonal((WHEEL_W / .205, WHEEL_R / .315, WHEEL_R / .315, 1)))
    out = WHEEL_W / 2 - .1025
    rim = .2095 * WHEEL_R / .315
    for k in range(5):
        a = 2 * math.pi * k / 5
        d, across = np.array([0, math.cos(a), math.sin(a)]), np.array([0, -math.sin(a), math.cos(a)])

        def bar(sign):
            rings = []
            for t in np.linspace(0, 1, 10):
                r = .036 + (rim - .036) * t
                x = .052 + (out + .022) * smooth(t * 1.02) ** .9
                # Outer edge flares into the rim, inner edge borders the slot.
                edge = .036 - .009 * math.sin(math.pi * min(1, t * .95)) + .014 * t**3
                slot = .0012 + .0055 * smooth((t - .25) / .6)
                deep = .036 - .012 * t
                ring = [(x - .003, slot), (x, slot + .003), (x, edge - .004), (x - .004, edge), (x - deep, edge * .92), (x - deep, slot + .002)]
                rings.append([d * r + np.array([p, 0, 0]) + across * q * sign for p, q in ring])
            return rings

        for sign in (-1, 1):
            v, f = loft(bar(sign))
            add_solid(W, v, f if base.Car.outward(v, f) else [tuple(reversed(q)) for q in f], "rim", 40)
    base.hub(W)
    return W


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    M = base.make_materials()
    paint = M["paint"].node_tree.nodes["Principled BSDF"].inputs["Base Color"]
    paint.default_value = (.479, .0513, .0044, 1)
    M["caliper"].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (.36, .30, .19, 1)
    # assemble() places the steering wheel; the dashboard above is still laid out in the Vallesa's frame.
    base.WHEEL_HUB = tuple(np.array(WHEEL_HUB) + CABIN)
    base.assemble(Garbi(), M, wheel(), base.caliper(), ("screen_in", "rear_in", "pane_f", "pane_q"), "garbi.glb")


if __name__ == "__main__":
    main()
