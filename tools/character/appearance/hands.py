"""Hands: own unwrap and hand-painted skin, because the driver sees them from half a metre."""
import bmesh
import bpy
import numpy as np

from appearance import meshes as M
import mh
from appearance import tex as T

SIZE = 2048
FINGERS = ("thumb", "index", "middle", "ring", "pinky")


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


class Frame:
    """Joints and directions of the right hand in the rest pose."""

    def __init__(self, ends):
        self.chain = {}
        for f in FINGERS:
            heads = [np.array(ends[f"{f}_0{j}_r"][0]) for j in (1, 2, 3)]
            self.chain[f] = np.array(heads + [np.array(ends[f"{f}_03_r"][1])])
        self.wrist = np.array(ends["hand_r"][0])
        knuckles = np.mean([self.chain[f][0] for f in FINGERS[1:]], 0)
        self.ahead = unit(knuckles - self.wrist)
        across = self.chain["index"][0] - self.chain["pinky"][0]
        self.width = np.linalg.norm(across)
        self.across = unit(across - self.ahead * (across @ self.ahead))
        # Out of the back of the hand.
        self.back = np.cross(self.ahead, self.across)
        self.length = np.linalg.norm(knuckles - self.wrist)
        self.dorsal = {f: self.back for f in FINGERS}


def slim(verts, frame):
    """MakeHuman's fingers are even tubes: narrow them between the joints and towards the tips."""
    v = verts.copy()
    for f in FINGERS:
        chain = frame.chain[f]
        for j in range(3):
            a, b = chain[j], chain[j + 1]
            length = np.linalg.norm(b - a)
            d = (b - a) / length
            t = (verts - a) @ d / length
            off = verts - a - np.outer(t * length, d)
            r = np.linalg.norm(off, axis=1)
            inside = (t > 0) & (t <= 1 if j < 2 else t < 1.6) & (r < 0.0125)
            waist = np.sin(np.pi * np.clip(t, 0, 1)) ** 1.5 * (0.09 if f != "thumb" else 0.05)
            if j == 0:
                # Blend into the webs, which are part of the palm.
                waist = waist * T.smoothstep(0.25, 0.7, t)
            if j == 2:
                waist = waist * 0.6
            v[inside] = (verts - off * waist[:, None])[inside]
    return v


def _known_nails(bm, frame, source, known):
    """The nail plates of another body: the same faces, by the vertices of the whole body they join."""
    plates = {}
    for f in FINGERS:
        plate = [face for face in bm.faces if frozenset(int(source[v.index]) for v in face.verts) in known[f]]
        d = unit(frame.chain[f][3] - frame.chain[f][2])
        out = unit(sum(np.array(p.normal) * p.calc_area() for p in plate))
        frame.dorsal[f] = unit(out - d * (out @ d))
        plates[f] = [p.index for p in plate]
    return plates


def _nails(bm, frame):
    """Faces of every nail plate, found from its middle outwards up to the narrow ring around it."""
    bm.faces.ensure_lookup_table()
    centre = np.array([f.calc_center_median() for f in bm.faces])
    normal = np.array([f.normal for f in bm.faces])
    plates = {}
    for f in FINGERS:
        chain = frame.chain[f]
        d = unit(chain[3] - chain[2])
        length = np.linalg.norm(chain[3] - chain[2])
        rel = centre - chain[2]
        t = rel @ d / length
        side = np.linalg.norm(rel - np.outer(rel @ d, d), axis=1)
        back = frame.back if f != "thumb" else unit(frame.back + frame.across * 0.9)
        near = (t > 0.55) & (t < 0.95) & (side < 0.012)
        wide = np.array([min(e.calc_length() for e in face.edges) for face in bm.faces]) > 0.075 * length
        score = np.where(near & wide, normal @ back, -9)
        todo, plate = [bm.faces[int(score.argmax())]], set()
        while todo:
            face = todo.pop()
            if face in plate or not wide[face.index]:
                continue
            plate.add(face)
            todo.extend(n for e in face.edges for n in e.link_faces if n is not face and n.normal @ face.normal > 0.75)
        # The free edge is made of narrow faces, like the ring, but lies straight ahead of the plate.
        lateral = np.cross(d, back)
        core = [face.index for face in plate]
        span = np.abs(rel[core] @ lateral - np.median(rel[core] @ lateral)).max() + 0.0004
        for _ in range(2):
            for face in list(plate):
                for n in (n for e in face.edges for n in e.link_faces):
                    i = n.index
                    if t[i] > t[face.index] + 0.02 and abs(rel[i] @ lateral - np.median(rel[core] @ lateral)) < span and normal[i] @ back > 0.45:
                        plate.add(n)
        if not 5 <= len(plate) <= 14:
            raise RuntimeError(f"{f}: nail plate of {len(plate)} faces")
        plates[f] = [p.index for p in plate]
        out = unit(sum(np.array(p.normal) * p.calc_area() for p in plate))
        frame.dorsal[f] = unit(out - d * (out @ d))
    return plates


def _seams(bm, frame):
    """Splits the skin along the sides of palm and fingers, so that both faces unroll flat."""
    centre = np.array([f.calc_center_median() for f in bm.faces])
    normal = np.array([f.normal for f in bm.faces])
    side = np.empty(len(centre))
    best = np.full(len(centre), 0.013)
    side[:] = normal @ frame.back
    for f in FINGERS:
        chain = frame.chain[f]
        for j in range(3):
            a, b = chain[j], chain[j + 1]
            t = np.clip((centre - a) @ (b - a) / ((b - a) @ (b - a)), 0 if j else 0.45, 1.5 if j == 2 else 1)
            dist = np.linalg.norm(centre - a - np.outer(t, b - a), axis=1)
            mine = dist < best
            best = np.where(mine, dist, best)
            side = np.where(mine, normal @ frame.dorsal[f], side)
    top = side > -0.12
    for _ in range(6):
        for f in bm.faces:
            votes = [bool(top[n.index]) for e in f.edges for n in e.link_faces if n is not f]
            if votes and sum(votes) * 2 != len(votes) and len(votes) > 2:
                same = sum(bool(v == top[f.index]) for v in votes)
                if same <= 1:
                    top[f.index] = not top[f.index]
    # Islands of either kind that are not the main one join the other side.
    for kind in (True, False):
        seen, groups = set(), []
        for f in bm.faces:
            if top[f.index] != kind or f.index in seen:
                continue
            stack, group = [f], []
            seen.add(f.index)
            while stack:
                g = stack.pop()
                group.append(g.index)
                for e in g.edges:
                    for n in e.link_faces:
                        if n.index not in seen and top[n.index] == kind:
                            seen.add(n.index)
                            stack.append(n)
            groups.append(group)
        for group in sorted(groups, key=len)[:-1]:
            top[group] = not kind
    for e in bm.edges:
        e.seam = len(e.link_faces) == 2 and bool(top[e.link_faces[0].index] != top[e.link_faces[1].index])
    return top


def build(human, bones, ends, narrow=1.0, known=None):
    """The right hand, whose unwrap the left one shares, and its frame. `known` are the nails of another body."""
    body = human.group("body")
    c = body.centres()
    # MakeHuman's two hands mirror each other exactly.
    w, e = human.joint("joint-r-hand"), human.joint("joint-r-elbow")
    axis = unit(w - e)
    part = body.keep_faces(((c - w) @ axis > -0.03) & (c[:, 0] > 0.25))
    frame = Frame(ends)
    source, ids = part.verts.copy(), part.source
    part = mh.Part(source + (slim(source, frame) - source) * narrow, part.faces, part.face_uvs, part.uvs, part.weights)
    right = M.to_object("hands", part, bones)

    bm = M.edit(right)
    bm.normal_update()
    plates = _known_nails(bm, frame, ids, known) if known else _nails(bm, frame)
    frame.nails = {f: {frozenset(int(ids[v.index]) for v in bm.faces[k].verts) for k in plates[f]} for f in FINGERS}
    top = _seams(bm, frame)
    layer = bm.faces.layers.int.new("nail")
    for i, f in enumerate(FINGERS):
        for k in plates[f]:
            bm.faces[k][layer] = i + 1
    M.commit(bm, right)
    M.activate(right)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.012)
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(margin=0.012, rotate=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    print(f"  hand: {len(top)} faces, {int(top.sum())} on the back", flush=True)
    return right, frame


def both(right):
    """Adds the left hand and joins the two."""
    left = M.copy(right, "hand_left")
    v = M.coords(left)
    M.set_coords(left, v * [-1, 1, 1])
    bm = M.edit(left)
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
    M.commit(bm, left)
    names = [g.name for g in left.vertex_groups]
    for name in names:
        if name.endswith("_r"):
            left.vertex_groups[name].name = "swap_" + name[:-2]
    for name in names:
        if name.endswith("_l"):
            left.vertex_groups[name].name = name[:-2] + "_r"
    for name in names:
        if name.endswith("_r"):
            left.vertex_groups["swap_" + name[:-2]].name = name[:-2] + "_l"
    M.activate(right)
    left.select_set(True)
    bpy.ops.object.join()
    right.data.attributes.remove(right.data.attributes["nail"])
    return right


# ---------------------------------------------------------------- painting

def _curve(points, samples=60):
    """Catmull-Rom through the points."""
    p = np.array(points, float)
    p = np.vstack([2 * p[0] - p[1], p, 2 * p[-1] - p[-2]])
    out = []
    for i in range(1, len(p) - 2):
        t = np.linspace(0, 1, samples // (len(p) - 3), endpoint=False)[:, None]
        a, b, c, d = p[i - 1 : i + 3]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t**3))
    return np.vstack(out + [p[-2][None]])


def _near(u, v, points):
    """Distance to a curve and the position along it, 0 to 1."""
    c = _curve(points)
    best, where = np.full(u.shape, 9.0, np.float32), np.zeros(u.shape, np.float32)
    for i in range(len(c) - 1):
        a, d = c[i], c[i + 1] - c[i]
        t = np.clip(((u - a[0]) * d[0] + (v - a[1]) * d[1]) / (d @ d), 0, 1)
        r = np.hypot(u - a[0] - t * d[0], v - a[1] - t * d[1])
        mine = r < best
        best, where = np.where(mine, r, best), np.where(mine, (i + t) / (len(c) - 1), where)
    return best, where


def _cells(n, spacing, seed):
    """Distance between the two nearest of many scattered points: the fine net of lines that skin has."""
    rng = np.random.default_rng(seed)
    k = int(n / spacing)
    gx, gy = np.meshgrid(np.arange(k), np.arange(k))
    px, py = (gx + rng.uniform(0.1, 0.9, gx.shape)) * n / k, (gy + rng.uniform(0.1, 0.9, gy.shape)) * n / k
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    cx, cy = (x * k / n).astype(int), (y * k / n).astype(int)
    d1 = np.full((n, n), 1e9, np.float32)
    d2 = d1.copy()
    for oy in (-1, 0, 1):
        for ox in (-1, 0, 1):
            ix, iy = (cx + ox) % k, (cy + oy) % k
            wx, wy = ((cx + ox) // k) * n, ((cy + oy) // k) * n
            d = np.hypot(px[iy, ix] + wx - x, py[iy, ix] + wy - y).astype(np.float32)
            d2 = np.where(d < d1, d1, np.minimum(d2, d))
            d1 = np.minimum(d1, d)
    return (d2 - d1) * k / n


def palm(tone, palm_tone, inside):
    """The inside sees less sun and more blood than the back; past the wrist it takes its own colour, if it has one."""
    pale = np.asarray(tone, np.float32) * np.array([1.05, 1.035, 1.06], np.float32)
    if palm_tone is None:
        return pale
    return pale + (np.asarray(palm_tone, np.float32) - pale) * inside


def textures(ob, frame, tone, save, palm_tone=None):
    """Paints colour, roughness and relief from where every texel lies on the hand. Lengths in millimetres."""
    n = SIZE
    me = ob.data
    me.calc_loop_triangles()
    tris = me.loop_triangles
    vi = np.array([t.vertices[:] for t in tris])
    li = np.array([t.loops[:] for t in tris])
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers.active.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)[li]
    nail_of = np.array([a.value for a in me.attributes["nail"].data])[[t.polygon_index for t in tris]]
    points, normals = M.coords(ob), M.normals(ob)
    at = np.concatenate([points[vi], normals[vi], np.repeat(nail_of[:, None, None], 3, 1)], 2).astype(np.float32)
    a = 0.5 * np.abs(np.cross(uv[:, 1] - uv[:, 0], uv[:, 2] - uv[:, 0])).sum()
    s = 0.5 * np.linalg.norm(np.cross(points[vi[:, 1]] - points[vi[:, 0]], points[vi[:, 2]] - points[vi[:, 0]]), axis=1).sum()
    texel = np.sqrt(s / a) / n * 1000
    print(f"  hand texel {texel:.3f} mm", flush=True)
    data, mask = T.raster(uv, at, n, margin=10)
    pos, nor = data[..., :3], unit(data[..., 3:6])
    ids = np.round(data[..., 6]).astype(int)
    px = lambda mm: mm / texel

    back = nor @ frame.back.astype(np.float32)
    height = np.zeros((n, n), np.float32)
    red = np.zeros((n, n), np.float32)
    dark = np.zeros((n, n), np.float32)
    rough = np.full((n, n), 0.5, np.float32)
    wobble = T.noise(n, px(1.6), 201)
    slow = T.noise(n, px(6), 202)
    on_finger = np.zeros((n, n), np.float32)
    dorsal = back.copy()
    nearest = np.full((n, n), 1e9, np.float32)

    for f in FINGERS:
        chain = frame.chain[f]
        lengths = np.linalg.norm(np.diff(chain, axis=0), axis=1)
        start = np.r_[0, np.cumsum(lengths)] * 1000
        best, along, across, up = (np.full((n, n), v, np.float32) for v in (1e9, 0, 0, 0))
        for j in range(3):
            d = (chain[j + 1] - chain[j]) / lengths[j]
            out = unit(frame.dorsal[f] - d * (frame.dorsal[f] @ d))
            side = np.cross(d, out)
            rel = pos - chain[j].astype(np.float32)
            t = rel @ d.astype(np.float32)
            clipped = np.clip(t, -0.02 if j == 0 else 0, 0.02 + lengths[j] if j == 2 else lengths[j])
            dist = np.linalg.norm(rel - clipped[..., None] * d.astype(np.float32), axis=-1)
            mine = dist < best
            best = np.where(mine, dist, best)
            along = np.where(mine, start[j] + t * 1000, along)
            across = np.where(mine, rel @ side.astype(np.float32) * 1000, across)
            up = np.where(mine, nor @ out.astype(np.float32), up)
        mine = (best < nearest) & (best < 0.0145)
        nearest = np.where(mine, best, nearest)
        finger = mine * T.smoothstep(-2, 6, along)
        on_finger = np.where(mine, finger, on_finger)
        dorsal = np.where(mine, up * finger + dorsal * (1 - finger), dorsal)
        top, under = T.smoothstep(0.1, 0.6, up) * mine, T.smoothstep(0.05, 0.5, -up) * mine
        # Folds of slack skin over the two upper joints.
        for joint, reach, depth, pitch in ((start[1], 5.2, 0.30, 1.75), (start[2], 3.1, 0.17, 1.35)):
            s = along - joint + wobble * 0.28
            bow = s * (1 + 0.010 * across**2) + np.sign(s) * 0.004 * across**2
            fold = np.maximum(np.cos(2 * np.pi * bow / pitch + slow * 0.7), 0) ** 3
            zone = np.exp(-((s / reach) ** 2)) * np.exp(-((across / 6.0) ** 4)) * top
            height -= fold * zone * depth
            height += np.exp(-((s / (reach * 1.1)) ** 2)) * top * 0.25
            dark += fold * zone * 0.10
            red += np.exp(-((s / (reach * 1.3)) ** 2)) * top * (0.55 if joint == start[1] else 0.4)
        # Flexion creases on the inside.
        for joint, twin in ((3.0, 1.7), (start[1], 2.0), (start[2], 0)):
            for shift in (0, twin) if twin else (0,):
                s = along - joint - shift + wobble * 0.35 + 0.012 * across**2
                line = np.exp(-((s / 0.42) ** 2)) * under
                height -= line * 0.34
                dark += line * 0.17
                red += line * 0.35
        red += T.smoothstep(start[2] + 4, start[3] + 2, along) * mine * (0.35 + 0.45 * under)

    # Palm and back of the hand, in units of its own width and length.
    rel = (pos - frame.wrist.astype(np.float32)).astype(np.float32)
    knuckle_line = frame.chain["pinky"][0]
    u = (rel @ frame.across.astype(np.float32) - (knuckle_line - frame.wrist) @ frame.across) / frame.width
    v = rel @ frame.ahead.astype(np.float32) / frame.length
    off = 1 - on_finger
    behind, inside = T.smoothstep(0.1, 0.55, back) * off, T.smoothstep(0.1, 0.5, -back) * off
    mm = frame.width * 1000
    lay = lambda f: ((frame.chain[f][0] - frame.wrist) @ frame.across - (knuckle_line - frame.wrist) @ frame.across) / frame.width
    tip = lambda f: (frame.chain[f][0] - frame.wrist) @ frame.ahead / frame.length
    root = (lay("ring") + lay("middle")) / 2
    for f, strength in (("index", 0.8), ("middle", 1.0), ("ring", 0.9), ("pinky", 0.6)):
        r, t = _near(u, v * frame.length / frame.width, [(root + (lay(f) - root) * 0.18, 0.05), (root + (lay(f) - root) * 0.55, 0.5 * tip(f) * frame.length / frame.width), (lay(f), tip(f) * frame.length / frame.width)])
        fade = T.smoothstep(0.1, 0.45, t) * (1 - T.smoothstep(0.93, 1.0, t) * 0.6)
        height += np.exp(-((r * mm / 2.1) ** 2)) * fade * behind * 0.55 * strength
        q = np.hypot((u - lay(f)) * mm, (v - tip(f)) * frame.length * 1000)
        red += np.exp(-((q / 8) ** 2)) * T.smoothstep(0, 0.5, back) * 0.65
        height += np.exp(-((q / 6.5) ** 2)) * T.smoothstep(0, 0.5, back) * 0.7
    ratio = frame.length / frame.width
    veins = np.zeros((n, n), np.float32)
    for points_, width in (
        ([(0.92, 0.10), (0.80, 0.42), (0.86, 0.72), (0.80, 1.02), (0.83, 1.22)], 1.25),
        ([(0.80, 0.42), (0.62, 0.66), (0.52, 0.92), (0.50, 1.20)], 1.05),
        ([(0.18, 0.05), (0.26, 0.38), (0.18, 0.70), (0.20, 1.05)], 1.15),
        ([(0.26, 0.38), (0.42, 0.62), (0.52, 0.92)], 0.9),
    ):
        r, t = _near(u + wobble * 0.004 + slow * 0.012, v * ratio, points_)
        line = np.exp(-((r * mm / width) ** 2)) * np.sin(np.pi * np.clip(t * 0.9 + 0.08, 0, 1)) ** 0.5
        veins = np.maximum(veins, line * behind)
    height += veins * 0.30
    for points_, depth in (
        ([(0.02, 0.74), (0.30, 0.80), (0.62, 0.95), (0.82, 1.12)], 0.42),
        ([(1.02, 0.78), (0.70, 0.72), (0.36, 0.52), (0.14, 0.44)], 0.38),
        ([(1.02, 0.80), (0.76, 0.58), (0.62, 0.30), (0.60, 0.04)], 0.46),
        ([(0.48, 0.12), (0.52, 0.42), (0.50, 0.66)], 0.16),
    ):
        r, t = _near(u + wobble * 0.006, v * ratio, points_)
        line = np.exp(-((r * mm / 0.6) ** 2)) * np.sin(np.pi * np.clip(t * 0.94 + 0.03, 0, 1)) ** 0.4 * inside
        height -= line * depth
        dark += line * 0.17
        red += line * 0.4
    pads = np.exp(-((u - 1.0) / 0.35) ** 2 - ((v * ratio - 0.35) / 0.4) ** 2) + np.exp(-((u - 0.05) / 0.25) ** 2 - ((v * ratio - 0.4) / 0.45) ** 2)
    red += pads * inside * 0.45
    for k in (-1.0, 1.2):
        line = np.exp(-(((v * frame.length * 1000 - k * 1.6 + wobble * 0.4) / 0.45) ** 2)) * inside
        height -= line * 0.25
        dark += line * 0.08

    # Fine net of the skin, coarser on the back.
    net = np.minimum(_cells(n, px(1.05), 203), 0.35) / 0.35
    fine = np.minimum(_cells(n, px(0.62), 204), 0.35) / 0.35
    top = T.smoothstep(-0.1, 0.4, dorsal)
    height += (net * 0.050 + fine * 0.022) * top + fine * 0.024 * (1 - top)
    height -= np.clip(T.noise(n, px(0.16), 205) - 1.1, 0, 2) * 0.03

    base = np.asarray(tone, np.float32)
    c = np.empty((n, n, 3), np.float32)
    pale = palm(base, palm_tone, T.smoothstep(-0.05, 0.3, v)[..., None])
    deep = T.smoothstep(0.6, 0.3, float(base.mean()))
    c[:] = base * top[..., None] + pale * (1 - top[..., None])
    red = T.blur(np.clip(red, 0, 1.3).astype(np.float32), px(0.8)) + np.clip(slow * 0.10 + wobble * 0.05, -0.2, 0.25)
    c *= 1 - red[..., None] * np.array([0.015, 0.125, 0.115], np.float32) * (1 - 0.5 * deep)
    # Knuckles of dark hands are darker still.
    c *= 1 - (np.clip(red, 0, 1) * top * 0.16 * deep)[..., None]
    c *= 1 - veins[..., None] * np.array([0.085, 0.022, 0.005], np.float32)
    c *= 1 - np.clip(dark, 0, 0.45)[..., None] * np.array([0.65, 1.0, 1.05], np.float32)
    c *= 1 + (T.noise(n, px(0.45), 206) * 0.012 + T.noise(n, px(11), 207) * 0.016)[..., None]
    c *= 1 - ((1 - net) * 0.028 * top)[..., None]
    rng = np.random.default_rng(77)
    for _ in range(16):
        fu, fv = rng.uniform(0.05, 0.95), rng.uniform(0.15, 1.1)
        spot = np.exp(-((np.hypot(u - fu, v * ratio - fv) * mm / rng.uniform(0.35, 0.7)) ** 2)) * behind
        c *= 1 - (spot * rng.uniform(0.06, 0.16))[..., None] * np.array([0.6, 1, 1.15], np.float32)

    rough = 0.53 - 0.05 * (1 - top) + T.noise(n, px(4), 208) * 0.018 + np.clip(dark, 0, 0.4) * 0.25 - 0.03 * np.clip(red, 0, 1)

    nail_bed = np.array([0.835, 0.600, 0.545], np.float32)
    if palm_tone is not None:
        nail_bed = 0.45 * nail_bed + 0.55 * np.asarray(palm_tone, np.float32)
    # Nails: short, bare, with the half-moon and a paler free edge.
    for i, f in enumerate(FINGERS):
        plate = T.blur((ids == i + 1).astype(np.float32), 1.2)
        if plate.max() < 0.5:
            raise RuntimeError(f"{f}: nail lost in the unwrap")
        chain = frame.chain[f]
        d = unit(chain[3] - chain[2])
        side = np.cross(d, frame.dorsal[f])
        t, w = pos @ d.astype(np.float32) * 1000, pos @ side.astype(np.float32) * 1000
        inner = ids == i + 1
        lo, hi = np.percentile(t[inner], (1, 99))
        mid = np.median(w[inner])
        half = np.percentile(np.abs(w[inner] - mid), 98)
        q, x = (t - lo) / (hi - lo), (w - mid) / half
        nail = np.broadcast_to(nail_bed, (n, n, 3)).copy()
        moon = T.smoothstep(0.06, -0.04, q - 0.20 + 0.16 * x**2)[..., None]
        nail += (np.minimum(nail_bed * [1.08, 1.22, 1.25], 0.9).astype(np.float32) - nail) * moon * 0.55
        edge = T.smoothstep(-0.05, 0.03, q - 0.90 + 0.08 * x**2)[..., None]
        nail += (np.array([0.885, 0.775, 0.69], np.float32) - nail) * edge * 0.7
        ridges = T.blur(np.sin(w * 9 + slow * 0.6), 0.8)
        nail *= 1 + (ridges * 0.008 - 0.07 * np.abs(x) ** 3)[..., None]
        c = c * (1 - plate[..., None]) + nail * plate[..., None]
        wide = T.blur((ids == i + 1).astype(np.float32), px(0.45))
        rim = np.clip(4 * wide * (1 - wide), 0, 1) * (1 - plate * 0.8)
        c *= 1 - (rim * T.smoothstep(0.95, 0.7, q))[..., None] * np.array([0.12, 0.26, 0.26], np.float32)
        height = height * (1 - plate) + (0.10 + ridges * 0.006) * plate - rim * 0.12
        rough = rough * (1 - plate) + 0.30 * plate
    ao = T.bake(ob, "AO", 1024, samples=96)[..., 0]
    ao = T.resize(np.clip(ao, 0, 1)[..., None], n)[..., 0]
    normal = T.height_to_normal(T.blur(height / texel, 0.7), 1.0)
    rough = np.clip(rough, 0.25, 0.85)
    return save(np.clip(c, 0, 1), ao, rough, normal)

