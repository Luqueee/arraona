"""Clothes of the people: cuts from MakeHuman's CC0 packs in colours and patterns of our own, and a draped headscarf.

Prints, labels and brands of the originals never reach the textures: only relief, occlusion and fine shading do.
"""
import glob
import os

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from appearance import hands as H
from appearance import jacket as J
from appearance import meshes as M
import mh
from appearance import surfaces as S
from appearance import tex as T

A = "makehuman_system_assets/clothes/"
step = T.smoothstep


def rgb(*c):
    return np.array(c, np.float32)


class Cloth:
    """What a pattern needs to know about every texel of a garment."""

    def __init__(self, ob, folder, n):
        self.n, self.belt = n, ob["belt"]
        files = {k: None for k in ("diffuse", "normal", "ao")}
        for f in sorted(glob.glob(folder + "/*.png") + glob.glob(folder + "/*.jpg"), key=len):
            low = os.path.basename(f).lower()
            kind = "normal" if any(k in low for k in ("norm", "nrm")) else "ao" if "_ao" in low else None if any(k in low for k in ("spec", "bump", "rough", "height")) else "diffuse"
            if kind and not files[kind]:
                files[kind] = f
        read = lambda k: T.resize(T.load(files[k])[..., :3], n) if files[k] else None
        self.src, self.nrm, self.asset_ao = read("diffuse"), read("normal"), read("ao")
        self.l = S.luma(self.src)
        self.fine = np.clip(self.l - T.blur(self.l, 6), -0.12, 0.12)
        self.wash = T.blur(self.l, 18)
        zone = np.array([a.value for a in ob.data.attributes["zone"].data], np.float32)
        vi, uv = S.tri_corners(ob)
        poly = np.empty(len(ob.data.loop_triangles), np.int32)
        ob.data.loop_triangles.foreach_get("polygon_index", poly)
        at = np.concatenate([M.coords(ob)[vi].astype(np.float32), np.repeat(zone[poly][:, None, None], 3, 1), M.normals(ob)[vi].astype(np.float32)], 2)
        data, self.mask = T.raster(uv, at, n, margin=8)
        self.x, self.y, self.z = (data[..., i] for i in range(3))
        self.zone = np.round(data[..., 3]).astype(int)
        self.nor = data[..., 4:7]
        self.height = np.zeros((n, n), np.float32)
        self.rough = np.full((n, n), 0.86, np.float32)
        self.c = np.ones((n, n, 3), np.float32) * 0.5

    def plain(self, where, colour, rough=0.86, depth=0.6, mottled=0.02):
        """Dyed cloth: the relief of the original, none of its print."""
        n = self.n
        shade = 1 + np.clip(self.fine, -0.05, 0.05) * depth + T.noise(n, 1.0, 5) * mottled + T.noise(n, 34, 6) * 0.02
        self.put(where, np.asarray(colour, np.float32) * shade[..., None], rough)

    def put(self, where, c, rough=0.86):
        w = where[..., None] if where.ndim == 2 else where
        self.c = np.where(w, c, self.c)
        self.rough = np.where(where, rough, self.rough)

    def denim(self, where, colour, wear=1.0):
        src, l = self.src, self.l
        lo = np.median(self.wash[where & self.mask])
        tone = 0.80 + (self.wash - lo) * 0.75 * wear + np.clip(l - self.wash, -0.2, 0.2) * 1.5
        c = np.asarray(colour, np.float32) * np.clip(tone, 0.35, 1.8)[..., None]
        c += np.clip(self.wash - lo - 0.08, 0, 0.3)[..., None] * rgb(0.30, 0.32, 0.33) * wear
        c *= 1 + T.noise(self.n, 0.7, 22)[..., None] * 0.05
        # Stitching and the label are the only warm colours of the original: they become plain thread.
        warm = T.blur(((src[..., 0] > src[..., 2] + 0.05)).astype(np.float32), 1.2)[..., None]
        c = c * (1 - 0.35 * np.clip(warm, 0, 1)) + rgb(0.42, 0.29, 0.15) * 0.18 * np.clip(warm, 0, 1)
        self.put(where, c, 0.88)
        self.height += np.where(where, (l - self.wash) * 5, 0)

    def folds(self, where, amount=1.0, seed=11):
        """Soft vertical creases for trousers whose original has no relief."""
        n = self.n
        wave = T.noise(n, 26, seed) + 0.6 * T.noise(n, 11, seed + 1)
        self.height += np.where(where, wave * 2.6 * amount, 0)

    def material(self, ob, name, small=True):
        n = self.n
        ao = np.clip(T.bake(ob, "AO", n, samples=64)[..., 0], 0, 1)
        if self.asset_ao is not None:
            ao = ao * (0.5 + 0.5 * self.asset_ao[..., 0])
        nrm = T.height_to_normal(T.blur(self.height.astype(np.float32), 0.6), 1.0)
        if self.nrm is not None:
            nrm = T.combine_normals(T.decode(self.nrm), nrm)
        packed = S.orm(ao, np.clip(self.rough + T.noise(n, 12, 43) * 0.02, 0.2, 0.97))
        return S.material(
            name,
            T.save(np.clip(self.c, 0, 0.93), S.out(name), 86),
            T.save(T.resize(packed, n // 2), S.out(name + "_orm"), 80),
            T.save(T.encode(nrm), S.out(name + "_normal"), 84),
            specular=0.4,
            double=True,
        )


def garment(human, bones, folder, name, paint, only=None, size=1024, limit=None, swell=0.0, file=None):
    """`only` picks pieces by (highest, lowest) z over height; zones count the pieces from the top down."""
    path = os.path.join(mh.PACKS, folder)
    p = human.fit(path, file)
    tall = human.group("body").verts[:, 2].max()
    piece, c = p.pieces(), p.centres()
    order = sorted(set(piece), key=lambda k: -c[piece == k, 2].mean())
    if only:
        chosen = [k for k in order if only(c[piece == k, 2].max() / tall, c[piece == k, 2].min() / tall)]
        p = p.keep_faces([k in chosen for k in piece])
        piece, c = p.pieces(), p.centres()
        order = sorted(set(piece), key=lambda k: -c[piece == k, 2].mean())
    zones = np.array([order.index(k) for k in piece])
    ob = M.to_object(name, p, bones)
    if swell:
        M.set_coords(ob, p.verts + M.normals(ob) * swell)
    a = ob.data.attributes.new("zone", "INT", "FACE")
    a.data.foreach_set("value", zones.astype(np.int32))
    if limit and M.triangles(ob) > limit:
        dec = ob.modifiers.new("d", "DECIMATE")
        dec.ratio = limit / M.triangles(ob)
        M.apply_modifiers(ob)
    ob["folder"], ob["size"] = path, size
    # Where trousers meet the shirt when both are one piece.
    ob["belt"] = float(human.joint("joint-spine-3")[2])
    ob["paint"] = paint.__name__
    PAINT[paint.__name__] = paint
    return ob


def _lengthen(ob, by, ease, under):
    """Lets a tucked shirt hang over the trousers: the part below the ribs is drawn down and stands off what is under
    it. The first of `under` is only a guide and is removed."""
    v = M.coords(ob)
    low = v[:, 2].min()
    t = step(low + 0.16, low, v[:, 2])
    n = M.normals(ob) * [1, 1, 0]
    v[:, 2] -= t * by
    v = v + n * (t * ease)[:, None]
    dg = bpy.context.evaluated_depsgraph_get()
    for guide in under:
        v = J.push_out(v, BVHTree.FromObject(guide, dg), np.where(t > 0, 0.006, -1.0))
    lower = t > 0
    M.set_coords(ob, np.where(lower[:, None], M.smooth_field(v, M.edges(ob), 6, 0.5, ~lower), v))
    bpy.data.objects.remove(under[0])


PAINT = {}


def finish(ob):
    cloth = Cloth(ob, ob["folder"], ob["size"])
    PAINT[ob["paint"]](cloth)
    ob.data.materials.append(cloth.material(ob, ob.name))
    ob.data.attributes.remove(ob.data.attributes["zone"])


TOP = lambda hi, lo: lo > 0.4 and hi > 0.6
BOTTOM = lambda hi, lo: lo < 0.35


# ---------------------------------------------------------------- shoes

def leather(colour, sole=(0.10, 0.09, 0.085)):
    def paint(k):
        base = np.median(k.l[k.mask])
        shade = np.clip(0.75 + 0.3 * k.l / max(base, 0.02), 0.6, 1.35)
        k.c[:] = np.asarray(colour, np.float32) * shade[..., None]
        k.rough[:] = 0.46 + T.noise(k.n, 6, 3) * 0.03
        low = k.z < 0.016
        k.put(low, rgb(*sole) * (1 + 0.1 * T.noise(k.n, 2, 4)[..., None]), 0.88)
        k.height += k.fine * 12

    paint.__name__ = "leather_%d" % int(sum(colour) * 1000)
    return paint


def trainers(human, bones):
    p = human.fit(os.path.join(mh.PACKS, A + "shoes05"))
    p = p.keep_faces(p.centres()[:, 2] - p.verts[:, 2].min() < 0.12)
    return M.to_object("shoes", p, bones)


# ---------------------------------------------------------------- one wardrobe each

def priya_blouse(k):
    # Small off-white dots, set in a staggered grid over a deep teal crepe.
    around = np.arctan2(k.x, k.y - 0.02) * 0.13
    u, v = around / 0.021, k.z / 0.021
    row = np.floor(v)
    du, dv = (u + 0.5 * (row % 2)) % 1 - 0.5, v % 1 - 0.5
    dots = step(0.17, 0.11, np.hypot(du, dv))[..., None]
    c = rgb(0.075, 0.235, 0.255) * (1 - dots) + rgb(0.80, 0.77, 0.70) * dots
    k.plain(k.z > -1, (1, 1, 1), 0.72)
    k.c *= c


def dark_jeans(k):
    k.denim(k.z > -1, (0.105, 0.115, 0.15), 0.45)


def light_jeans(k):
    k.denim(k.z > -1, (0.40, 0.49, 0.585), 0.8)


def arjun_outfit(k):
    legs = k.zone > 0
    k.plain(~legs, (0.205, 0.325, 0.265), 0.86, 0)
    k.denim(legs, (0.40, 0.345, 0.27), 0.4)


def salma_shirt(k):
    k.plain(k.z > -1, (0.815, 0.785, 0.725), 0.82, 0.3)


def salma_trousers(k):
    k.plain(k.z > -1, (0.135, 0.15, 0.205), 0.9)
    k.folds(k.z > -1, 1.1, 31)


def karim_outfit(k):
    # Zones from the top: the shirt's collar parts, the jacket, the trousers.
    low = k.src[..., 2] > k.src[..., 0] + 0.03
    red = T.blur(k.src[..., 0] - k.src[..., 1], 5) > 0.015
    olive = ~low & ~red
    blue = T.blur(k.src[..., 2] - k.src[..., 0], 5) > 0.03
    legs = blue & ~red
    k.plain(olive, (0.235, 0.255, 0.285), 0.88, 1.2)
    k.plain(red & ~legs, (0.72, 0.705, 0.67), 0.82, 0.0)
    k.denim(legs, (0.13, 0.15, 0.20), 0.7)


def montse_jumper(k):
    k.plain(k.z > -1, (0.465, 0.115, 0.165), 0.94, 1.2)
    k.height += k.fine * 6


def montse_trousers(k):
    k.plain(k.z > -1, (0.265, 0.27, 0.285), 0.9)
    k.folds(k.z > -1, 0.9, 51)


def pau_outfit(k):
    legs = k.zone > 0
    arm = np.abs(k.x) > 0.21
    across = np.where(arm, np.hypot(np.abs(k.x) - 0.17, k.z - 1.5), k.z)
    band = step(0.0068, 0.0052, np.abs(across % 0.030 - 0.015))[..., None]
    k.plain(~legs, (1, 1, 1), 0.88, 0)
    k.c = np.where(legs[..., None], k.c, k.c * (rgb(0.845, 0.825, 0.775) * (1 - band) + rgb(0.115, 0.145, 0.235) * band))
    k.denim(legs, (0.36, 0.43, 0.51), 0.9)


def rosa_outfit(k):
    legs = k.zone > 0
    k.plain(~legs, (0.77, 0.375, 0.30), 0.88, 0)
    k.denim(legs, (0.165, 0.215, 0.315), 0.9)


def mateo_outfit(k):
    legs = k.zone > 0
    k.plain(~legs, (0.80, 0.785, 0.745), 0.88, 0)
    k.denim(legs, (0.165, 0.165, 0.17), 0.6)


def awa_tee(k):
    k.plain(k.z > -1, (0.615, 0.245, 0.165), 0.88)
    k.folds(k.z > -1, 0.6, 71)


def samuel_outfit(k):
    # Trousers lie in the middle of the sheet; the belt is the only leather on it.
    u = np.broadcast_to((np.arange(k.n) + 0.5) / k.n, (k.n, k.n))
    legs = (u > 0.36) & (u < 0.72)
    belt = (T.blur(k.src[..., 0] - k.src[..., 2], 1.5) > 0.03) & ~legs & (u < 0.36)
    k.plain(~legs, (0.60, 0.68, 0.755), 0.84, 1.6)
    k.plain(legs, (0.255, 0.235, 0.215), 0.9, 1.4)
    k.plain(belt, (0.16, 0.095, 0.06), 0.55, 0.5)


def clothes(who, human, bones):
    """Unpainted garments of a person, from the feet up, each clear of what it covers."""
    worn = _wardrobe(who, human, bones)
    guide = M.to_object("under", human.group("body"), bones)
    # Cloth spans the small forms of the body instead of following them.
    v = M.coords(guide)
    M.set_coords(guide, np.where((v[:, 2] > human.joint("joint-l-upper-leg")[2])[:, None], M.smooth_field(v, M.edges(guide), 14), v) + M.normals(guide) * 0.002)
    for i, ob in enumerate(worn[1:], 1):
        for under in [guide, *worn[1:i]]:
            tree = BVHTree.FromObject(under, bpy.context.evaluated_depsgraph_get())
            v = M.coords(ob)
            out = J.push_out(v, tree, np.full(len(v), 0.004))
            moved = np.linalg.norm(out - v, axis=1, keepdims=True) > 1e-5
            near = M.smooth_field(moved.astype(float), M.edges(ob), 3) > 0.05
            eased = np.where(near, M.smooth_field(out, M.edges(ob), 10, 0.5, ~near[:, 0]), v)
            M.set_coords(ob, J.push_out(eased, tree, np.full(len(v), 0.003)))
    bpy.data.objects.remove(guide)
    names = {ob.name: ob for ob in worn}
    if "trousers" in names and "top" in names:
        # Trousers end a hand's breadth under the hem, or their waistband works its way out.
        v = M.coords(names["top"])
        hem = v[np.abs(v[:, 0]) < 0.1, 2].min()
        bm = M.edit(names["trousers"])
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().z > hem + 0.05], context="FACES")
        M.commit(bm, names["trousers"])
    return worn


def _wardrobe(who, human, bones):
    g = lambda *a, **o: garment(human, bones, *a, **o)
    if who == "priya":
        return [
            g("shoes01/clothes/toigo_ankle_boots_female", "shoes", leather((0.23, 0.13, 0.085)), limit=2600),
            g(A + "female_casualsuit01", "trousers", dark_jeans, BOTTOM),
            g(A + "female_elegantsuit01", "top", priya_blouse, TOP, swell=0.008),
        ]
    if who == "arjun":
        return [g(A + "shoes01", "shoes", leather((0.27, 0.165, 0.10))), g(A + "male_casualsuit03", "outfit", arjun_outfit)]
    if who == "salma":
        return [
            trainers(human, bones),
            g("pants01/clothes/toigo_wool_pants", "trousers", salma_trousers, swell=0.004),
            g(A + "male_casualsuit03", "top", salma_shirt, TOP, swell=0.004),
        ]
    if who == "karim":
        return [
            g("shoes01/clothes/toigo_ankle_boots_male", "shoes", leather((0.31, 0.215, 0.14)), limit=2600),
            g(A + "male_casualsuit05", "outfit", karim_outfit),
        ]
    if who == "montse":
        return [
            g("shoes01/clothes/toigo_ballet_flats", "shoes", leather((0.13, 0.115, 0.12)), limit=2600),
            g("pants01/clothes/toigo_wool_pants", "trousers", montse_trousers),
            g("shirts01/clothes/toigo_fisherman_sweater", "top", montse_jumper),
        ]
    if who == "pau":
        return [trainers(human, bones), g(A + "male_casualsuit02", "outfit", pau_outfit)]
    if who == "rosa":
        return [
            g("shoes01/clothes/toigo_ballet_flats", "shoes", leather((0.44, 0.30, 0.20)), limit=2600),
            g(A + "female_casualsuit01", "outfit", rosa_outfit),
        ]
    if who == "mateo":
        return [trainers(human, bones), g(A + "male_casualsuit06", "outfit", mateo_outfit)]
    if who == "awa":
        tee = g("shirts01/clothes/toigo_basic_tucked_t-shirt", "top", awa_tee)
        jeans = g(A + "female_casualsuit01", "trousers", light_jeans, BOTTOM)
        _lengthen(tee, 0.075, 0.004, [M.to_object("under", human.group("body"), bones), jeans])
        return [trainers(human, bones), jeans, tee]
    return [
        g(A + "shoes04", "shoes", leather((0.095, 0.085, 0.08))),
        g(A + "male_casualsuit01", "outfit", samuel_outfit, limit=9000),
    ]


# ---------------------------------------------------------------- headscarf

def scarf(human, bones, skin, avoid):
    """Fabric laid round the head and neck: the outline of what is underneath, bridged and eased as cloth does, with
    folds that run from the temples under the chin to the shoulder."""
    eye = 0.5 * (human.joint("joint-l-eye") + human.joint("joint-r-eye"))
    dg = bpy.context.evaluated_depsgraph_get()
    trees = [BVHTree.FromObject(o, dg) for o in [skin, *avoid]]
    columns, rows = 72, 46
    turn = np.linspace(-np.pi, np.pi, columns, endpoint=False)
    # The axis runs from the crown down through the neck into the chest.
    levels = np.linspace(0, 1, rows)
    centre, direction = [], []
    skull = eye + [0, -0.080, 0.018]
    chest = eye + [0, -0.088, -0.235]
    polar = 20
    for i in range(rows):
        if i < polar:
            a = np.pi / 2 * (1 - (i + 0.35) / polar)
            centre.append(skull)
            direction.append(a)
        else:
            t = (i - polar + 1) / (rows - polar)
            centre.append(skull + (chest - skull) * t)
            direction.append(-0.12 * t)
    centre = np.array(centre)
    r = np.zeros((rows, columns))
    dirs = np.zeros((rows, columns, 3))
    for i in range(rows):
        for j, a in enumerate(turn):
            d = np.array([np.sin(a) * np.cos(direction[i]), np.cos(a) * np.cos(direction[i]), np.sin(direction[i])])
            dirs[i, j] = d
            best = 0.05
            for tree in trees:
                hit = tree.ray_cast(Vector(centre[i] + d * 0.30), Vector(-d), 0.30)[0]
                if hit is not None:
                    best = max(best, (np.array(hit) - centre[i]) @ d)
            r[i, j] = best
    # Shoulders are left to the shirt: the cloth ends on the chest and the upper back.
    limit = np.interp(np.arange(rows), (0, polar, polar + 8, rows - 1), (0.2, 0.17, 0.125, 0.150))
    r = np.minimum(r, limit[:, None])

    def ease(field, times):
        for _ in range(times):
            around = np.maximum(field, 0.5 * (np.roll(field, 1, 1) + np.roll(field, -1, 1)))
            down = around.copy()
            down[polar:-1] = np.maximum(around[polar:-1], 0.5 * (around[polar - 1 : -2] + around[polar + 1 :]))
            field = down
        return field

    cloth = ease(r, 14)
    for _ in range(5):
        cloth = 0.5 * cloth + 0.25 * (np.roll(cloth, 1, 1) + np.roll(cloth, -1, 1))
        cloth[1:-1] = 0.5 * cloth[1:-1] + 0.25 * (cloth[:-2] + cloth[2:])
    cloth = np.maximum(cloth, r + 0.003) + 0.0035
    depth = np.clip((np.arange(rows) - polar + 3) / 10, 0, 1)[:, None]
    phase = np.arange(rows)[:, None] * 0.62
    front = np.cos(turn / 2)[None] ** 2
    fold = np.sin(phase + 1.9 * np.abs(turn)[None] + 0.6 * np.sin(turn * 2)[None]) * (0.35 + 0.65 * front)
    fold += 0.5 * np.sin(phase * 1.7 - 3.1 * turn[None])
    # No folds where the cloth lies tight round the face.
    ahead = centre[:, None] + dirs * cloth[..., None]
    tight = step(1.05, 1.7, np.hypot(ahead[..., 0] / 0.0645, (ahead[..., 2] - eye[2] + 0.026) / 0.082))
    tight = np.where(ahead[..., 1] > eye[1] - 0.075, tight, 1)
    cloth += fold * 0.0032 * depth * tight
    points = centre[:, None] + dirs * cloth[..., None]

    # The opening: a smooth oval round the face, seen from the front.
    px, pz = points[..., 0], points[..., 2] - eye[2]
    oval = np.hypot(px / 0.0645, (pz + 0.026) / 0.082)
    facing = points[..., 1] > eye[1] - 0.075
    verts = list(points.reshape(-1, 3))
    top = len(verts)
    verts.append(centre[0] + np.array([0, 0, 1]) * (cloth[0].mean() + 0.0005))
    idx = lambda i, j: i * columns + j % columns
    faces = [[top, idx(0, j + 1), idx(0, j)] for j in range(columns)]
    for i in range(rows - 1):
        for j in range(columns):
            corner = [(i, j), (i, (j + 1) % columns), (i + 1, (j + 1) % columns), (i + 1, j)]
            if all(oval[c] < 1 and facing[c] for c in corner):
                continue
            faces.append([idx(*c) for c in corner])
    verts = np.array(verts)
    # The outermost ring that is left snaps onto the oval and turns in towards the skin.
    inside = np.append((oval.reshape(-1) < 1) & facing.reshape(-1), False)
    used = np.unique(np.concatenate(faces))
    rim = [k for k in used if inside[k]]
    scale = np.append(oval.reshape(-1), 1)
    for k in rim:
        verts[k, 0] /= max(scale[k], 0.6)
        verts[k, 2] = eye[2] - 0.026 + (verts[k, 2] - eye[2] + 0.026) / max(scale[k], 0.6)
        hit = trees[0].find_nearest(Vector(verts[k]))
        verts[k] = np.array(hit[0] + hit[1] * 0.0022)
    body = human.group("body")
    uv = []
    for i in range(rows):
        for a in turn:
            uv.append((0.5 + a / (2 * np.pi) * 0.98, 0.99 - 0.96 * (i + 1) / rows))
    uv.append((0.5, 0.995))
    # One extra column closes the seam at the back.
    uvs, face_uvs = [], []
    for f in faces:
        q = np.array([uv[k] for k in f])
        q[(q[:, 0] < 0.2) & (q[:, 0].max() > 0.8), 0] += 0.98
        if top in f:
            q[f.index(top), 0] = q[[k for k in range(3) if f[k] != top], 0].mean()
        face_uvs.append(list(range(len(uvs), len(uvs) + len(f))))
        uvs.extend(q)
    tree = points_tree(body.verts)
    weights = np.zeros((len(verts), body.weights.shape[1]))
    for i, p in enumerate(verts):
        for _, k, d in tree.find_n(Vector(p), 6):
            weights[i] += body.weights[k] / (d + 0.01)
    weights /= weights.sum(1, keepdims=True)
    part = mh.Part(verts, faces, face_uvs, np.array(uvs) * [0.98, 1], weights).keep_faces(np.ones(len(faces), bool))
    ob = M.to_object("hair", part, bones)
    M.set_weights(ob, M.smooth_field(part.weights, M.edges(ob), 12), bones)
    v = M.coords(ob)
    v = M.smooth_field(v, M.edges(ob), 5, 0.45, _rim(ob))
    gap = np.full(len(v), 0.0032)
    for tree in trees:
        for i, p in enumerate(v):
            hit, n, _, dist = tree.find_nearest(Vector(p))
            if dist < 0.03 and (Vector(p) - hit).dot(n) < gap[i]:
                v[i] = np.array(hit + n * gap[i])
    M.set_coords(ob, v)
    sub = ob.modifiers.new("s", "SUBSURF")
    sub.levels = sub.render_levels = 1
    M.apply_modifiers(ob)
    dec = ob.modifiers.new("d", "DECIMATE")
    dec.ratio = min(1, 7000 / M.triangles(ob))
    M.apply_modifiers(ob)
    return ob


def _rim(ob):
    """Vertices on an open edge."""
    bm = M.edit(ob)
    out = np.array([v.is_boundary for v in bm.verts])
    bm.free()
    return out


def points_tree(v):
    from mathutils.kdtree import KDTree

    t = KDTree(len(v))
    for i, p in enumerate(v):
        t.insert(Vector(p), i)
    t.balance()
    return t


def scarf_material(ob, colour):
    n = 1024
    y, x = np.mgrid[0:n, 0:n] / n
    lower = step(0.62, 0.45, y)
    drift = T.noise(n, 60, 7) * 0.5
    creases = np.zeros((n, n), np.float32)
    for seed, tilt, pitch in ((1, 0.55, 0.055), (2, -0.35, 0.09), (3, 0.9, 0.038)):
        side = np.abs(x - 0.5)
        t = (y + tilt * side) / pitch + T.noise(n, 45, 80 + seed) * 0.55 + drift
        creases += (np.abs(np.sin(np.pi * t)) ** 0.6 - 0.6) * np.clip(0.5 + T.noise(n, 70, 90 + seed) * 0.7, 0, 1)
    weave = np.sin(x * n * 2.1) * np.sin(y * n * 2.1)
    height = creases * (0.2 + 0.8 * lower) * 3.2 + weave * 0.12
    c = np.asarray(colour, np.float32) * (1 + 0.05 * creases[..., None] + 0.012 * T.noise(n, 1.0, 5)[..., None])
    ao = np.clip(T.bake(ob, "AO", n, samples=64)[..., 0], 0, 1) * (0.88 + 0.12 * np.clip(creases + 0.5, 0, 1))
    nrm = T.height_to_normal(T.blur(height.astype(np.float32), 1.0), 1.0)
    return S.material(
        "scarf",
        T.save(np.clip(c, 0, 0.93), S.out("scarf"), 86),
        T.save(T.resize(S.orm(ao, np.full((n, n), 0.82, np.float32)), 512), S.out("scarf_orm"), 80),
        T.save(T.encode(nrm), S.out("scarf_normal"), 84),
        specular=0.35,
        double=True,
    )
