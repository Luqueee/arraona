"""Skin of the people: whatever their clothes leave bare, on one atlas, in a complexion of their own.

A photograph gives the variation (pores, veins, wrinkles, shaded lids); tone, lips and flush are chosen. Every place on
the face is found on the protagonist's head, see people.pattern().
"""
import os

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from appearance import hands as H
from appearance import meshes as M
import mh
import people
from appearance import surfaces as S
from appearance import tex as T

SIZE = 2048


def _covered(points, normals, garments, trunk):
    """Vertices that a garment lies over, or that would poke through it: on the trunk by up to a few centimetres."""
    dg = bpy.context.evaluated_depsgraph_get()
    trees = [BVHTree.FromObject(g, dg) for g in garments]
    out, pokes = np.zeros((2, len(points)), bool)
    for i, (p, n) in enumerate(zip(points, normals)):
        p, n = Vector(p), Vector(n)
        for tree in trees:
            if tree.ray_cast(p + n * 0.0002, n, 0.05)[0] is not None:
                out[i] = True
                break
            hit = tree.ray_cast(p - n * 0.0002, -n, 0.045 if trunk[i] else 0.012)
            if hit[0] is not None:
                out[i] = pokes[i] = True
                break
    return out, pokes


def _islands(p):
    """UV island of every face, from shared UV corners."""
    return mh.Part(p.uvs, p.face_uvs, p.face_uvs, p.uvs, p.uvs).pieces()


def build(human, bones, garments, pattern, flats):
    b = human.group("body")
    c = b.centres()
    uvc = np.array([b.uvs[f].mean(0) for f in b.face_uvs])
    sockets = (uvc[:, 0] < 0.16) & (uvc[:, 1] > 0.54) & (uvc[:, 1] < 0.64)
    wrist, elbow = human.joint("joint-r-hand"), human.joint("joint-r-elbow")
    axis = H.unit(wrist - elbow)
    mirrored = c * [-1, 1, 1]
    hands = (((c - wrist) @ axis > -0.03) & (c[:, 0] > 0.25)) | (((mirrored - wrist) @ axis > -0.03) & (mirrored[:, 0] > 0.25))
    whole = M.to_object("whole", b, bones)
    normals = M.normals(whole)
    trunk = (np.abs(b.verts[:, 0]) < 0.19) & (b.verts[:, 2] < human.joint("joint-l-shoulder")[2] - 0.02)
    trunk |= b.verts[:, 2] < human.joint("joint-l-ankle")[2]
    hidden, pokes = _covered(b.verts, normals, garments, trunk)
    # Legs are out of sight in everybody's trousers, feet in everything but flat shoes.
    z = b.verts[:, 2]
    waist = human.joint("joint-spine-3")[2]
    if any(g.name == "trousers" for g in garments):
        waist = min(waist, max(M.coords(g)[:, 2].max() for g in garments if g.name == "trousers") - 0.005)
    ankle = human.joint("joint-l-ankle")[2]
    hidden |= (z < waist) & (np.abs(b.verts[:, 0]) < 0.24) & (z > (ankle + 0.09 if flats else -1))
    # Every top closes below the armpits.
    side = np.abs(b.verts[:, 0])
    inside = (z > waist) & (z < human.joint("joint-l-shoulder")[2] - 0.045) & (side > 0.055) & (side < 0.165)
    hidden |= inside
    # The edge of a garment keeps two rings of skin under it.
    edge = M.edges(whole)
    bpy.data.objects.remove(whole)
    for _ in range(2):
        bare = ~hidden
        hidden[edge[bare[edge[:, 0]]][:, 1]] = False
        hidden[edge[bare[edge[:, 1]]][:, 0]] = False
    gone = np.array([hidden[f].all() or pokes[f].any() or inside[f].any() for f in b.faces])
    # Head, neck and arms are large; any small patch left over lies under cloth that the search missed.
    bare = np.nonzero(~gone & ~sockets & ~hands)[0]
    patch = b.keep_faces(np.isin(np.arange(len(b.faces)), bare)).pieces()
    feet = c[bare, 2] < human.joint("joint-l-ankle")[2] + 0.12
    for k in set(patch):
        if (patch == k).sum() < 250 and not feet[patch == k].any():
            gone[bare[patch == k]] = True
    p = b.keep_faces(~sockets & ~hands & ~gone)

    old = p.uvs.copy()
    island = _islands(p)
    centres = p.centres()
    uvs, faces = p.uvs.copy(), p.face_uvs
    head_z = human.joint("joint-neck")[2]
    for k in set(island):
        idx = np.nonzero(island == k)[0]
        corners = np.unique(np.concatenate([faces[i] for i in idx]))
        area3 = sum(_area(p.verts[p.faces[i]]) for i in idx)
        area2 = sum(_area(np.c_[p.uvs[faces[i]], np.zeros(len(faces[i]))]) for i in idx)
        u = p.uvs[corners].mean(0)
        mouth = 0.75 < u[0] < 0.93 and u[1] < 0.14
        want = 0.4 if mouth else 1.0 if centres[idx, 2].mean() > head_z else 0.5
        uvs[corners] = (uvs[corners] - uvs[corners].mean(0)) * np.sqrt(area3 / area2) * want
    source = p.source
    p.uvs = uvs
    ob = M.to_object("skin", p, bones)
    layer = ob.data.uv_layers.new(name="mh")
    layer.data.foreach_set("uv", old[np.concatenate([np.array(f) for f in faces])].astype(np.float32).ravel())
    ob.data.uv_layers.active = ob.data.uv_layers["UVMap"]
    M.activate(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(margin=0.004, rotate=True, scale=True)
    bpy.ops.object.mode_set(mode="OBJECT")
    group = np.unique(np.concatenate([np.array(f) for f, g in zip(human.faces, human.groups) if g == "body"]))
    at = ob.data.attributes.new("pattern", "FLOAT_VECTOR", "POINT")
    at.data.foreach_set("vector", pattern[group[source]].astype(np.float32).ravel())
    return ob


def _area(q):
    return 0.5 * np.linalg.norm(sum(np.cross(q[i] - q[0], q[i + 1] - q[0]) for i in range(1, len(q) - 1)))


def pattern_of(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.attributes["pattern"].data.foreach_get("vector", a)
    return a.reshape(-1, 3)


def bump(x, z, cx, cz, rx, rz):
    return np.exp(-(((x - cx) / rx) ** 2) - ((z - cz) / rz) ** 2)


def regions(q):
    """Where hair grows, as soft masks over pattern positions. Edges are a centimetre wide: hair thins out there."""
    x, y, z = np.abs(q[..., 0]), q[..., 1], q[..., 2]
    step, line = T.smoothstep, np.interp
    ear = step(0.016, 0.021, y) * step(0.063, 0.058, y) * step(-0.066, -0.060, z) * step(0.016, 0.011, z) * (x > 0.045)
    # Forehead: height of the hairline by distance from the middle. Temples: how far forward it reaches by height.
    forehead = step(-0.007, 0.007, z - line(x, (0, 0.02, 0.042, 0.056, 0.066), (0.070, 0.070, 0.066, 0.052, 0.034)))
    temple = step(0.006, -0.006, y - line(z, (-0.04, 0.0, 0.025, 0.045, 0.06), (0.074, 0.077, 0.079, 0.090, 0.102)))
    below = line(y, (-0.02, 0.004, 0.016, 0.022, 0.060, 0.064), (-0.080, -0.068, -0.040, 0.012, 0.012, -0.030))
    scalp = np.maximum(forehead * (z > 0.03), temple * step(-0.009, 0.009, z - below)) * (1 - ear)

    front = step(0.056, 0.064, y + 0.45 * np.clip(-0.062 - z, 0, 0.03))
    top = line(y, (0.060, 0.074, 0.082, 0.094, 0.106, 0.118), (0.02, -0.006, -0.032, -0.047, -0.057, -0.064))
    neck = step(-0.112, -0.096, z - 0.10 * np.clip(0.075 - y, 0, 0.04))
    jaw = step(0.007, -0.007, z - top) * front * neck * (1 - ear)
    lip = np.exp(-(((x / 0.0275) ** 2 + ((z + 0.069) / 0.0092) ** 2) ** 3)) * (y > 0.09)
    chin = jaw * step(0.038, 0.024, x)
    cheeks = jaw * step(0.022, 0.036, x)
    arch = line(x, (0, 0.006, 0.018, 0.032), (-0.0525, -0.052, -0.054, -0.066))
    tache = step(0.003, -0.003, z - arch) * step(-0.080, -0.070, z) * step(0.037, 0.028, x) * (y > 0.09)
    keep = 1 - np.clip(lip * 1.2, 0, 1)
    return dict(scalp=scalp, moustache=tache * keep, chin=chin * keep, cheeks=cheeks * keep, ear=ear)


def beard_mask(reg, beard):
    return np.clip(np.maximum.reduce([reg["moustache"] * beard["moustache"], reg["chin"] * beard["chin"], reg["cheeks"] * beard["cheeks"]]), 0, 1)


def hair_colour(spec, noise, contrast=1.0):
    """Colour per texel; grey hairs come singly, so the noise decides which."""
    c = np.asarray(spec["colour"], np.float32)
    grey = spec.get("grey", 0)
    white = T.smoothstep(-0.35, 0.35, noise - np.interp(grey, (0, 0.1, 0.5, 1), (4, 1.4, 0.0, -2)))[..., None] * contrast
    return c * (1 - white) + np.array([0.52, 0.505, 0.485], np.float32) * white


def textures(ob, spec, seed, hair=None):
    n = SIZE
    look = spec["skin"]
    vi, uv = S.tri_corners(ob)
    loops = np.empty(len(ob.data.loops) * 2, np.float32)
    ob.data.uv_layers["mh"].data.foreach_get("uv", loops)
    li = np.empty(len(ob.data.loop_triangles) * 3, np.int32)
    ob.data.loop_triangles.foreach_get("loops", li)
    at = np.concatenate([pattern_of(ob)[vi], loops.reshape(-1, 2)[li].reshape(-1, 3, 2), M.coords(ob)[vi].astype(np.float32)], 2)
    data, mask = T.raster(uv, at, n)
    q, mu, mv, pos = data[..., :3], data[..., 3], data[..., 4], data[..., 5:8]
    x, y, z = q[..., 0], q[..., 1], q[..., 2]

    a, b = (T.load(os.path.join(mh.PACKS, f))[..., :3] for f in people.PHOTO[look["photo"]])
    photo = T.resize(a, 2048) * 0.6 + T.resize(b, 2048) * 0.4
    src = T.sample(photo, mu, mv)
    flat = T.sample(T.blur(photo, 45), mu, mv)
    face = T.smoothstep(-0.12, -0.085, z) * (y > 0.03) * (np.abs(x) < 0.078)
    cheek = mask & (np.abs(z + 0.045) < 0.01) & (np.abs(np.abs(x) - 0.045) < 0.01) & (y > 0.08)
    level = np.median(src[cheek], 0)
    ratio = src / np.maximum(level * face[..., None] + flat * (1 - face[..., None]), 0.05)
    reg = regions(q)
    # The photographed scalp is shaved; what grows there is painted below.
    scalpish = T.blur(np.maximum(reg["scalp"], T.smoothstep(0.045, 0.06, z)), 6)[..., None]
    fine = src / np.maximum(T.blur(src, 5), 0.05)
    ratio = ratio * (1 - scalpish) + (0.98 * (1 + (fine - 1) * 0.35)) * scalpish
    ratio = np.clip(ratio, 0.3, 1.45)
    lum = S.luma(ratio)[..., None]
    # Dark skin varies in depth more than in hue.
    tone = np.asarray(look["tone"], np.float32)
    deep = T.smoothstep(0.6, 0.3, float(tone.mean()))
    ratio = lum + (ratio - lum) * (0.75 - 0.45 * deep)
    c = tone * ratio ** (0.95 + 0.1 * deep)

    warm, slow = T.noise(n, 60, seed + 3), T.noise(n, 14, seed + 5)
    c *= 1 + (T.noise(n, 2.2, seed + 4) * 0.012 + slow * 0.016 + warm * 0.012)[..., None]
    front = y > 0.07
    ax = np.abs(x)
    cheeks = bump(ax, z, 0.043, -0.037, 0.02, 0.017) * front
    tip = bump(x, z, 0, -0.04, 0.014, 0.013) * (y > 0.14)
    ears = reg["ear"]
    flush = np.clip(cheeks * 0.8 + tip * 0.6 + ears * 0.45 + 0.12 * warm * front, 0, 1)[..., None]
    c *= 1 - flush * look["flush"] * np.array([-0.015, 0.075, 0.06], np.float32)
    # Many complexions are deeper around the eyes and the mouth and over the forehead.
    lids = np.exp(-((((ax - 0.031) / 0.024) ** 2 + ((z + 0.002) / 0.017) ** 2) ** 2)) * front
    ring = np.exp(-((((x) / 0.036) ** 2 + ((z + 0.071) / 0.021) ** 2) ** 2)) * front
    brow = T.smoothstep(0.02, 0.055, z) * front
    grey = S.luma(c)[..., None]
    c += (grey * tone / S.luma(tone) - c) * (lids * 0.5)[..., None]
    c *= 1 - (look["shade"] * (lids * 0.26 + ring * 0.16 + brow * 0.08))[..., None] * np.array([0.85, 1.0, 1.0], np.float32)

    rng = np.random.default_rng(seed)

    def spots(count, spread, middle, size, depth, tint):
        nonlocal c
        for _ in range(count):
            fx, fz = rng.normal(0, spread[0]), middle + rng.normal(0, spread[1])
            r, k = rng.uniform(*size), rng.uniform(*depth)
            c *= 1 - (np.exp(-(((x - fx) / r) ** 2 + ((z - fz) / r) ** 2)) * (y > 0.06) * k)[..., None] * np.array(tint, np.float32)

    freckled = look.get("freckles", 0)
    spots(int(18 + 190 * freckled), (0.034, 0.012), -0.03, (0.0005, 0.0012), (0.03, 0.10 + 0.08 * freckled), (0.6, 1, 1.1))
    spots(int(30 * look.get("spots", 0)), (0.045, 0.045), 0.005, (0.0012, 0.0032), (0.05, 0.14), (0.7, 1, 1.15))
    spots(3, (0.045, 0.045), -0.03, (0.0008, 0.0012), (0.35, 0.5), (0.9, 1, 1))

    lips = _lips(src, q)
    inner = lips > 0.5
    depth = S.luma(src) / np.median(S.luma(src)[inner])
    c += (np.asarray(look["lip"], np.float32) * np.clip(depth, 0.5, 1.35)[..., None] ** 0.8 - c) * (lips * 0.88)[..., None]

    # Follicles under the skin and hair cut down to it.
    dots = T.smoothstep(0.3, 1.3, T.noise(n, 0.95, seed + 21))
    single = T.noise(n, 1.0, seed + 22)
    cover = np.zeros((n, n), np.float32)
    soft = lambda m: T.blur(m.astype(np.float32), 5) * mask
    if beard := spec.get("beard"):
        grown = beard_mask(reg, beard)
        shaved = np.maximum.reduce([reg["moustache"], reg["chin"], reg["cheeks"]])
        density = np.maximum(soft(shaved) * beard["stubble"], T.blur(soft(grown), 4) * (0.92 if beard["length"] else 0.0))
        amount = density * (0.58 + 0.42 * dots)
        c += (hair_colour(beard, single, 0.5) - c) * amount[..., None]
        cover = np.maximum(cover, density)
    style = spec["hair"]
    if style["kind"] in ("shaved", "braids"):
        density = soft(reg["scalp"]) * style.get("stubble", 0.93)
        amount = density * (0.62 + 0.38 * dots)
        c += (hair_colour(style, single) - c) * amount[..., None]
        cover = np.maximum(cover, density)
    elif hair is not None:
        near, _ = S.position_map(ob, S._distance_to(M.coords(ob), M.normals(ob), hair), n)
        streak = T.noise(n, 1.0, 61) * 0.35 + S._streaks(n, 62)
        amount = T.smoothstep(0.0085, 0.0015, near[..., 0] - streak * 0.0011) * (z > -0.09) * (np.abs(x) < 0.12)
        # Beyond the cards the hair thins out into cropped down, follicle by follicle.
        down = soft(reg["scalp"]) * style.get("down", 0.75) * T.smoothstep(0.022, 0.004, near[..., 0]) * (0.25 + 0.75 * dots)
        amount = T.blur(np.where(ears > 0.3, 0, np.maximum(amount, down)).astype(np.float32), 0.7)
        c += (hair_colour(style, single, 0.35) * (0.9 + 0.12 * dots[..., None]) - c) * (amount * 0.95)[..., None]
        cover = np.maximum(cover, amount)
    bag = (mu > 0.75) & (mu < 0.93) & (mv < 0.14)
    c = np.where(bag[..., None], np.array([0.20, 0.07, 0.065], np.float32), c)

    # At the wrist the arm takes over the painted skin of the hand.
    c = _to_wrist(c, pos, tone, look, ob)

    ao = T.bake(ob, "AO", 1024, samples=96)[..., 0]
    ao = T.resize(np.clip(ao, 0, 1)[..., None], n)[..., 0]
    detail = np.clip(S.luma(src) - T.blur(S.luma(src), 5), -0.05, 0.05) * (1 - np.clip(cover * 2, 0, 1))
    detail = np.where(scalpish[..., 0] > 0.3, detail * 0.3, detail)
    pores = np.clip(T.noise(n, 1.15, seed + 11) - 0.7, 0, 2)
    creases = np.abs(T.noise(n, 3.0, seed + 12))
    nose = np.clip(tip + cheeks * 0.6, 0, 1)
    h = detail * 7.0 - pores * (0.1 + 0.13 * nose) * (1 - lips) + np.minimum(creases, 0.35) * 0.18
    h += np.sin(x / 0.00105 + T.noise(n, 9, seed + 13) * 1.2) * 0.16 * lips + dots * cover * 0.35
    normal = T.height_to_normal(T.blur(h, 0.6), 1.0)

    rough = 0.55 - 0.05 * deep + T.noise(n, 10, seed + 14) * 0.02 + pores * 0.05
    tzone = np.exp(-((x / 0.017) ** 2)) * (y > 0.1) * T.smoothstep(-0.055, -0.03, z)
    lid = bump(ax, z, 0.031, 0, 0.017, 0.009) * front
    rough = rough - 0.11 * tzone - 0.06 * cheeks - 0.15 * lips - 0.05 * lid + 0.16 * cover
    if style["kind"] == "shaved":
        rough = rough - 0.13 * soft(reg["scalp"])
    return dict(
        colour=T.save(c, S.out("skin"), 88),
        orm=T.save(T.resize(S.orm(ao, np.clip(rough, 0.3, 0.9)), 1024), S.out("skin_orm"), 82),
        normal=T.save(T.encode(normal), S.out("skin_normal"), 84),
    )


def _to_wrist(c, pos, tone, look, ob):
    wrist, elbow = np.array(ob["wrist"]), np.array(ob["elbow"])
    axis = H.unit(wrist - elbow)
    p = pos * np.stack([np.sign(pos[..., 0]), np.ones(pos.shape[:2]), np.ones(pos.shape[:2])], -1)
    along = (p - wrist) @ axis
    near = T.smoothstep(-0.13, -0.045, along) * (np.abs(pos[..., 0]) > 0.25)
    if not near.any():
        return c
    points, normals = M.coords(ob), M.normals(ob)
    del points
    nor, _ = S.position_map(ob, normals, SIZE)
    nor = nor * np.stack([np.sign(pos[..., 0]), np.ones(pos.shape[:2]), np.ones(pos.shape[:2])], -1)
    top = T.smoothstep(-0.1, 0.4, H.unit(nor) @ np.array(ob["back"]))[..., None]
    skin = tone * top + H.palm(tone, look["palm"], 0.0) * (1 - top)
    fine = c / np.maximum(T.blur(c, 12), 0.02)
    return c + (skin * fine - c) * near[..., None]


def _lips(src, q):
    red = src[..., 0] - src[..., 1]
    near = (np.abs(q[..., 0]) < 0.031) & (np.abs(q[..., 2] + 0.069) < 0.017) & (q[..., 1] > 0.1)
    base = np.median(red[near])
    top = np.percentile(red[near], 97)
    m = T.smoothstep(base + (top - base) * 0.08, base + (top - base) * 0.45, T.blur(red, 1.5)) * near
    return T.blur(m.astype(np.float32), 2.5)
