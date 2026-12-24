"""Hair of the people: MakeHuman's cards in any colour, and what its packs lack: trimmed beards and box braids."""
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
from appearance import skin as K
from appearance import surfaces as S
from appearance import tex as T
from appearance import wardrobe as W


def _head_part(verts, faces, face_uvs, uvs, bones):
    w = np.zeros((len(verts), len(bones)))
    w[:, bones.index("head")] = 1
    return mh.Part(np.asarray(verts, float), faces, face_uvs, np.asarray(uvs, float), w)


def _tree(ob):
    return BVHTree.FromObject(ob, bpy.context.evaluated_depsgraph_get())


def _round_normals(ob, centre, amount):
    """Hair is lit as the volume it forms, not as single cards."""
    own, v = M.normals(ob), M.coords(ob)
    out = H.unit(v - centre)
    flip = np.sign((own * out).sum(1, keepdims=True))
    n = H.unit(own * np.where(flip == 0, 1, flip) * (1 - amount) + out * amount)
    ob.data.normals_split_custom_set_from_vertices([tuple(k) for k in n])


def _material(name, c, alpha, ao, rough, height, texels):
    nrm = T.height_to_normal(T.blur(height.astype(np.float32), 0.6), texels)
    S_orm = S.orm(np.clip(ao, 0, 1), np.clip(rough, 0.3, 0.9))
    return S.material(
        "strands",
        T.save(np.dstack([np.clip(c, 0, 1), alpha]), S.out(name), 88),
        T.save(_half(S_orm), S.out(name + "_orm"), 80),
        T.save(T.encode(nrm), S.out(name + "_normal"), 82),
        alpha="MASK",
        double=True,
    )


def _half(a):
    h, w = a.shape[:2]
    return a.reshape(h // 2, 2, w // 2, 2, -1).mean((1, 3))


def asset(human, bones, skin, spec, seed):
    folder = os.path.join(mh.PACKS, spec["asset"])
    p = human.fit(folder)
    p.weights = np.zeros((len(p.verts), len(bones)))
    p.weights[:, bones.index("head")] = 1
    ob = M.to_object("hair", p, bones)
    M.set_coords(ob, J.push_out(p.verts, _tree(skin), np.full(len(p.verts), 0.0015)))
    if M.triangles(ob) > 6000:
        dec = ob.modifiers.new("d", "DECIMATE")
        dec.ratio = 6000 / M.triangles(ob)
        M.apply_modifiers(ob)
    names = [f for f in glob.glob(folder + "/*.png") if not any(k in f.lower() for k in ("norm", "spec", "bump"))]
    a = T.resize(T.load(min(names, key=len)), 1024)
    n = 1024
    l, alpha = S.luma(a), a[..., 3]
    known = alpha > 0.6
    l = T.dilate(l, known, 24)
    solid = (T.dilate(known.astype(np.float32), known, 24) > 0).astype(np.float32)
    base = T.blur(l * solid, 14) / np.maximum(T.blur(solid, 14), 0.02)
    strand = np.clip(l / np.maximum(base, 0.02), 0.55, 1.9)
    level = np.median(base[known])
    tone = 0.62 + 0.38 * np.clip(base / level, 0, 1.3)
    single = S._streaks(n, seed) if spec.get("grey") else np.zeros((n, n), np.float32)
    c = K.hair_colour(spec, single, 0.45) * (strand * tone)[..., None]
    c = np.where((solid == 0)[..., None], np.asarray(spec["colour"], np.float32) * 0.7, c)
    ob.data.materials.append(
        _material("hair", c, np.clip(alpha * 1.25, 0, 1), 0.55 + 0.45 * np.clip(base / level, 0, 1), 0.58 - 0.12 * (strand - 1), np.clip(strand - 1, -0.7, 0.9), 2.2)
    )
    T.save(S.strand_direction(l, alpha), S.out("hair_direction"), 88)
    return ob


# ---------------------------------------------------------------- beards

LAYERS, TILE = 3, 1024


def _strokes(at, turn, seed):
    """Noise drawn out along a direction that changes over the map: single short hairs that follow the face."""
    n, kinds = len(turn), 12
    f = np.fft.rfft2(np.random.default_rng(seed).normal(size=(n, n)))
    fy, fx = np.fft.fftfreq(n)[:, None], np.fft.rfftfreq(n)[None]
    k = (turn / np.pi * kinds) % kinds
    out = np.zeros((n, n), np.float32)
    for i in range(kinds):
        a = np.pi * i / kinds
        along, across = fx * np.cos(a) + fy * np.sin(a), -fx * np.sin(a) + fy * np.cos(a)
        field = np.fft.irfft2(f * np.exp(-2 * np.pi**2 * ((along * 6.0) ** 2 + (across * 0.5) ** 2)), s=(n, n))
        near = np.abs((k - i + kinds / 2) % kinds - kinds / 2)
        out += (field / field.std() * np.clip(1 - near, 0, 1)).astype(np.float32)
    return out


def beard(skin, bones, spec, seed):
    """Trimmed beard over the tint that skin.py paints: the lowest layer lies on the skin like drawn hairs, the others
    stand off it by fractions of the length. All of them thin out hair by hair towards the cheek and the neck."""
    look = spec["beard"]
    if not look["length"]:
        return None
    patch = M.copy(skin, "beard")
    patch.data.materials.clear()
    density = K.beard_mask(K.regions(K.pattern_of(patch)), look)
    bm = M.edit(patch)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if max(density[v.index] for v in f.verts) < 0.03], context="FACES")
    M.commit(bm, patch)
    dec = patch.modifiers.new("d", "DECIMATE")
    dec.ratio = min(1, 1000 / M.triangles(patch))
    M.apply_modifiers(patch)
    # Decimation moves vertices: both places are read again from the whole skin.
    v = M.coords(patch)
    whole, pattern, normals = M.coords(skin), K.pattern_of(skin), M.normals(skin)
    near = W.points_tree(whole)
    q, n = np.zeros_like(v), np.zeros_like(v)
    for i, p in enumerate(v):
        for _, k, d in near.find_n(Vector(p), 3):
            q[i] += pattern[k] / (d + 1e-5)
            n[i] += normals[k] / (d + 1e-5)
        q[i] /= sum(1 / (d + 1e-5) for _, _, d in near.find_n(Vector(p), 3))
    n = H.unit(n)
    faces = [list(f.vertices) for f in patch.data.polygons]
    bpy.data.objects.remove(patch)

    axis = H.unit(np.array([0, 0.75, -0.65]))
    e1 = np.array([1.0, 0, 0])
    e2 = np.cross(axis, e1)
    d = H.unit(q - np.array([0, 0.045, -0.05]))
    polar, turn = np.arccos(np.clip(d @ axis, -1, 1)), np.arctan2(d @ e2, d @ e1)
    flat = np.stack([polar * np.cos(turn), polar * np.sin(turn)], -1)
    lo, hi = flat.min(0), flat.max(0)
    flat = (flat - lo) * (0.96 / (hi - lo).max()) + 0.02
    grown = K.beard_mask(K.regions(q), look)
    height = np.maximum(look["length"] * grown, 0.0008)
    fall = np.array([0, 0.1, -0.9])
    fall = fall - n * (n @ fall)[:, None]
    verts, shells, uvs = [], [], []
    for k in range(LAYERS):
        up = height * k / (LAYERS - 1) * 0.92 + 0.0004
        verts.append(v + n * up[:, None] + fall * (up * 0.6)[:, None])
        shells += [[i + k * len(v) for i in f] for f in faces]
        uvs.append((flat + [k % 2, k // 2]) / 2)
    tri = np.array([[f[0], f[i], f[i + 1]] for f in faces for i in range(1, len(f) - 1)])
    at = T.raster(flat[tri].astype(np.float32), q[tri].astype(np.float32), TILE, margin=6)[0]
    where = K.beard_mask(K.regions(at), look).astype(np.float32)
    smooth = T.blur(at, 6)
    gy, gx = np.gradient(smooth[..., 2])
    # Hair grows downwards, and forward under the jaw.
    fy, fx = np.gradient(smooth[..., 1])
    under = T.smoothstep(-0.085, -0.105, smooth[..., 2])
    direction = np.arctan2(-gy * (1 - under) + fy * under, -gx * (1 - under) + fx * under)
    if look.get("coily"):
        hairs = T.noise(TILE, 2.4, seed) * 0.6 + T.noise(TILE, 1.1, seed + 1) * 0.8
    else:
        hairs = _strokes(at, direction, seed)
    single = _strokes(at, direction, seed + 1)
    sheet = np.zeros((2 * TILE, 2 * TILE, 4), np.float32)
    colour = K.hair_colour(look, single, 0.45) * (1 + 0.10 * np.clip(hairs, -1.5, 1.5))[..., None]
    for k in range(LAYERS):
        y, x = (k // 2) * TILE, (k % 2) * TILE
        # Normal score a hair must beat. Soft and half transparent: the tint of the skin below fills in the rest.
        need = np.interp(where, (0, 0.15, 0.5, 1), (3.0, 1.7, 0.75, 0.15)) + 0.35 * k
        sheet[y : y + TILE, x : x + TILE, :3] = colour * (0.85 + 0.12 * k)
        sheet[y : y + TILE, x : x + TILE, 3] = T.smoothstep(-0.7, 1.1, hairs - need) * T.smoothstep(0.08, 0.30, where) * 0.72
    part = _head_part(np.vstack(verts), shells, shells, np.vstack(uvs), bones)
    ob = M.to_object("beard", part, bones)
    ob.data.normals_split_custom_set_from_vertices([tuple(k) for k in np.tile(n, (LAYERS, 1))])
    path = T.save(sheet, S.out("beard"), 80)
    ob.data.materials.append(S.material("beard", path, alpha="BLEND", roughness=0.68, specular=0.3, double=True))
    return ob


# ---------------------------------------------------------------- box braids

def braids(human, bones, skin, spec, seed, avoid, tail):
    """Parted in rows, drawn back over the skull, tied together and hanging loose from there. `tail` is the chain
    the hanging part follows."""
    rng = np.random.default_rng(seed)
    q, v = K.pattern_of(skin), M.coords(skin)
    tree = _tree(skin)
    eye = 0.5 * (human.joint("joint-l-eye") + human.joint("joint-r-eye"))
    middle = eye + [0, -0.075, 0.012]
    tie = tail[0] + [0, 0.004, 0.004]
    keep_off = [_tree(o) for o in avoid]
    scalp = K.regions(q)["scalp"]
    # Roots on a brick pattern of angles around the skull, denser along the hairline.
    roots = []
    back = H.unit(tie - middle)
    for ring, count in ((2.16, 26), (1.72, 19), (1.24, 13), (0.76, 8)):
        for i in range(count):
            a = 2 * np.pi * (i + 0.5 * (ring < 2) + rng.uniform(-0.08, 0.08)) / count
            e1 = np.array([1.0, 0, 0])
            e2 = np.cross(back, e1)
            d = back * np.cos(ring) + (e1 * np.cos(a) + e2 * np.sin(a)) * np.sin(ring)
            for shrink in np.linspace(1, 0.55, 19):
                dd = back * np.cos(ring * shrink) + (e1 * np.cos(a) + e2 * np.sin(a)) * np.sin(ring * shrink)
                hit = tree.ray_cast(Vector(middle + dd * 0.4), Vector(-dd))[0]
                if hit is None:
                    continue
                near = np.argmin(((v - np.array(hit)) ** 2).sum(1))
                if scalp[near] > 0.6:
                    roots.append((dd, ring * shrink))
                    break
            del d
    verts, faces, face_uvs, uvs, weight_s = [], [], [], [], []
    radius = 0.0043
    for index, (d, ring) in enumerate(roots):
        path = []
        steps = max(3, int(ring / 0.26))
        for t in np.linspace(0, 1, steps + 1):
            ang = ring * (1 - t)
            side = H.unit(d - back * (d @ back))
            dd = back * np.cos(ang) + side * np.sin(ang)
            hit = tree.ray_cast(Vector(middle + dd * 0.4), Vector(-dd))[0]
            path.append(np.array(hit) + dd * ((0.0014 if t > 0 else -0.0025) + 0.0030 * t**2 * (1 + index % 3)))
        spread = rng.normal(0, 1, 2) * [0.017, 0.010]
        long = rng.uniform(0.88, 1.06)
        path[-1] = tie + np.array([spread[0] * 0.35, -0.006 + spread[1] * 0.3, rng.normal(0, 0.004)])
        for t in np.linspace(0.08, 1, 9) ** 1.0:
            s = t * 3 * long
            i = min(int(s), 2)
            p = tail[i] + (tail[i + 1] - tail[i]) * (s - i)
            loose = T.smoothstep(0, 0.3, t)
            p = p + np.array([spread[0] * (0.4 + 0.9 * loose), spread[1] * (0.4 + 0.9 * loose) - 0.012 * np.sin(np.pi * min(t * 1.6, 1)), 0])
            p = p + rng.normal(0, 0.0012, 3)
            for k in keep_off:
                hit, n, _, dist = k.find_nearest(Vector(p))
                if dist < 0.05 and (Vector(p) - hit).dot(n) < 0.007:
                    p = np.array(hit + n * 0.007)
            path.append(p)
        path = np.array(path)
        tangent = H.unit(np.gradient(path, axis=0))
        run = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
        base = len(verts)
        sides = 4
        up = H.unit(path - middle)
        for i, p in enumerate(path):
            e1 = H.unit(np.cross(tangent[i], up[i] if i <= steps else np.array([0, -1.0, 0])))
            e2 = np.cross(e1, tangent[i])
            r = radius * (0.35 if i == 0 else 0.8 if i == 1 else 1.0) * (0.45 if i == len(path) - 1 else 1.0)
            for k in range(sides):
                a = 2 * np.pi * (k + 0.5) / sides
                verts.append(p + (e1 * np.cos(a) + e2 * np.sin(a)) * r * 1.15)
            for k in range(sides + 1):
                uvs.append((0.02 + 0.70 * k / sides, 0.01 + run[i] / 0.72))
            weight_s.extend([i > steps] * sides)
        for i in range(len(path) - 1):
            for k in range(sides):
                a, b = base + i * sides + k, base + i * sides + (k + 1) % sides
                faces.append([a, b, b + sides, a + sides])
                u0 = len(uvs) - (len(path) - i) * (sides + 1) + k
                face_uvs.append([u0, u0 + 1, u0 + sides + 2, u0 + sides + 1])
    # Fabric band around the tie.
    base, major = len(verts), 0.021
    rings, tube = 14, 6
    axis = H.unit(tail[1] - tail[0])
    e1 = np.array([1.0, 0, 0])
    e2 = np.cross(axis, e1)
    at = tie + axis * 0.010 + [0, -0.004, 0]
    for i in range(rings + 1):
        a = 2 * np.pi * i / rings
        out = e1 * np.cos(a) + e2 * np.sin(a) * 0.8
        fat = 0.0085 * (1 + 0.22 * np.sin(a * 5))
        for k in range(tube):
            b = 2 * np.pi * k / tube
            verts.append(at + out * major + out * np.cos(b) * fat + axis * np.sin(b) * fat * 1.25)
            weight_s.append(False)
            uvs.append((0.76 + 0.22 * k / tube, 0.05 + 0.9 * i / rings))
    first_uv = len(uvs) - (rings + 1) * tube
    for i in range(rings):
        for k in range(tube - 1):
            f = [i * tube + k, i * tube + k + 1, (i + 1) * tube + k + 1, (i + 1) * tube + k]
            faces.append([base + j for j in f])
            face_uvs.append([first_uv + j for j in f])
        f = [i * tube + tube - 1, i * tube, (i + 1) * tube, (i + 1) * tube + tube - 1]
        faces.append([base + j for j in f])
        face_uvs.append([first_uv + j for j in f])
    part = _head_part(verts, faces, face_uvs, uvs, bones)
    ob = M.to_object("hair", part, bones)
    ob["hanging"] = [int(i) for i in np.nonzero(weight_s)[0]]
    print(f"  {len(roots)} braids", flush=True)

    # One braid on the left of the sheet: three strands crossing, the pattern of a plait.
    n = 1024
    V, U = np.mgrid[0:n, 0:n] / n
    x = U / 0.74
    turns = V * 0.72 / 0.0105
    height = np.zeros((n, n), np.float32)
    shade = np.zeros((n, n), np.float32)
    for wrap in (0.0, 0.5):
        k = ((x + wrap) % 1.0) * 2 - 1
        chevron = turns + np.abs(k) * 0.9 + 0.5 * (k > 0)
        lobe = np.abs(np.sin(np.pi * chevron))
        height = np.where(np.abs(k) < 0.5, lobe**0.6, height)
        shade = np.where(np.abs(k) < 0.5, lobe, shade)
    fibre = S._streaks(n, seed + 3)
    c = np.asarray(spec["hair"]["colour"], np.float32) * (0.5 + 0.65 * shade + 0.09 * fibre)[..., None]
    cloth = U > 0.75
    band = 0.5 + 0.5 * np.sin(V * 260)
    c = np.where(cloth[..., None], np.array([0.60, 0.235, 0.155], np.float32) * (0.85 + 0.15 * band[..., None]), c)
    height = np.where(cloth, band * 0.4, height * 5.0 + fibre * 0.12)
    ao = np.where(cloth, 0.9, 0.35 + 0.65 * shade)
    ob.data.materials.append(_material("hair", c, np.ones((n, n), np.float32), ao, np.where(cloth, 0.85, 0.5), height, 1.0))
    return ob


def build(human, bones, skin, spec, seed, avoid=(), tail=None):
    kind = spec["hair"]["kind"]
    if kind == "asset":
        ob = asset(human, bones, skin, spec["hair"], seed)
        eye = 0.5 * (human.joint("joint-l-eye") + human.joint("joint-r-eye"))
        _round_normals(ob, eye + [0, -0.07, 0.0], 0.35)
        return ob
    if kind == "braids":
        return braids(human, bones, skin, spec, seed, avoid, tail)
    return None
