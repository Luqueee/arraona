"""Skin, eyes, hair and clothes: geometry clean-up and texture sets."""
import os

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from appearance import hands as H
from appearance import jacket as J
from appearance import meshes as M
import mh
from appearance import tex as T

BUILD = os.path.join(mh.CACHE, "build")
PUBLIC = os.path.join(mh.HERE, "..", "..", "public", "textures", "character")
os.makedirs(PUBLIC, exist_ok=True)


def material(name, colour, orm=None, normal=None, alpha=None, roughness=0.7, specular=0.5, double=False):
    """Principled material in the layout the glTF exporter understands."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = not double
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = specular

    def image(path, space):
        n = nt.nodes.new("ShaderNodeTexImage")
        n.image = bpy.data.images.load(path, check_existing=True)
        n.image.colorspace_settings.name = space
        return n

    c = image(colour, "sRGB")
    nt.links.new(c.outputs["Color"], bsdf.inputs["Base Color"])
    if alpha == "MASK":
        cut = nt.nodes.new("ShaderNodeMath")
        cut.operation = "GREATER_THAN"
        cut.inputs[1].default_value = 0.4
        nt.links.new(c.outputs["Alpha"], cut.inputs[0])
        nt.links.new(cut.outputs[0], bsdf.inputs["Alpha"])
    elif alpha == "BLEND":
        nt.links.new(c.outputs["Alpha"], bsdf.inputs["Alpha"])
        m.surface_render_method = "BLENDED"
    if orm:
        o = image(orm, "Non-Color")
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        nt.links.new(o.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs["Green"], bsdf.inputs["Roughness"])
        nt.links.new(sep.outputs["Blue"], bsdf.inputs["Metallic"])
        group = bpy.data.node_groups.get("glTF Material Output") or _occlusion_group()
        g = nt.nodes.new("ShaderNodeGroup")
        g.node_tree = group
        nt.links.new(sep.outputs["Red"], g.inputs["Occlusion"])
    if normal:
        n = image(normal, "Non-Color")
        nm = nt.nodes.new("ShaderNodeNormalMap")
        nt.links.new(n.outputs["Color"], nm.inputs["Color"])
        nt.links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    return m


def _occlusion_group():
    g = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
    g.interface.new_socket("Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
    g.nodes.new("NodeGroupInput")
    return g


def out(name):
    os.makedirs(BUILD, exist_ok=True)
    return os.path.join(BUILD, name + ".webp")


def luma(a):
    return a[..., 0] * 0.3 + a[..., 1] * 0.59 + a[..., 2] * 0.11


def orm(ao, rough):
    ao = np.broadcast_to(ao, rough.shape)
    return np.stack([ao, rough, np.zeros_like(rough)], -1)


def tri_corners(ob):
    """(vertex indices, UVs) of every triangle."""
    me = ob.data
    me.calc_loop_triangles()
    n = len(me.loop_triangles)
    vi, li = np.empty(n * 3, np.int32), np.empty(n * 3, np.int32)
    me.loop_triangles.foreach_get("vertices", vi)
    me.loop_triangles.foreach_get("loops", li)
    uv = np.empty(len(me.loops) * 2, np.float32)
    me.uv_layers.active.data.foreach_get("uv", uv)
    return vi.reshape(-1, 3), uv.reshape(-1, 2)[li].reshape(-1, 3, 2)


def position_map(ob, points, size):
    vi, uv = tri_corners(ob)
    return T.raster(uv, points[vi].astype(np.float32), size)


# ---------------------------------------------------------------- skin

# source rect (u0, v0, u1, v1), rotated by -90 degrees, destination origin, scale
HEAD = ((0.636, 0.145, 0.998, 0.822), True, (0.006, 0.004), 1.45)
THROAT = ((0.2, 0.8, 0.56, 0.98), False, (0.67, 0.55), 0.9)
MOUTH = ((0.754, 0.008, 0.928, 0.1375), False, (0.93, 0.74), 0.38)
RECTS = [MOUTH, HEAD, THROAT]
SKIN_SIZE = 2048


def _to_atlas(uv, rect):
    (u0, v0, u1, v1), turned, (x, y), s = rect
    du, dv = uv[..., 0] - u0, uv[..., 1] - v0
    if turned:
        return np.stack([x + dv * s, y + ((u1 - u0) - du) * s], -1)
    return np.stack([x + du * s, y + dv * s], -1)


def body(human, bones):
    b = human.group("body")
    c = b.centres()
    uvc = np.array([b.uvs[f].mean(0) for f in b.face_uvs])
    sockets = (uvc[:, 0] < 0.16) & (uvc[:, 1] > 0.54) & (uvc[:, 1] < 0.64)
    # The lips never quite touch, so the closed bag of the mouth has to stay behind them.
    keep = (c[:, 2] > 1.435) & (np.abs(c[:, 0]) < 0.11)

    def part(mask, rects):
        p = b.keep_faces(mask & ~sockets)
        uvs, faces = [], []
        for f in p.face_uvs:
            q = p.uvs[f]
            m = q.mean(0)
            rect = next(r for r in rects if r[0][0] <= m[0] <= r[0][2] and r[0][1] <= m[1] <= r[0][3])
            faces.append(list(range(len(uvs), len(uvs) + len(f))))
            uvs.extend(_to_atlas(q, rect))
        return mh.Part(p.verts, p.faces, faces, np.array(uvs), p.weights)

    return M.to_object("skin", part(keep, (MOUTH, HEAD, THROAT)), bones)


def _distance_to(points, normals, other):
    """Gap to the hair; zero for scalp that lies under it, however far the cards stand off."""
    tree = BVHTree.FromObject(other, bpy.context.evaluated_depsgraph_get())
    out = np.ones((len(points), 1))
    for i, (p, n) in enumerate(zip(points, normals)):
        covered = tree.ray_cast(Vector(p), Vector(n), 0.03)[0] is not None
        out[i] = 0 if covered else tree.find_nearest(Vector(p))[3]
    return out


def skin_textures(ob, human, hair):
    n = SKIN_SIZE
    a = T.load(os.path.join(mh.SYSTEM, "skins/young_caucasian_female2/young_lightskinned_female_diffuse2.png"))[..., :3]
    b = T.load(os.path.join(mh.PACKS, "skins01/skins/onlytheghosts_young_eurasian_female/young_eurasian_female_diffuse.png"))[..., :3]
    src = a * 0.55 + b * 0.45
    out_map = np.zeros((n, n, 3), np.float32)
    out_map[:] = src[200, 200]
    for (u0, v0, u1, v1), turned, (x, y), s in RECTS:
        w, h = ((v1 - v0) * s, (u1 - u0) * s) if turned else ((u1 - u0) * s, (v1 - v0) * s)
        x0, y0, x1, y1 = (int(round(k * n)) for k in (x, y, min(x + w, 1), min(y + h, 1)))
        X, Y = np.meshgrid((np.arange(x0, x1) + 0.5) / n, (np.arange(y0, y1) + 0.5) / n)
        if turned:
            u, v = u1 - (Y - y) / s, v0 + (X - x) / s
        else:
            u, v = u0 + (X - x) / s, v0 + (Y - y) / s
        out_map[y0:y1, x0:x1] = T.sample(src, u, v)
    points = M.coords(ob)
    pos, mask = position_map(ob, points, n)
    head_px = mask & (np.abs(pos[..., 0]) < 0.12)
    eye = 0.5 * (human.joint("joint-l-eye") + human.joint("joint-r-eye"))

    # Slightly warmer and darker: a Mediterranean complexion that has seen some sun.
    c = np.clip(out_map, 0.001, 1) ** np.array([1.16, 1.24, 1.3], np.float32)
    c *= np.array([0.965, 0.93, 0.9], np.float32)
    red = T.noise(n, 60, 3)[..., None] * 0.012
    c = c * (1 + T.noise(n, 2.2, 4)[..., None] * 0.012 + T.noise(n, 14, 5)[..., None] * 0.014)
    c = c + red * np.array([1, -0.35, -0.35], np.float32)
    x, y, z = pos[..., 0], pos[..., 1], pos[..., 2]
    # Blood close to the surface on cheeks, nose tip and ears.
    cheeks = np.exp(-(((np.abs(x) - 0.043) / 0.02) ** 2 + ((z - (eye[2] - 0.037)) / 0.017) ** 2)) * (y > 0.07)
    tip = np.exp(-((x / 0.014) ** 2 + ((z - (eye[2] - 0.04)) / 0.013) ** 2)) * (y > 0.14)
    ears = T.smoothstep(0.07, 0.078, np.abs(x)) * (np.abs(z - (eye[2] - 0.02)) < 0.045) * (np.abs(x) < 0.12)
    flush = np.clip(cheeks * 0.8 + tip * 0.6 + ears * 0.4, 0, 1)[..., None]
    c = c * (1 - flush * np.array([-0.015, 0.075, 0.06], np.float32))
    # The photograph is sore around the eyes.
    lids = np.exp(-((((np.abs(x) - 0.031) / 0.026) ** 2 + ((z - eye[2]) / 0.016) ** 2) ** 2)) * (y > 0.07)
    grey = luma(c)[..., None]
    c = c + (grey * np.array([1.13, 0.97, 0.86], np.float32) - c) * (lids * 0.6)[..., None]
    # A few freckles and moles of her own.
    rng = np.random.default_rng(1908)
    for _ in range(60):
        fx, fz = rng.normal(0, 0.034), eye[2] - 0.03 + rng.normal(0, 0.011)
        r, k = rng.uniform(0.0005, 0.0011), rng.uniform(0.03, 0.11)
        c *= 1 - (np.exp(-(((x - fx) / r) ** 2 + ((z - fz) / r) ** 2)) * (y > 0.08) * k)[..., None] * np.array([0.6, 1, 1.1], np.float32)
    for fx, fz, r in ((0.034, eye[2] - 0.05, 0.0008), (-0.05, eye[2] - 0.028, 0.0008)):
        c *= 1 - (np.exp(-(((x - fx) / r) ** 2 + ((z - fz) / r) ** 2)) * (y > 0.06) * 0.42)[..., None]
    # Scalp: painted wherever the hair is close, breaking up into fine strands at the hairline.
    near, _ = position_map(ob, _distance_to(points, M.normals(ob), hair), n)
    streak = T.noise(n, 1.0, 61) * 0.35 + _streaks(n, 62)
    scalp = T.smoothstep(0.0085, 0.0015, near[..., 0] - streak * 0.0011) * head_px * (z > eye[2] - 0.09)
    scalp = np.where((ears > 0.2) & (np.abs(x) > 0.076), 0, scalp)
    scalp = T.blur(scalp.astype(np.float32), 1.3)[..., None]
    c = c * (1 - scalp) + HAIR * 1.02 * (0.85 + 0.15 * T.noise(n, 1.5, 9)[..., None]) * scalp
    x0, y0 = int(MOUTH[2][0] * n) - 6, int(MOUTH[2][1] * n) - 6
    c[y0:, x0:] = c[y0:, x0:] * np.array([0.3, 0.2, 0.2], np.float32)

    ao = T.bake(ob, "AO", 1024, samples=96)[..., 0]
    ao = T.resize(np.clip(ao, 0, 1)[..., None], n)[..., 0]

    # Relief: broad features from the photograph, pores and fine creases from noise.
    lum = luma(out_map)
    detail = np.clip(lum - T.blur(lum, 5), -0.05, 0.05)
    detail = np.where(scalp[..., 0] > 0.3, 0, detail)
    pores = np.clip(T.noise(n, 1.15, 11) - 0.7, 0, 2)
    creases = np.abs(T.noise(n, 3.0, 12))
    lips = _lips(c, x, y, z, eye)
    nose = np.clip(tip + cheeks * 0.6, 0, 1)
    h = detail * 7.0 - pores * (0.1 + 0.13 * nose) * (1 - lips) + np.minimum(creases, 0.35) * 0.18
    lines = np.sin(x / 0.00105 + T.noise(n, 9, 13) * 1.2)
    h = h + lines * 0.16 * lips
    normal = T.height_to_normal(T.blur(h, 0.6), 1.0)

    rough = 0.56 + T.noise(n, 10, 14) * 0.02 + pores * 0.05
    tzone = np.exp(-((x / 0.017) ** 2)) * (y > 0.1) * T.smoothstep(eye[2] - 0.055, eye[2] - 0.03, z)
    rough = rough - 0.11 * tzone - 0.06 * cheeks - 0.17 * lips + 0.2 * scalp[..., 0]
    eyelid = np.exp(-(((np.abs(x) - 0.031) / 0.017) ** 2 + ((z - eye[2]) / 0.009) ** 2)) * (y > 0.08)
    rough = np.clip(rough - 0.05 * eyelid, 0.3, 0.9)
    return dict(
        colour=T.save(c, out("skin"), 90),
        orm=T.save(T.resize(orm(ao, rough), 1024), out("skin_orm"), 85),
        normal=T.save(T.encode(normal), out("skin_normal"), 88),
    )


def hand_textures(ob, frame, tone=(0.80, 0.572, 0.44), palm=None):
    """Skin of the hands, in the complexion of the face."""

    def save(c, ao, rough, normal):
        return dict(
            colour=T.save(c, out("hands"), 88),
            orm=T.save(T.resize(orm(ao, rough), 1024), out("hands_orm"), 82),
            normal=T.save(T.encode(normal), out("hands_normal"), 84),
        )

    tex = H.textures(ob, frame, tone, save, palm)
    return material("hands", tex["colour"], tex["orm"], tex["normal"], specular=0.4)


def _streaks(n, seed):
    """Noise stretched along v, the direction of the hair above the forehead."""
    f = np.fft.fft2(np.random.default_rng(seed).normal(size=(n, n)))
    fy, fx = np.fft.fftfreq(n)[:, None], np.fft.fftfreq(n)[None]
    a = np.fft.ifft2(f * np.exp(-2 * np.pi**2 * ((fx * 0.8) ** 2 + (fy * 9.0) ** 2))).real
    return (a / a.std()).astype(np.float32)


def _lips(c, x, y, z, eye):
    """Mask from how much redder the photograph is around the mouth."""
    red = c[..., 0] - c[..., 1]
    near = (np.abs(x) < 0.031) & (np.abs(z - (eye[2] - 0.069)) < 0.017) & (y > 0.1)
    if not near.any():
        raise RuntimeError("mouth not found in the skin atlas")
    base = np.median(red[near])
    m = T.smoothstep(base + 0.015, base + 0.07, red) * near
    return T.blur(m.astype(np.float32), 2.5)


# ---------------------------------------------------------------- eyes

def eyes(human, bones, colour=None):
    """The clear outer shell of MakeHuman's eye, textured with the inner one: cornea relief, single draw."""
    e = human.fit(os.path.join(mh.SYSTEM, "eyes/high-poly"))
    c = e.centres()
    uvc = np.array([e.uvs[f].mean(0) for f in e.face_uvs])
    shell = uvc[:, 0] > 0.87
    verts = e.verts
    faces, uvs, keep_uv = [], [], []
    for side in (-1, 1):
        mine = np.sign(c[:, 0]) == side
        inner = np.unique(np.concatenate([e.faces[i] for i in np.nonzero(mine & ~shell)[0]]))
        centre = 0.5 * (verts[inner].min(0) + verts[inner].max(0))
        radius = 0.5 * np.ptp(verts[inner][:, 0])
        for i in np.nonzero(mine & shell)[0]:
            if c[i][1] < centre[1] + 0.0015:
                continue
            q = (verts[e.faces[i]] - centre) / radius
            faces.append(e.faces[i])
            keep_uv.append(list(range(len(uvs), len(uvs) + len(q))))
            uvs.extend(np.stack([0.5 - q[:, 0] * 0.5, 0.5 + q[:, 2] * 0.5], -1))
    head = bones.index("head")
    w = np.zeros((len(verts), len(bones)))
    w[:, head] = 1
    part = mh.Part(verts, faces, keep_uv, np.array(uvs), w).keep_faces(np.ones(len(faces), bool))
    ob = M.to_object("eyes", part, bones)

    src = T.load(os.path.join(mh.SYSTEM, "eyes/materials/brownlight_eye.png"))[..., :3]
    n = 512
    g = (np.arange(n) + 0.5) / n * 2 - 1
    X, Y = np.meshgrid(g, g)
    r = np.hypot(X, Y)
    # Lower-left eyeball of the sheet.
    tex = T.sample(src, 0.293 + X * 0.262, 0.293 + Y * 0.262)
    iris_r = 0.425
    white = T.smoothstep(iris_r - 0.012, iris_r + 0.03, r)[..., None]
    l = luma(tex)[..., None]
    if colour:
        tex = np.where(white < 0.5, np.asarray(colour, np.float32) * (l / l[(r > 0.2) & (r < 0.38)].mean()) ** 0.8, tex)
    else:
        tex = np.where(white < 0.5, tex * np.array([0.86, 0.68, 0.52], np.float32), tex)
    iris = tex * (0.85 + 0.5 * T.smoothstep(0.1, 0.36, r)[..., None])
    limbus = np.exp(-(((r - iris_r) / 0.04) ** 2))[..., None]
    sclera = tex * 0.55 + l * 0.45
    sclera = sclera * np.array([1.08, 1.05, 1.03], np.float32) * (0.84 if colour else 1.0) * (1 - 0.45 * T.smoothstep(0.6, 1.0, r))[..., None]
    col = (iris * (1 - white) + sclera * white) * (1 - 0.55 * limbus)
    # Contact shade of the upper lid.
    col = col * (1 - 0.28 * T.smoothstep(0.15, 0.7, Y))[..., None]
    path = T.save(col, out("eye"), 90)
    ob.data.materials.append(material("eye", path, roughness=0.08))
    return ob


# ---------------------------------------------------------------- hair

HAIR = np.array([0.205, 0.13, 0.086], np.float32)


def hair(human, bones, skin):
    p = human.fit(os.path.join(mh.SYSTEM, "hair/ponytail01"))
    head = bones.index("head")
    w = np.zeros((len(p.verts), len(bones)))
    w[:, head] = 1
    p.weights = w
    # Lower hairline than the asset's: the front slides down over the forehead.
    eye = 0.5 * (human.joint("joint-l-eye") + human.joint("joint-r-eye"))
    v = p.verts
    front = T.smoothstep(0.02, 0.10, v[:, 1]) * T.smoothstep(eye[2] + 0.035, eye[2] + 0.06, v[:, 2])
    lift = v[:, 1:] - np.array([eye[1] - 0.075, eye[2] + 0.02])
    tangent = np.stack([lift[:, 1], -lift[:, 0]], 1) / np.linalg.norm(lift, axis=1, keepdims=True)
    v[:, 1:] += tangent * (front * 0.012)[:, None]
    ob = M.to_object("hair", p, bones)
    tree = BVHTree.FromObject(skin, bpy.context.evaluated_depsgraph_get())
    # The nape of the cap stands off the neck: press it against the skin.
    piece = p.pieces()
    cap = max(set(piece), key=lambda k: (piece == k).sum() if v[np.unique(np.concatenate([p.faces[i] for i in np.nonzero(piece == k)[0]])), 2].min() > 1.48 else 0)
    for i in np.unique(np.concatenate([p.faces[i] for i in np.nonzero(piece == cap)[0]])):
        w = T.smoothstep(eye[2] + 0.02, eye[2] - 0.055, v[i, 2]) * T.smoothstep(0.02, -0.01, v[i, 1])
        hit, normal, _, _ = tree.find_nearest(Vector(v[i]))
        v[i] += (np.array(hit + normal * 0.0025) - v[i]) * w * 0.9
    M.set_coords(ob, J.push_out(v, tree, np.full(len(v), 0.0015)))
    a = T.load(os.path.join(mh.SYSTEM, "hair/ponytail01/ponytail01_diffuse.png"))
    n = 1024
    a = T.resize(a, n)
    l, alpha = luma(a), a[..., 3]
    # Strand values continue past the cut-outs, or every card would get a dark, embossed rim.
    l = T.dilate(l, alpha > 0.75, 24)
    # The sheet fades from dark roots to blond ends: keep strand contrast, drop the fade.
    solid = (T.dilate(np.ones_like(l) * (alpha > 0.75), alpha > 0.75, 24) > 0).astype(np.float32)
    base = T.blur(l * solid, 14) / np.maximum(T.blur(solid, 14), 0.02)
    strand = np.clip(l / np.maximum(base, 0.03), 0.62, 1.8)
    tone = 0.62 + 0.38 * np.clip(base / 0.4, 0, 1.3)
    c = HAIR * (strand * tone)[..., None]
    sun = np.clip(base - 0.35, 0, 0.4)[..., None]
    c = c * (1 + sun * np.array([0.9, 0.65, 0.4], np.float32))
    c = np.where((solid == 0)[..., None], HAIR * 0.7, c)
    # Mip-mapped cards thin out; push alpha up so that the silhouette survives at distance.
    alpha = np.clip(alpha * 1.25, 0, 1)
    h = np.clip(strand - 1, -0.6, 0.6)
    normal = T.height_to_normal(T.blur(h.astype(np.float32), 0.7), 1.1)
    ao = np.clip(0.6 + 0.6 * np.clip(base / 0.35, 0, 1), 0, 1)
    rough = np.clip(0.5 - 0.1 * (strand - 1), 0.38, 0.65)
    T.save(strand_direction(l, alpha), os.path.join(PUBLIC, "hair_direction.webp"), 90)
    ob.data.materials.append(
        material(
            "hair",
            T.save(np.dstack([c, alpha]), out("hair"), 88),
            T.save(T.resize(orm(ao, rough), 512), out("hair_orm"), 80),
            T.save(T.encode(normal), out("hair_normal"), 82),
            alpha="MASK",
            double=True,
        )
    )
    return ob


def strand_direction(l, alpha):
    """Anisotropy map: strand direction from the structure tensor in RG, strength in B."""
    l = T.blur(np.where(alpha > 0.3, l, 0.1), 0.8)
    gx = (np.roll(l, -1, 1) - np.roll(l, 1, 1)) * (alpha > 0.5)
    gy = (np.roll(l, -1, 0) - np.roll(l, 1, 0)) * (alpha > 0.5)
    a, b, c = (T.blur(k, 7) for k in (gx * gx, gx * gy, gy * gy))
    across = 0.5 * np.arctan2(2 * b, a - c)
    # glTF's v runs down the image, hence the sign of the second component.
    d = np.stack([-np.sin(across), -np.cos(across)], -1)
    coherence = np.hypot(a - c, 2 * b) / np.maximum(a + c, 1e-9)
    return T.resize(np.dstack([d * 0.5 + 0.5, np.clip(coherence, 0, 1)]), 512)


def weaves():
    """Tiling thread relief: a plain weave for the jacket and a twill for the denim."""
    n, threads = 256, 16
    y, x = np.mgrid[0:n, 0:n] / n * threads
    wobble = T.noise(n, 6, 51) * 0.09
    fibre = T.noise(n, 0.7, 52) * 0.05
    for name, period, step in (("weave", 2, 1), ("twill", 4, 1)):
        warp, weft = np.abs(np.sin(np.pi * (x + wobble))) ** 0.7, np.abs(np.sin(np.pi * (y + wobble))) ** 0.7
        over = (np.floor(x) + step * np.floor(y)) % period < period / 2
        h = np.where(over, warp * (0.55 + 0.45 * weft), weft * (0.55 + 0.45 * warp) * 0.8) + fibre
        T.save(T.encode(T.height_to_normal(T.blur(h.astype(np.float32), 0.8), 3.2)), os.path.join(PUBLIC, name + ".webp"), 88)


def metres_per_uv(ob):
    """Median garment length covered by one unit of UV."""
    vi, uv = tri_corners(ob)
    v = M.coords(ob)[vi]
    e, u = np.linalg.norm(v[:, 1] - v[:, 0], axis=1), np.linalg.norm(uv[:, 1] - uv[:, 0], axis=1)
    return float(np.median(e / np.maximum(u, 1e-6)))


def fringe(human, bones, brow_style="eyebrow005", colour=(0.17, 0.115, 0.085), strength=0.8):
    """Eyebrows and eyelashes share one 1024 x 512 sheet."""
    lash = human.fit(os.path.join(mh.SYSTEM, "eyelashes/eyelashes01"))
    brow = human.fit(os.path.join(mh.SYSTEM, "eyebrows", brow_style))
    lash.uvs = lash.uvs * [0.5, 1]
    brow.uvs = brow.uvs * [0.5, 1] + [0.5, 0]
    brow.verts = brow.verts + [0, 0.0006, 0]
    head = bones.index("head")
    obs = []
    for p in (lash, brow):
        p.weights = np.zeros((len(p.verts), len(bones)))
        p.weights[:, head] = 1
        obs.append(M.to_object("fringe", p, bones))
    M.activate(obs[0])
    obs[1].select_set(True)
    bpy.ops.object.join()
    a = T.load(os.path.join(mh.SYSTEM, "eyelashes/eyelashes01/eyelashes01.png"))[..., 3]
    b = T.load(os.path.join(mh.SYSTEM, "eyebrows", brow_style, brow_style + ".png"))[..., 3]
    alpha = np.hstack([a * 0.85, b * strength])
    c = np.zeros(alpha.shape + (4,), np.float32)
    c[:, :512, :3] = (0.055, 0.04, 0.035)
    c[:, 512:, :3] = colour
    c[..., 3] = alpha
    obs[0].data.materials.append(material("fringe", T.save(c, out("fringe"), 90), alpha="BLEND", double=True))
    return obs[0]


# ---------------------------------------------------------------- clothes

def jeans_textures(ob):
    folder = os.path.join(mh.SYSTEM, "clothes/female_casualsuit01/female_casualsuit01_")
    n = 1024
    src = T.resize(T.load(folder + "diffuse.png")[..., :3], n)
    l = luma(src)
    # Leather patch: replace by the denim next to it, it carries someone else's label.
    v, u = np.mgrid[0:n, 0:n] / n
    patch = (u > 0.475) & (u < 0.56) & (v > 0.515) & (v < 0.565)
    warm = (src[..., 0] > src[..., 2] + 0.02) & patch
    warm = T.blur(warm.astype(np.float32), 3) > 0.15
    l = np.where(warm, 0.3 + 0.02 * T.noise(n, 1, 21), l)
    wash = T.blur(l, 18)
    fine = l - wash
    tone = 0.72 + (wash - 0.35) * 0.55 + fine * 1.7
    c = np.array([0.16, 0.2, 0.285], np.float32) * np.clip(tone, 0.3, 1.7)[..., None]
    pale = np.clip(wash - 0.42, 0, 0.3)[..., None]
    c = c + pale * np.array([0.16, 0.18, 0.2], np.float32)
    stitch = (src[..., 0] > src[..., 2] + 0.06) & ~warm
    c = np.where(stitch[..., None], c * 0.6 + np.array([0.3, 0.19, 0.08], np.float32) * 0.5, c)
    c *= 1 + T.noise(n, 0.7, 22)[..., None] * 0.05
    asset_ao = T.resize(T.load(folder + "ao.png")[..., :3], n)[..., 0]
    ao = np.clip(T.bake(ob, "AO", n, samples=64)[..., 0], 0, 1) * (0.4 + 0.6 * asset_ao)
    nrm = T.decode(T.resize(T.load(folder + "normal.png"), n))
    nrm = T.combine_normals(nrm, T.height_to_normal(T.blur(fine, 0.6), 5.0))
    rough = np.clip(0.86 - fine * 0.5, 0.7, 0.98)
    return material(
        "jeans",
        T.save(c, out("jeans"), 86),
        T.save(orm(ao, rough), out("jeans_orm"), 78),
        T.save(T.encode(nrm), out("jeans_normal"), 84),
    )


def _stroke(u, v, points, width):
    """Soft line through UV points."""
    out = np.zeros(u.shape, np.float32)
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        dx, dy = x1 - x0, y1 - y0
        t = np.clip(((u - x0) * dx + (v - y0) * dy) / (dx * dx + dy * dy), 0, 1)
        out = np.maximum(out, np.exp(-(((u - x0 - t * dx) ** 2 + (v - y0 - t * dy) ** 2) / width**2)))
    return out


def shoes_textures(ob):
    """A plain white leather trainer. Of the source only the layout, the tongue and the laces remain."""
    n = 1024
    src = T.load(os.path.join(mh.SYSTEM, "clothes/shoes05/shoes05_diffuse.png"))[..., :3]
    l = luma(T.resize(src, n))
    v, u = np.mgrid[0:n, 0:n] / n
    # The bars on the sides of the original recall a real brand: the leather runs over them in one piece.
    whole = l.copy()
    for ring in (
        [(0.175, 0.44), (0.24, 0.26), (0.41, 0.26), (0.40, 0.50), (0.215, 0.50)],
        [(0.58, 0.26), (0.77, 0.26), (0.835, 0.44), (0.82, 0.50), (0.60, 0.50)],
    ):
        inside = np.ones((n, n), bool)
        for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
            inside &= (x1 - x0) * (v - y0) - (y1 - y0) * (u - x0) >= 0
        whole[inside] = 0.8
    leather = T.smoothstep(0.38, 0.5, T.blur(whole, 9)) * (v < 0.72)
    sole = (v > 0.72) & (u > 0.24)
    lining = (v > 0.505) & (v < 0.91) & ~sole & (u > 0.2) & (u < 0.77)

    laces = T.smoothstep(0, 0.012, u - 0.375) * T.smoothstep(0, 0.012, 0.60 - u) * T.smoothstep(0, 0.012, v - 0.235) * T.smoothstep(0, 0.012, 0.455 - v)
    # Six flat bars across the tongue, with their eyelets.
    rung = (v - 0.25) / 0.036
    bar = T.smoothstep(0.30, 0.22, np.abs(rung - np.floor(rung) - 0.5)) * laces * T.smoothstep(0.088, 0.080, np.abs(u - 0.487 + 0.006 * np.sin(np.floor(rung) * 2.1)))
    weave = 0.5 + 0.5 * np.sin(u * 900) * np.sin((v + u * 0.3) * 1100)
    eyelet = np.exp(-(((np.abs(u - 0.487) - 0.094) / 0.0052) ** 2 + ((rung - np.floor(rung) - 0.5) * 0.036 / 0.0052) ** 2) ** 2) * (v > 0.25) * (v < 0.47)

    seams = np.zeros((n, n), np.float32)
    for line in (
        [(0.27, 0.27), (0.33, 0.225), (0.385, 0.16), (0.487, 0.135), (0.59, 0.16), (0.645, 0.225), (0.71, 0.27)],
        [(0.375, 0.50), (0.365, 0.40), (0.372, 0.29), (0.42, 0.222), (0.487, 0.208), (0.555, 0.222), (0.60, 0.29), (0.61, 0.40), (0.60, 0.50)],
        [(0.205, 0.47), (0.27, 0.40), (0.30, 0.30)],
        [(0.815, 0.47), (0.74, 0.40), (0.69, 0.30)],
    ):
        seams = np.maximum(seams, _stroke(u, v, line, 0.0022))
    stitches = seams * (0.5 + 0.5 * np.sign(np.sin((u + v) * 700)))
    grain = T.noise(n, 1.3, 31) * 0.5 + T.noise(n, 3.2, 34) * 0.5

    white, grey, rubber = (np.array(k, np.float32) for k in ((0.80, 0.785, 0.75), (0.40, 0.41, 0.425), (0.17, 0.17, 0.175)))
    c = grey + (white - grey) * leather[..., None]
    c = np.where(lining[..., None], np.array([0.30, 0.31, 0.33], np.float32) * (1 + 0.05 * T.noise(n, 1.0, 35)[..., None]), c)
    c = np.where(sole[..., None], rubber, c)
    c = c * (1 - (0.30 * seams - 0.10 * stitches)[..., None])
    c = c + (np.array([0.70, 0.69, 0.665], np.float32) * (0.9 + 0.1 * weave[..., None]) - c) * (laces * 0.75)[..., None]
    c = c + (np.array([0.86, 0.85, 0.82], np.float32) * (0.93 + 0.07 * weave[..., None]) - c) * bar[..., None]
    c = c * (1 - 0.72 * eyelet[..., None])
    # Wear: a little grey towards the sole and over the bending line of the toes.
    edge = leather * (1 - T.smoothstep(0.6, 1.0, T.blur(leather, 22)))
    bend = _stroke(u, v, [(0.30, 0.20), (0.487, 0.175), (0.68, 0.20)], 0.03) * leather
    worn = np.clip(edge * 0.55 + bend * 0.10 + 0.05 * T.noise(n, 45, 32), 0, 0.5)
    c = c * (1 - worn[..., None] * np.array([0.22, 0.25, 0.30], np.float32))

    creases = np.minimum(np.abs(T.noise(n, 5, 36)), 0.4) * bend
    height = grain * 0.05 - seams * 0.9 + stitches * 0.5 + bar * 1.6 + bar * weave * 0.12 - laces * 0.5 - eyelet * 1.2 + creases * 1.2
    grooves = np.maximum(np.sin(u * 150 + 2.0 * np.sin(v * 40)), 0) ** 0.5
    height = np.where(sole, grooves * 2.0, np.where(lining, T.noise(n, 1.0, 35) * 0.2, height))
    ao = np.clip(T.bake(ob, "AO", 512, samples=64)[..., :1], 0, 1)
    ao = T.resize(ao, n)[..., 0]
    nrm = T.height_to_normal(T.blur(height, 0.8), 1.0)
    rough = np.where(sole | lining, 0.88, 0.50 + 0.2 * (1 - leather) + 0.3 * bar + 0.2 * laces + 0.03 * T.noise(n, 5, 33))
    return material(
        "shoes",
        T.save(np.clip(c, 0, 0.93), out("shoes"), 88),
        T.save(T.resize(orm(ao, np.clip(rough, 0.4, 0.95)), 512), out("shoes_orm"), 80),
        T.save(T.encode(nrm), out("shoes_normal"), 84),
    )


MUSTARD = np.array([0.73, 0.545, 0.16], np.float32)


def jacket_textures(ob, high, human):
    n = 1024
    rest = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.attributes["rest"].data.foreach_get("vector", rest)
    region = np.empty(len(ob.data.polygons), np.int32)
    ob.data.attributes["region"].data.foreach_get("value", region)
    vi, uv = tri_corners(ob)
    tri_poly = np.empty(len(ob.data.loop_triangles), np.int32)
    ob.data.loop_triangles.foreach_get("polygon_index", tri_poly)
    reg = np.repeat(region[tri_poly][:, None, None], 3, 1).astype(np.float32)
    at = np.concatenate([rest.reshape(-1, 3)[vi], reg], 2)
    pos, _ = T.raster(uv, at, n, margin=8)
    # Slivers no texel centre falls into would otherwise sit at the origin, right on the zip.
    pos[~pos.any(-1)] = (9, 9, 9, 1)
    x, y, z, reg = (pos[..., i] for i in range(4))
    reg = np.round(reg).astype(int)
    torso, sleeve, neck = reg <= 1, (reg == 2) | (reg == 3), reg == 4
    front = (reg == 0) | (neck & (y > 0.03))
    P = np.stack([x, y, z], -1)

    seam = np.full((n, n), 1.0, np.float32)  # distance to the nearest stitched seam

    def add(d, where):
        np.minimum(seam, np.where(where, np.abs(d), 1), out=seam)

    cuff = np.full((n, n), 1.0, np.float32)
    for s in "lr":
        sh, el, wr = (human.joint(f"joint-{s}-{k}") for k in ("shoulder", "elbow", "hand"))
        side = np.sign(x) == np.sign(sh[0])
        o, nn = J.armhole(sh, el)
        add((P - o) @ nn, side & (torso | sleeve) & (z > 1.24) & (np.abs(x) < 0.26))
        axis = (wr - el) / np.linalg.norm(wr - el)
        end = (wr - P) @ axis + 0.004
        cuff = np.where(side & sleeve & (np.abs(x) > 0.3), end, cuff)
    add(y - J.side_line(z), torso & (np.abs(x) > 0.08) & (z < 1.33))
    add(z - 1.375, (reg == 1))
    add(z - 1.375 - (np.abs(x) - 0.05) * 0.25, (reg == 0) & (np.abs(x) > 0.02))
    band = z - J.HEM
    add(band - 0.026, torso)
    add(cuff - 0.03, sleeve)
    stitch = np.abs(seam - 0.0032)
    zip_w = np.where(front & (np.abs(x) < 0.03), np.abs(x), 1)
    # Slanted hand pockets and a small chest pocket, all closed by covered zips.
    pocket = np.full((n, n), 1.0, np.float32)
    for sx in (-1, 1):
        a, b = np.array([sx * 0.125, 1.045]), np.array([sx * 0.092, 0.93])
        pocket = np.where(reg == 0, np.minimum(pocket, _segment(x, z, a, b)), pocket)
    pocket = np.where(reg == 0, np.minimum(pocket, _segment(x, z, np.array([-0.052, 1.318]), np.array([-0.108, 1.332]))), pocket)

    folds = T.decode(T.bake(ob, "NORMAL", n, high=high))
    # Rays that hit the wrong layer in the armpit come back facing inwards: take the surroundings instead.
    good = T.blur((folds[..., 2] < 0.25).astype(np.float32), 1.5) < 0.05
    folds = np.where(good[..., None], folds, T.dilate(folds * good[..., None], good, 40))
    folds[~folds.any(-1)] = (0, 0, 1)
    ao = np.clip(T.bake(ob, "AO", n, samples=96)[..., 0], 0, 1)

    h = np.zeros((n, n), np.float32)
    px = 1.0 / 0.0011  # texels per metre, roughly
    h -= np.exp(-((seam / 0.0011) ** 2)) * 0.9
    h += np.exp(-(((seam - 0.004) / 0.003) ** 2)) * 0.5
    along = (x + y + z) * px
    dots = 0.5 + 0.5 * np.sin(along * 1.6)
    h -= np.exp(-((stitch / 0.0008) ** 2)) * dots * 0.6
    placket = T.smoothstep(0.0125, 0.011, zip_w)
    h += placket * 0.9
    teeth = T.smoothstep(0.0034, 0.0026, zip_w)
    h += teeth * (0.4 + 0.6 * np.sign(np.sin(z / 0.0021)))
    pz = T.smoothstep(0.003, 0.002, pocket)
    h += T.smoothstep(0.009, 0.007, pocket) * 0.6 - pz * 0.7
    nrm = T.combine_normals(folds, T.height_to_normal(T.blur(h, 0.7), 0.8))

    c = np.ones((n, n, 1), np.float32) * MUSTARD
    c = c * (1 + 0.035 * T.noise(n, 40, 41) + 0.018 * T.noise(n, 1.0, 42))[..., None]
    wear = np.exp(-((seam / 0.004) ** 2)) * 0.07 + np.exp(-((stitch / 0.0009) ** 2)) * dots * 0.16
    c = c * (1 - wear[..., None])
    trim = np.array([0.155, 0.15, 0.145], np.float32)
    c = c * (1 - teeth[..., None]) + trim * teeth[..., None]
    c = c * (1 - pz[..., None]) + trim * pz[..., None]
    grime = T.smoothstep(0.035, 0.0, np.minimum(cuff, band + ~torso)) * 0.07
    c = c * (1 - grime[..., None])
    rough = 0.62 + 0.03 * T.noise(n, 12, 43) + 0.08 * np.exp(-((seam / 0.003) ** 2))
    rough = np.where(teeth > 0.5, 0.38, rough)
    return material(
        "jacket",
        T.save(c, out("jacket"), 88),
        T.save(orm(ao, np.clip(rough, 0.3, 0.95)), out("jacket_orm"), 80),
        T.save(T.encode(nrm), out("jacket_normal"), 90),
        double=True,
    )


def _segment(x, z, a, b):
    d = b - a
    t = np.clip(((x - a[0]) * d[0] + (z - a[1]) * d[1]) / (d @ d), 0, 1)
    return np.hypot(x - a[0] - t * d[0], z - a[1] - t * d[1])
