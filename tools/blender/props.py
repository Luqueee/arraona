"""Source of every tree and street-furniture asset.

  Blender --background --factory-startup --python tools/blender/props.py [-- tree-textures|furniture-textures|trees|furniture ...]

Writes public/models/props_trees.glb, public/models/props_furniture.glb and public/textures/props/*.webp.

Geometry is built in the game's own frame (metres, Y up, models face -Z) as numpy arrays; Blender supplies bevels,
triangulation and the renders behind the leaf, sign and billboard textures.

Vertex layout (GLB):
  trees      POSITION, NORMAL, TEXCOORD_0, _DATA  u8x4 = texture layer, occlusion, flutter, bend
  furniture  POSITION, NORMAL, TEXCOORD_0, _TINT  u8x4 = sRGB tint, variant-tint mask
                                           _KIND  u8x4 = texture layer, glow code, only-in-variant + 1, -
                                           _SURF  u8x4 = roughness, metalness, occlusion, -
"""

import json
import math
import os
import struct
import subprocess
import sys
import zipfile

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector, kdtree
from mathutils.geometry import tessellate_polygon

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
CACHE = os.path.join(ROOT, "data/cache/props")
# Set PROPS_OUT to try things without touching the game.
OUT = os.environ.get("PROPS_OUT", os.path.join(ROOT, "public"))
TEXTURES = os.path.join(OUT, "textures/props")
MODELS = os.path.join(OUT, "models")
SIZE = 1024
NORMAL_SIZE = 512

# Texture array layers, mirrored in apps/web/src/app/world/props/textures.ts
BARK_PLANE, BARK_HACKBERRY, BARK_PINE, BARK_PALM, BARK_CYPRESS = range(5)
LEAF_PLANE, LEAF_HACKBERRY, LEAF_GENERIC, LEAF_PINE, LEAF_PALM, LEAF_CYPRESS = range(5, 11)
TREE_LAYERS = 11
PAINT, IRON, STEEL, WOOD, STONE, PLASTIC, SIGNS, FABRIC, SOIL, SHRUB, PRINT = range(11)

TAU = math.tau


def srgb(hexa):
    return tuple(int(hexa[i : i + 2], 16) / 255 for i in (1, 3, 5))


def to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


# ------------------------------------------------------------------ images


def load_image(path, width, height):
    img = bpy.data.images.load(path, check_existing=False)
    img.colorspace_settings.name = "Non-Color"
    if tuple(img.size) != (width, height):
        img.scale(width, height)
    px = np.empty(width * height * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(height, width, 4)[::-1].copy()  # row 0 = top


def save_image(path, rgb, quality):
    """rgb: float array, row 0 = top. Always opaque: lossy WebP would discard colour under transparent pixels."""
    h, w = rgb.shape[:2]
    img = bpy.data.images.new("out", w, h, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    px = np.ones((h, w, 4), dtype=np.float32)
    px[..., :3] = np.clip(rgb[::-1], 0, 1)
    img.pixels.foreach_set(px.ravel())
    os.makedirs(os.path.dirname(path), exist_ok=True)
    img.file_format = "WEBP"
    img.save(filepath=path, quality=quality)
    bpy.data.images.remove(img)


def polyhaven(name):
    out = []
    for suffix, key in (("diff", "Diffuse"), ("nor", "nor_gl")):
        path = os.path.join(CACHE, f"{name}_{suffix}.jpg")
        if not os.path.exists(path):
            os.makedirs(CACHE, exist_ok=True)
            files = json.loads(subprocess.check_output(["curl", "-sfL", f"https://api.polyhaven.com/files/{name}"]))
            subprocess.check_call(["curl", "-sfL", "-o", path, files[key]["1k"]["jpg"]["url"]])
        out.append(path)
    return load_image(out[0], SIZE, SIZE)[..., :3], load_image(out[1], NORMAL_SIZE, NORMAL_SIZE)[..., :3]


def ambientcg(name):
    """Path prefix of the 1K maps of an ambientCG asset (CC0), downloading them once."""
    folder = os.path.join(CACHE, name)
    prefix = os.path.join(folder, f"{name}_1K-JPG")
    if not os.path.exists(f"{prefix}_Color.jpg"):
        os.makedirs(folder, exist_ok=True)
        archive = f"{prefix}.zip"
        subprocess.check_call(["curl", "-sfL", "-o", archive, f"https://ambientcg.com/get?file={name}_1K-JPG.zip"])
        with zipfile.ZipFile(archive) as contents:
            contents.extractall(folder)
    return prefix


def tile_noise(rng, size, freq, beta=1.6, stretch=(1, 1)):
    """Seamless noise in 0..1. freq: lowest frequency in cycles per tile; beta: spectral slope."""
    fy = np.fft.fftfreq(size)[:, None] * size * stretch[1]
    fx = np.fft.rfftfreq(size)[None, :] * size * stretch[0]
    f = np.hypot(fx, fy)
    amp = np.where(f >= freq, np.maximum(f, 1e-6) ** -beta, 0)
    n = np.fft.irfft2(np.fft.rfft2(rng.standard_normal((size, size))) * amp, s=(size, size))
    n = (n - n.mean()) / n.std()
    return np.clip(n * 0.2 + 0.5, 0, 1)


def height_normal(height, strength):
    dx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) * strength
    dy = (np.roll(height, -1, 0) - np.roll(height, 1, 0)) * strength
    n = unit(np.stack([-dx, dy, np.ones_like(dx)], -1))
    return n * 0.5 + 0.5


def halve(img):
    return (img[0::2, 0::2] + img[1::2, 0::2] + img[0::2, 1::2] + img[1::2, 1::2]) / 4


def bleed(color, alpha):
    """Fill transparent texels with nearby colour so mip levels do not darken towards the edges."""
    levels = [(color * alpha[..., None], alpha)]
    while levels[-1][1].shape[0] > 1:
        c, a = levels[-1]
        levels.append((halve(c), halve(a)))
    c, a = levels[-1]
    fill = c / max(a.max(), 1e-6)
    for c, a in reversed(levels[:-1]):
        up = fill.repeat(2, 0).repeat(2, 1)
        w = np.clip(a * 4, 0, 1)[..., None]
        fill = (c / np.maximum(a, 1e-4)[..., None]) * w + up * (1 - w)
    keep = np.clip(alpha * 1.5, 0, 1)[..., None]
    return color * keep + fill * (1 - keep)


# ------------------------------------------------------------------ flat scenes rendered to textures


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.device = "CPU"
    s.cycles.samples = 48
    s.cycles.use_denoising = False
    s.cycles.transparent_max_bounces = 64
    s.cycles.max_bounces = 0
    s.cycles.pixel_filter_type = "BOX"
    s.cycles.filter_width = 1.0
    s.render.film_transparent = True
    s.render.image_settings.file_format = "PNG"
    s.render.image_settings.color_mode = "RGBA"
    s.render.image_settings.color_depth = "16"
    s.world = bpy.data.worlds.new("w")
    return s


def emission_material(name, kind, image=None, ao=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    out = t.nodes.new("ShaderNodeOutputMaterial")
    em = t.nodes.new("ShaderNodeEmission")
    surface = em.outputs[0]
    if kind == "geometry_normal":
        src = t.nodes.new("ShaderNodeNewGeometry").outputs["Normal"]
    else:
        attr = t.nodes.new("ShaderNodeAttribute")
        attr.attribute_name = "bent" if kind == "bent_normal" else "Col"
        src = attr.outputs["Vector" if kind == "bent_normal" else "Color"]
    if kind.endswith("normal"):
        ma = t.nodes.new("ShaderNodeVectorMath")
        ma.operation = "MULTIPLY_ADD"
        ma.inputs[1].default_value = (0.5, 0.5, 0.5)
        ma.inputs[2].default_value = (0.5, 0.5, 0.5)
        t.links.new(src, ma.inputs[0])
        src = ma.outputs[0]
    if image is not None:
        tex = t.nodes.new("ShaderNodeTexImage")
        tex.image = image
        if kind == "color":
            mul = t.nodes.new("ShaderNodeVectorMath")
            mul.operation = "MULTIPLY"
            t.links.new(src, mul.inputs[0])
            t.links.new(tex.outputs["Color"], mul.inputs[1])
            src = mul.outputs[0]
        cut = t.nodes.new("ShaderNodeMath")
        cut.operation = "GREATER_THAN"
        cut.inputs[1].default_value = 0.4
        t.links.new(tex.outputs["Alpha"], cut.inputs[0])
        clear = t.nodes.new("ShaderNodeBsdfTransparent")
        mix = t.nodes.new("ShaderNodeMixShader")
        t.links.new(cut.outputs[0], mix.inputs[0])
        t.links.new(clear.outputs[0], mix.inputs[1])
        t.links.new(em.outputs[0], mix.inputs[2])
        surface = mix.outputs[0]
    if ao > 0 and kind == "color":
        occ = t.nodes.new("ShaderNodeAmbientOcclusion")
        occ.samples = 8
        occ.inputs["Distance"].default_value = ao
        ramp = t.nodes.new("ShaderNodeMapRange")
        ramp.inputs["To Min"].default_value = 0.12
        t.links.new(occ.outputs["AO"], ramp.inputs["Value"])
        scale = t.nodes.new("ShaderNodeVectorMath")
        scale.operation = "SCALE"
        t.links.new(src, scale.inputs[0])
        t.links.new(ramp.outputs[0], scale.inputs["Scale"])
        src = scale.outputs[0]
    t.links.new(src, em.inputs["Color"])
    t.links.new(surface, out.inputs["Surface"])
    return m


def ortho_camera(scene, center, size, rotation):
    cam = bpy.data.cameras.new("cam")
    cam.type = "ORTHO"
    cam.ortho_scale = size
    cam.clip_start = 0.01
    cam.clip_end = 200
    ob = bpy.data.objects.new("cam", cam)
    ob.matrix_world = Matrix.Translation(center) @ rotation.to_4x4()
    scene.collection.objects.link(ob)
    scene.camera = ob
    return ob


def render(scene, width, height, raw):
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.view_settings.view_transform = "Raw" if raw else "Standard"
    path = os.path.join(bpy.app.tempdir, "bake.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    return load_image(path, width, height)


class Flat:
    """2D artwork: coloured meshes seen from +Z in a square of `extent` units with its origin bottom left."""

    def __init__(self, extent=2.0):
        self.scene = reset_scene()
        self.extent = extent

    def mesh(self, verts, faces, color, matrix=None):
        """color: linear rgb, or one per vertex."""
        me = bpy.data.meshes.new("m")
        me.from_pydata([tuple(v) for v in verts], [], [tuple(int(i) for i in f) for f in faces])
        color = np.broadcast_to(np.asarray(color, dtype=np.float32), (len(verts), 3))
        attr = me.color_attributes.new("Col", "FLOAT_COLOR", "POINT")
        attr.data.foreach_set("color", np.concatenate([color, np.ones((len(verts), 1), np.float32)], 1).ravel())
        me.shade_smooth()
        ob = bpy.data.objects.new("m", me)
        if matrix is not None:
            ob.matrix_world = matrix
        self.scene.collection.objects.link(ob)
        return ob

    def polygon(self, points, color, z=0.0, holes=()):
        rings = [[Vector((x, y, 0)) for x, y in ring] for ring in (points, *holes)]
        flat = [p for ring in rings for p in ring]
        self.mesh([(p.x, p.y, z) for p in flat], tessellate_polygon(rings), to_linear(srgb(color)))

    def rect(self, x0, y0, x1, y1, color, z=0.0):
        self.polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], color, z)

    def disc(self, x, y, r, color, z=0.0, n=96):
        self.polygon([(x + r * math.cos(a), y + r * math.sin(a)) for a in np.linspace(0, TAU, n, False)], color, z)

    def stroke(self, points, width, color, z=0.0):
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            d = unit([bx - ax, by - ay]) * width / 2
            n = (-d[1], d[0])
            self.polygon(
                [(ax + n[0], ay + n[1]), (ax - n[0], ay - n[1]), (bx - n[0], by - n[1]), (bx + n[0], by + n[1])], color, z
            )
        for x, y in points:
            self.disc(x, y, width / 2, color, z, 24)

    def text(self, body, x, y, height, color, z=0.0, weight=0.0, stretch=1.0, align="CENTER"):
        cu = bpy.data.curves.new("t", "FONT")
        cu.body = body
        cu.align_x = align
        cu.align_y = "CENTER"
        cu.size = height / 0.72  # cap height of the built-in face
        cu.offset = weight
        ob = bpy.data.objects.new("t", cu)
        ob.matrix_world = Matrix.Translation((x, y, z)) @ Matrix.Diagonal((stretch, 1, 1, 1))
        self.scene.collection.objects.link(ob)
        bpy.context.view_layer.update()
        me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
        verts = [ob.matrix_world @ v.co for v in me.vertices]
        faces = [tuple(p.vertices) for p in me.polygons]
        bpy.data.objects.remove(ob)
        self.mesh(verts, faces, to_linear(srgb(color)))

    def bake(self, ao=0.0):
        """Colour with straight alpha at SIZE and a normal map at NORMAL_SIZE."""
        s = self.scene
        e = self.extent
        ortho_camera(s, Vector((e / 2, e / 2, 20)), e, Matrix.Identity(3))
        layer = s.view_layers[0]
        layer.material_override = emission_material("color", "color", ao=ao)
        color = render(s, SIZE, SIZE, raw=False)
        layer.material_override = emission_material("normal", "geometry_normal")
        normal = render(s, NORMAL_SIZE, NORMAL_SIZE, raw=True)
        n = np.where(normal[..., 3:] > 0.3, normal[..., :3], np.array([0.5, 0.5, 1.0]))
        return bleed(color[..., :3], color[..., 3]), color[..., 3], n


# ------------------------------------------------------------------ leaves


def leaf_blade(outline, fold, droop, veins, color, vein_color, rng):
    """Mesh of one leaf from its right-hand outline: base at the origin, tip at +Y, unit length."""
    right = [Vector((x, y, 0)) for x, y in outline]
    ring = right + [Vector((-p.x, p.y, 0)) for p in reversed(right[1:-1])]
    bm = bmesh.new()
    vs = [bm.verts.new(p) for p in ring]
    for tri in tessellate_polygon([ring]):
        try:
            bm.faces.new([vs[i] for i in tri])
        except ValueError:
            pass
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if e.calc_length() > 0.25], cuts=2, use_grid_fill=True)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.index_update()
    verts = [v.co.copy() for v in bm.verts]
    faces = [[v.index for v in f.verts] for f in bm.faces]
    bm.free()
    colors = [np.array(color) * (1 + 0.10 * (abs(v.x) - 0.2)) for v in verts]
    for path, w0 in veins:
        for sx in (1, -1):
            pts = [np.array([x * sx, y]) for x, y in path]
            base = len(verts)
            for i, p in enumerate(pts):
                t = i / (len(pts) - 1)
                d = unit(pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)])
                w = w0 * (1 - 0.75 * t)
                for s in (1, -1):
                    verts.append(Vector((p[0] - d[1] * w * s, p[1] + d[0] * w * s, 0.012)))
                    colors.append(np.array(vein_color))
            faces += [[base + 2 * i, base + 2 * i + 1, base + 2 * i + 3, base + 2 * i + 2] for i in range(len(pts) - 1)]
            if all(abs(x) < 1e-6 for x, _ in path):
                break
    twist = rng.normal(0, 0.12)
    for v in verts:
        v.z += fold * abs(v.x) - droop * v.y * v.y + twist * v.x * v.y + 0.02 * math.sin(9 * v.y + 7 * v.x)
    return verts, faces, np.array(colors)


PLANE_OUTLINE = [
    (0, 0.02), (0.07, -0.03), (0.17, -0.06), (0.25, -0.03), (0.36, -0.05), (0.46, 0.0), (0.38, 0.06), (0.42, 0.13),
    (0.31, 0.17), (0.25, 0.235), (0.35, 0.27), (0.46, 0.30), (0.52, 0.38), (0.68, 0.55), (0.54, 0.53), (0.50, 0.62),
    (0.41, 0.54), (0.32, 0.56), (0.22, 0.49), (0.16, 0.50), (0.21, 0.60), (0.32, 0.67), (0.21, 0.71), (0.23, 0.81),
    (0.12, 0.84), (0, 1.04),
]  # fmt: skip
PLANE_VEINS = [
    ([(0, 0), (0, 0.5), (0, 0.98)], 0.014),
    ([(0, 0.03), (0.28, 0.24), (0.62, 0.51)], 0.011),
    ([(0, 0.02), (0.2, 0.03), (0.40, 0.0)], 0.009),
    ([(0, 0.42), (0.10, 0.55), (0.26, 0.66)], 0.006),
    ([(0, 0.62), (0.08, 0.72), (0.18, 0.79)], 0.005),
    ([(0.22, 0.19), (0.30, 0.34), (0.45, 0.57)], 0.005),
]


def ovate_outline(width, teeth, tip, rng):
    pts = [(0, 0)]
    n = teeth * 2
    for i in range(1, n):
        t = i / n
        w = width * math.sin(math.pi * t**0.72) ** 0.85 * (1 - tip * t * t)
        pts.append((max(0.004, w * (1.0 if i % 2 else 0.90) * rng.uniform(0.97, 1.03)), t - (0.012 if i % 2 else 0)))
    return [*pts, (0, 1)]


def pinnate_veins(width, n):
    out = [([(0, 0), (0, 0.5), (0, 0.97)], 0.013)]
    for i in range(n):
        t = 0.12 + 0.66 * i / n
        out.append(([(0, t), (width * 0.45, t + 0.10), (width * 0.82 * math.sin(math.pi * min(0.95, t + 0.2)), t + 0.21)], 0.006))
    return out


class Sprays:
    """Places leaves into the four cells of a texture layer and renders them."""

    def __init__(self, rng, color, vein, hue=0.10):
        self.flat = Flat()
        self.rng = rng
        self.color = to_linear(srgb(color))
        self.vein = to_linear(srgb(vein))
        self.hue = hue

    def leaf(self, blade, cell, pos, angle, scale, tilt=0.6, color=None):
        rng = self.rng
        verts, faces, colors = blade
        cx, cy = cell % 2, cell // 2
        rot = Euler((rng.normal(-0.15, tilt * 0.6), rng.normal(0, tilt), 0)).to_matrix()
        spin = Matrix.Rotation(angle - math.pi / 2, 3, "Z")
        out = []
        for v in verts:
            p = spin @ (rot @ (v * scale))
            out.append((p.x + pos[0], p.y + pos[1], p.z + pos[2]))
        o = np.array(out)
        lo, hi = 0.012, 0.988
        shift = np.maximum(lo - o[:, :2].min(0), 0) - np.maximum(o[:, :2].max(0) - hi, 0)
        o[:, :2] += shift + (cx, cy)
        tone = max(0.5, rng.normal(1, self.hue * 1.7))
        warm = rng.normal(0, self.hue * 0.15)
        self.flat.mesh(o, faces, np.clip(colors * tone * (1 + warm, 1, 1 - warm), 0, 1) if color is None else color)

    def stem(self, cell, points, r0, r1, color):
        cx, cy = cell % 2, cell // 2
        pts = np.array(points, dtype=np.float64)
        verts, faces = [], []
        for i, p in enumerate(pts):
            d = unit(pts[min(i + 1, len(pts) - 1)][:2] - pts[max(i - 1, 0)][:2])
            r = r0 + (r1 - r0) * i / (len(pts) - 1)
            for a in (-1, 0, 1):
                verts.append((p[0] - d[1] * r * a + cx, p[1] + d[0] * r * a + cy, p[2] + (r if a == 0 else 0)))
        for i in range(len(pts) - 1):
            for a in (0, 1):
                b = i * 3 + a
                faces.append((b, b + 1, b + 4, b + 3))
        self.flat.mesh(verts, faces, to_linear(srgb(color)))


def twig_path(rng, x0, y0, angle, length, bend, n=9, z=0.0):
    pts, a = [(x0, y0, z)], angle
    for _ in range(n - 1):
        a += bend / n + rng.normal(0, 0.05)
        x, y, _z = pts[-1]
        pts.append((x + math.cos(a) * length / (n - 1), y + math.sin(a) * length / (n - 1), z))
    return pts


def leafy_twig(sp, rng, cell, blade_of, x, y, angle, length, bend, count, size, stem, petiole=0.35, spread=1.0, z=0.0):
    path = twig_path(rng, x, y, angle, length, bend, z=z)
    sp.stem(cell, path, 0.008 * size / 0.3 + 0.003, 0.003, stem)
    for i in range(count):
        t = 0.18 + 0.82 * (i + 0.5 * rng.random()) / count
        k = min(len(path) - 2, int(t * (len(path) - 1)))
        p, q = np.array(path[k]), np.array(path[k + 1])
        d = q - p
        a = math.atan2(d[1], d[0])
        side = 1 if i % 2 else -1
        a += side * spread * rng.uniform(0.6, 1.25) * (1 - 0.75 * max(0, t - 0.7) / 0.3)
        base = p + d * rng.random()
        s = size * rng.uniform(0.72, 1.08) * (1.0 - 0.25 * t)
        e = base + np.array([math.cos(a), math.sin(a), 0]) * s * petiole
        depth = z + rng.uniform(0.02, 0.22) * (1 if rng.random() < 0.6 else -1)
        if petiole > 0.05:
            sp.stem(cell, [base, (*e[:2], depth)], 0.0035 * size / 0.3, 0.0025 * size / 0.3, stem)
        sp.leaf(blade_of(), cell, (e[0], e[1], depth), a, s)


def clump(sp, rng, cell, blade_of, count, size):
    """Dense ragged bunch used by the enlarged cards of the lower levels of detail."""
    lumps = [(rng.uniform(0.2, 0.8), rng.uniform(0.2, 0.8), rng.uniform(0.12, 0.24)) for _ in range(8)]
    for _ in range(count):
        x, y, r = lumps[rng.integers(len(lumps))]
        a, d = rng.uniform(0, TAU), r * math.sqrt(rng.random())
        pos = (x + math.cos(a) * d, y + math.sin(a) * d, rng.uniform(-0.25, 0.25))
        sp.leaf(blade_of(), cell, pos, math.atan2(pos[1] - 0.45, pos[0] - 0.5) + rng.normal(0, 0.8), size * rng.uniform(0.7, 1.1))


def paint_plane_leaves(rng):
    sp = Sprays(rng, "#587234", "#738546")

    def blade():
        return leaf_blade(PLANE_OUTLINE, rng.uniform(0.02, 0.22), rng.uniform(0.05, 0.3), PLANE_VEINS, sp.color, sp.vein, rng)

    for cell, bend in ((0, 0.5), (1, -0.5)):
        leafy_twig(sp, rng, cell, blade, 0.5, 0.015, math.pi / 2 - bend * 0.3, 0.78, bend, 15, 0.265, "#6b6a3a", spread=1.15)
    for cell in (2, 3):
        clump(sp, rng, cell, blade, 120, 0.125)
    return sp.flat.bake(ao=0.25)


class ScanSprays:
    """Sprays made of scanned leaves (a 3x3 sheet), stamped back to front into the four cells of a layer."""

    SHEET = 768
    CANVAS = SIZE * 2

    def __init__(self, rng, name, width, gain):
        prefix = ambientcg(name)
        self.rng = rng
        self.width = width
        self.color = np.clip(load_image(f"{prefix}_Color.jpg", self.SHEET, self.SHEET)[..., :3] * np.array(gain), 0, 1)
        self.alpha = load_image(f"{prefix}_Opacity.jpg", self.SHEET, self.SHEET)[..., 0]
        self.normal = load_image(f"{prefix}_NormalGL.jpg", self.SHEET, self.SHEET)[..., :3] * 2 - 1
        self.strokes = []

    def pixel(self, cell, x, y):
        unit_px = self.CANVAS / 2
        return np.array([(cell % 2 + x) * unit_px, (cell // 2 + y) * unit_px])

    def stem(self, cell, points, r0, r1, color):
        pts = [(self.pixel(cell, p[0], p[1]), p[2]) for p in points]
        for i, ((a, z), (b, _z)) in enumerate(zip(pts, pts[1:])):
            r = (r0 + (r1 - r0) * i / max(1, len(pts) - 2)) * self.CANVAS / 2
            self.strokes.append((z, "stem", a, b, max(1.5, r), np.array(srgb(color))))

    def leaf(self, index, cell, pos, angle, scale):
        length = scale * self.CANVAS / 2 * 1.08
        tone = max(0.62, self.rng.normal(1, 0.13))
        lean = self.rng.normal(0, 0.35, 2)
        self.strokes.append((pos[2], "leaf", self.pixel(cell, pos[0], pos[1]), angle, length, (index, tone, lean)))

    def bake(self):
        size = self.CANVAS
        color, alpha = np.zeros((size, size, 3)), np.zeros((size, size))
        normal = np.tile((0.0, 0.0, 1.0), (size, size, 1))
        for stroke in sorted(self.strokes, key=lambda s: s[0]):
            z, kind, a = stroke[0], stroke[1], stroke[2]
            reach = stroke[4] * 1.2
            end = stroke[3] if kind == "stem" else a
            x0, y0 = np.maximum(np.floor(np.minimum(a, end) - reach), 0).astype(int)
            x1, y1 = np.minimum(np.ceil(np.maximum(a, end) + reach), size).astype(int)
            if x1 <= x0 or y1 <= y0:
                continue
            gx, gy = np.meshgrid(np.arange(x0, x1) + 0.5 - a[0], np.arange(y0, y1) + 0.5 - a[1])
            area = np.s_[y0:y1, x0:x1]
            if kind == "stem":
                d = end - a
                t = np.clip((gx * d[0] + gy * d[1]) / max(d @ d, 1e-6), 0, 1)
                hit = np.hypot(gx - t * d[0], gy - t * d[1]) <= stroke[4]
                color[area][hit] = stroke[5]
                alpha[area][hit] = 1
                continue
            angle, length, (index, tone, lean) = stroke[3], stroke[4], stroke[5]
            axis, side = np.array([math.cos(angle), math.sin(angle)]), np.array([math.sin(angle), -math.cos(angle)])
            # Position inside the scanned tile: stalk near its bottom edge, tip near its top.
            u = 0.5 + (gx * side[0] + gy * side[1]) / (length * self.width)
            v = 0.975 - (gx * axis[0] + gy * axis[1]) / length * 0.955
            inside = (u >= 0) & (u < 1) & (v >= 0) & (v < 1)
            tile = self.SHEET // 3
            sx = (index % 3 * tile + np.clip(u, 0, 0.999) * tile).astype(int)
            sy = (index // 3 * tile + np.clip(v, 0, 0.999) * tile).astype(int)
            hit = inside & (self.alpha[sy, sx] > 0.5)
            shade = tone * (1 + 0.5 * np.clip(z, -0.25, 0.25))
            color[area][hit] = np.clip(self.color[sy[hit], sx[hit]] * shade, 0, 1)
            alpha[area][hit] = 1
            local = self.normal[sy[hit], sx[hit]]
            world = np.stack([local[:, 0] * side[0] + local[:, 1] * axis[0] + lean[0], local[:, 0] * side[1] + local[:, 1] * axis[1] + lean[1], local[:, 2]], 1)
            normal[area][hit] = unit(world)
        # Rows were filled with y pointing up; images keep row 0 at the top.
        color, alpha, normal = color[::-1], alpha[::-1], normal[::-1]
        color, alpha = halve(color), halve(alpha)
        color = color / np.maximum(alpha[..., None], 1e-6)
        normal = unit(halve(halve(normal))) * 0.5 + 0.5
        return bleed(color, alpha), alpha, normal


def paint_hackberry_leaves(rng):
    """Celtis australis: small narrow leaves, from the ambientCG LeafSet024 scan."""
    sp = ScanSprays(rng, "LeafSet024", 0.66, (0.90, 0.96, 0.78))

    def blade():
        return int(rng.integers(9))

    for cell, bend in ((0, 0.7), (1, -0.7)):
        for a, l, n in ((0.0, 0.86, 16), (0.65, 0.55, 10), (-0.65, 0.55, 10)):
            leafy_twig(sp, rng, cell, blade, 0.5, 0.015 + abs(a) * 0.2, math.pi / 2 + a - bend * 0.3, l, bend, n, 0.23, "#5c5236", 0.06, 0.85)
    for cell in (2, 3):
        clump(sp, rng, cell, blade, 190, 0.115)
    return sp.bake()


def paint_generic_leaves(rng):
    """Pinnate foliage: pagoda tree, tipuana, chinaberry and ash all read this way."""
    sp = Sprays(rng, "#547136", "#688045")

    def blade():
        w = rng.uniform(0.19, 0.25)
        return leaf_blade(ovate_outline(w, 6, 0.3, rng), rng.uniform(0.05, 0.3), rng.uniform(0, 0.2), pinnate_veins(w, 3), sp.color, sp.vein, rng)

    def compound(cell, x, y, angle, length, bend, size, z):
        path = twig_path(rng, x, y, angle, length, bend, 9, z)
        sp.stem(cell, path, 0.005, 0.002, "#75793f")
        for i in range(2, 9):
            p, q = np.array(path[i - 1]), np.array(path[i])
            a = math.atan2(q[1] - p[1], q[0] - p[0])
            for s in (1, -1):
                sp.leaf(blade(), cell, (p[0], p[1], z + 0.02), a + s * rng.uniform(0.9, 1.2), size * rng.uniform(0.85, 1.1), 0.35)
        sp.leaf(blade(), cell, (path[-1][0], path[-1][1], z + 0.02), a, size, 0.3)

    for cell in (0, 1):
        for k, a in enumerate((-0.95, -0.35, 0.3, 0.9)):
            compound(cell, 0.5, 0.02 + 0.05 * k, math.pi / 2 + a, rng.uniform(0.62, 0.8), -a * 0.6, 0.15, 0.08 * k - 0.1)
    for cell in (2, 3):
        clump(sp, rng, cell, blade, 210, 0.11)
    return sp.flat.bake(ao=0.18)


def paint_pine_needles(rng):
    sp = Sprays(rng, "#5f7c42", "#7c9358", 0.12)

    def needles(cell, x, y, angle, length, count, z):
        for _ in range(count):
            a = angle + rng.normal(0, 0.75)
            l = length * rng.uniform(0.7, 1.1)
            tip = (x + math.cos(a) * l, y + math.sin(a) * l)
            tip = (min(0.985, max(0.015, tip[0])), min(0.985, max(0.015, tip[1])))
            mid = ((x + tip[0]) / 2 + rng.normal(0, 0.008), (y + tip[1]) / 2 - 0.01)
            tone = rng.uniform(0.65, 1.25)
            c = "#%02x%02x%02x" % tuple(int(min(1, v * tone) * 255) for v in srgb("#5f7a37"))
            zz = z + rng.uniform(-0.08, 0.08)
            sp.stem(cell, [(x, y, zz), (*mid, zz + 0.02), (*tip, zz)], 0.0034, 0.0014, c)

    for cell in (0, 1):
        for k in range(5):
            a = math.pi / 2 + (k - 2) * 0.42 + rng.normal(0, 0.08)
            path = twig_path(rng, 0.5, 0.02, a, 0.62 if k == 2 else 0.5, 0, 6)
            sp.stem(cell, path, 0.012, 0.005, "#6b5540")
            for i in range(1, 6):
                needles(cell, path[i][0], path[i][1], a, 0.24, 70 if i == 5 else 38, 0.03 * k)
    for cell in (2, 3):
        for _ in range(46):
            r, a = 0.33 * math.sqrt(rng.random()), rng.uniform(0, TAU)
            x, y = 0.5 + r * math.cos(a), 0.45 + r * math.sin(a)
            needles(cell, x, y, math.atan2(y - 0.3, x - 0.5), 0.15, 60, rng.uniform(-0.2, 0.2))
    return sp.flat.bake(ao=0.06)


def paint_palm_fronds(rng):
    """Two whole fronds, base at the left edge; each fills half of the layer."""
    sp = Sprays(rng, "#6d8648", "#8f9a62", 0.08)
    for row in (0, 1):
        n = 88
        for i in range(n):
            t = i / (n - 1)
            x = 0.10 + 1.80 * t
            reach = 0.47 * min(1, 0.35 + 3.2 * t) * (1 - 0.90 * (max(0, t - 0.45) / 0.55) ** 1.4)
            for s in (1, -1):
                a = s * (1.02 - 0.55 * t + rng.normal(0, 0.05))
                l = min(reach / max(0.25, abs(math.sin(a))), 0.62, 1.99 - x) * rng.uniform(0.86, 1.04)
                tip = (min(1.985, x + math.cos(a) * l), math.sin(a) * l)
                tone = rng.uniform(0.72, 1.2)
                c = "#%02x%02x%02x" % tuple(int(min(1, v * tone) * 255) for v in srgb("#6f8a49"))
                z = 0.02 * (i % 3) + rng.uniform(0, 0.03)
                y = row + 0.5
                mid = (x + (tip[0] - x) * 0.45, y + tip[1] * 0.48)
                sp.stem(0, [(x, y, z), (*mid, z + 0.05), (tip[0], y + tip[1], z)], 0.0085, 0.002, c)
        sp.stem(0, [(0.0, row + 0.5, 0.12), (1.0, row + 0.5, 0.12), (1.95, row + 0.5, 0.1)], 0.020, 0.004, "#a09a62")
    return sp.flat.bake(ao=0.05)


def paint_cypress_sprays(rng):
    sp = Sprays(rng, "#465f36", "#5b7444", 0.1)

    def spray(cell, x, y, angle, length, depth, z):
        path = twig_path(rng, x, y, angle, length, rng.normal(0, 0.35), 7, z)
        path = [(min(0.985, max(0.015, p[0])), min(0.985, max(0.015, p[1])), p[2]) for p in path]
        tone = rng.uniform(0.7, 1.3)
        c = "#%02x%02x%02x" % tuple(int(min(1, v * tone) * 255) for v in srgb("#4c683a"))
        sp.stem(cell, path, 0.0085, 0.004, c)
        if depth:
            for i in range(1, 7):
                for s in (1, -1):
                    spray(cell, path[i][0], path[i][1], angle + s * rng.uniform(0.35, 0.7), length * rng.uniform(0.3, 0.45) * (1.1 - i / 9), depth - 1, z + rng.uniform(-0.04, 0.05))

    for cell in range(4):
        dense = cell > 1
        for _ in range(13 if dense else 7):
            x = rng.uniform(0.25, 0.75) if dense else 0.5 + rng.normal(0, 0.05)
            y = rng.uniform(0.04, 0.5) if dense else rng.uniform(0.02, 0.12)
            spray(cell, x, y, math.pi / 2 + rng.normal(0, 0.45), rng.uniform(0.38, 0.5) if dense else rng.uniform(0.6, 0.85), 2, rng.uniform(-0.15, 0.15))
    return sp.flat.bake(ao=0.05)


def paint_shrubs(rng):
    """Planter foliage: 0 pittosporum, 1 geranium in flower, 2 lavender, 3 ivy-like trailing leaves."""
    sp = Sprays(rng, "#5f7f3b", "#8ea664")

    def oval():
        return leaf_blade(ovate_outline(0.24, 3, 0.0, rng), 0.12, 0.1, pinnate_veins(0.24, 2), sp.color, sp.vein, rng)

    for _ in range(150):
        r, a = 0.36 * math.sqrt(rng.random()), rng.uniform(0, TAU)
        sp.leaf(oval(), 0, (0.5 + r * math.cos(a), 0.46 + r * math.sin(a), rng.uniform(-0.2, 0.2)), a + rng.normal(0, 0.6), 0.16)
    for _ in range(80):
        r, a = 0.34 * math.sqrt(rng.random()), rng.uniform(0, TAU)
        sp.leaf(oval(), 1, (0.5 + r * math.cos(a), 0.40 + r * math.sin(a), rng.uniform(-0.2, 0.0)), a + rng.normal(0, 0.6), 0.20)
    for _ in range(13):
        x, y = rng.uniform(0.14, 0.86), rng.uniform(0.35, 0.88)
        base = to_linear(srgb(["#c4262e", "#d63a4a", "#b51f3a"][rng.integers(3)]))
        for _ in range(26):
            a, d = rng.uniform(0, TAU), 0.055 * math.sqrt(rng.random())
            petal = ([Vector((0, 0, 0)), Vector((0.45, 0.6, 0.1)), Vector((0, 1, 0)), Vector((-0.45, 0.6, 0.1))], [(0, 1, 2), (0, 2, 3)], None)
            sp.leaf(petal, 1, (x + d * math.cos(a), y + d * math.sin(a), 0.3 - d), a, 0.034, 0.3, np.clip(base * rng.uniform(0.7, 1.2), 0, 1))
    for _ in range(120):
        x = rng.uniform(0.2, 0.8)
        a = math.pi / 2 - (x - 0.5) * 1.2 + rng.normal(0, 0.12)
        l = rng.uniform(0.45, 0.85)
        path = twig_path(rng, 0.5 + (x - 0.5) * 0.4, 0.02, a, l, 0, 4, rng.uniform(-0.2, 0.2))
        path = [(min(0.97, max(0.03, p[0])), min(0.97, p[1]), p[2]) for p in path]
        sp.stem(2, path, 0.005, 0.003, "#8a9a72")
        if rng.random() < 0.6:
            sp.stem(2, [path[-2], path[-1]], 0.011, 0.007, ["#7a63a8", "#6a559c", "#8d79b8"][rng.integers(3)])
    for _ in range(110):
        x = rng.uniform(0.08, 0.92)
        sp.leaf(oval(), 3, (x, rng.uniform(0.1 + abs(x - 0.5) * 0.6, 0.95), rng.uniform(-0.2, 0.2)), -math.pi / 2 + rng.normal(0, 0.5), 0.13)
    return sp.flat.bake(ao=0.1)


# ------------------------------------------------------------------ signs and print


def bus_stops():
    with open(os.path.join(ROOT, "tools/world/data/tus-stops.json")) as source:
        return [dict(ref="", name="Autobús", lines=[]), *json.load(source)]


def paint_signs():
    f = Flat()
    white, red, blue, black = "#e9e9e4", "#b3121d", "#0b4a94", "#141414"

    def octagon(cx, cy, r, c, z):
        f.polygon([(cx + r * math.cos(a), cy + r * math.sin(a)) for a in np.linspace(math.pi / 8, TAU + math.pi / 8, 8, False)], c, z)

    # 0 stop
    octagon(0.5, 0.5, 0.52, white, 0)
    octagon(0.5, 0.5, 0.485, red, 0.01)
    f.text("STOP", 0.5, 0.5, 0.30, white, 0.02, 0.012, 0.86)
    # 1 no entry
    f.disc(1.5, 0.5, 0.488, white)
    f.disc(1.5, 0.5, 0.468, red, 0.01)
    f.rect(1.15, 0.43, 1.85, 0.57, white, 0.02)
    # 2 speed limit 30
    f.disc(0.5, 1.5, 0.488, red)
    f.disc(0.5, 1.5, 0.375, white, 0.01)
    f.text("30", 0.5, 1.5, 0.36, black, 0.02, 0.014, 0.98)
    # 3 pedestrian crossing
    def rounded(x0, y0, x1, y1, r):
        c = [(x1 - r, y1 - r, 0), (x0 + r, y1 - r, 1), (x0 + r, y0 + r, 2), (x1 - r, y0 + r, 3)]
        return [(x + r * math.cos(q * math.pi / 2 + a), y + r * math.sin(q * math.pi / 2 + a)) for x, y, q in c for a in np.linspace(0, math.pi / 2, 9)]

    f.polygon(rounded(1.02, 1.02, 1.98, 1.98, 0.07), white)
    f.polygon(rounded(1.045, 1.045, 1.955, 1.955, 0.055), blue, 0.01)
    f.polygon([(1.5, 1.90), (1.13, 1.17), (1.87, 1.17)], white, 0.02)
    f.disc(1.505, 1.665, 0.042, black, 0.03)
    f.stroke([(1.50, 1.60), (1.485, 1.44)], 0.062, black, 0.03)
    f.stroke([(1.485, 1.44), (1.535, 1.35), (1.555, 1.235)], 0.042, black, 0.03)
    f.stroke([(1.485, 1.44), (1.455, 1.34), (1.40, 1.245)], 0.042, black, 0.03)
    f.stroke([(1.50, 1.585), (1.565, 1.51), (1.60, 1.455)], 0.028, black, 0.03)
    f.stroke([(1.495, 1.585), (1.43, 1.51), (1.425, 1.44)], 0.028, black, 0.03)
    for x in (1.21, 1.32, 1.43, 1.54, 1.65, 1.755):
        f.polygon([(x - 0.012, 1.185), (x + 0.048, 1.185), (x + 0.052, 1.225), (x + 0.0, 1.225)], black, 0.025)
    color, alpha, _ = f.bake()
    return color, alpha, np.full((NORMAL_SIZE, NORMAL_SIZE, 3), (0.5, 0.5, 1.0))


def paint_print():
    """TUS network diagram, overhead panel and stop-specific plates in one atlas."""
    f = Flat()
    green, ink = "#007648", "#233d39"
    f.rect(0, 0, 1, 2, "#f5f6ef")
    # OSM route relations include the ordered platforms beyond the boundaries of this cell.
    with open(os.path.join(ROOT, "data/cache/cells/-1_-1/osm.json")) as source:
        routes = {}
        for element in json.load(source)["elements"]:
            tags = element.get("tags", {})
            if tags.get("route") != "bus" or tags.get("operator") != "TUS, SCCL":
                continue
            stops = [(p["lon"], p["lat"]) for p in element["members"] if p["role"] == "platform" and "lat" in p]
            if len(stops) > 1:
                routes.setdefault(tags["ref"], (tags, stops))
    if not routes:
        raise ValueError("Missing TUS route relations for the shelter map")
    points = np.array([point for _, stops in routes.values() for point in stops])
    left, bottom = points.min(axis=0)
    dx, dy = np.ptp(points, axis=0)
    f.rect(.014, .718, .986, .812, green, .01)
    f.text("TUS   Xarxa urbana de Sabadell", .04, .764, .032, "#ffffff", .02, .0007, align="LEFT")
    f.rect(.02, .045, .58, .69, "#e3e7df", .01)
    for i, (ref, (tags, stops)) in enumerate(routes.items()):
        color = tags["colour"]
        path = [(.046 + .505*(lon-left)/dx, .07 + .597*(lat-bottom)/dy) for lon, lat in stops]
        z = .02 + i*.002
        f.stroke(path, .005, color, z)
        for x, y in path:
            f.disc(x, y, .0023, "#ffffff", z+.001, 8)
        y = .655 - i * .61 / len(routes)
        f.rect(.605, y-.022, .68, y+.022, color, .02)
        f.text(ref, .642, y, .019, "#ffffff", .03)
        for j, name in enumerate((tags["from"], tags["to"])):
            f.text(name, .695, y+.013-.026*j, .017, ink, .03, stretch=min(1, 18/len(name)), align="LEFT")
    f.text("Esquema de parades   ·   © OpenStreetMap", .025, .02, .013, ink, .02, align="LEFT")
    # Static screen face for the two Francesc Macià shelters, separate from printed plates.
    f.rect(.01, .82, .99, .865, "#172523", .01)
    f.text("INFORMACIÓ DE SERVEI", .5, .842, .024, "#f5c46b", .02, .0005, stretch=2.4)
    # Central suspended information display, without invented live arrival times.
    f.rect(.01, .87, .99, 1.18, "#e2e8e7", .01)
    f.text("TUS", .16, 1.095, .071, green, .02, .002)
    f.text("Informació de servei", .625, 1.09, .044, ink, .02)
    f.text("Línies d'aquesta parada", .5, .954, .045, ink, .02)
    f.rect(.01, 1.22, .99, 1.7, "#edf2ef", .01)
    f.text("Transports Urbans de Sabadell", .5, 1.55, .041, green, .02, .001)
    f.text("www.tus.es", .5, 1.37, .077, ink, .02, .001)
    f.rect(0, 1.73, 1, 2, "#f7f7f4", 0.1)
    f.text("BUS", 0.18, 1.865, 0.111, "#087a47", 0.13, 0.003)
    f.text("Sabadell", 0.64, 1.865, 0.093, "#263a42", 0.13)
    f.rect(1, 0, 2, 2, "#f9faf7")
    labels = bus_stops()
    if len(labels) > 4 * 42:
        raise ValueError("Bus stop plates exceed the PRINT atlas")
    for slot, stop in enumerate(labels):
        x, y = 1 + (slot % 4) / 4, 2 - (slot // 4 + 0.5) / 21
        ink = "#12352d"
        f.rect(x, y - .021, x + .054, y + .021, "#087746", .01)
        f.text("TUS" if slot else "BUS", x + .027, y + .007, .012, "#ffffff", .02, .0005)
        f.text(stop["ref"], x + .027, y - .008, .009, "#ffffff", .02, stretch=.8)
        name = stop["name"]
        f.text(name, x + .061, y + .007, .014, ink, .02, .00035, min(1, 14 / len(name)), "LEFT")
        f.text("  ".join(stop["lines"]) or "Sabadell", x + .061, y - .009, .010, "#085d41", .02, .0003, .92, "LEFT")
    color, _, _ = f.bake()
    return color, np.ones((SIZE, SIZE)), np.full((NORMAL_SIZE, NORMAL_SIZE, 3), (0.5, 0.5, 1.0))


# ------------------------------------------------------------------ tiling materials

FULL = np.ones((SIZE, SIZE))


def grade(rgb, saturation, gain, gamma=1.0):
    grey = rgb.mean(-1, keepdims=True)
    return np.clip((grey + (rgb - grey) * saturation) * np.array(gain), 0, 1) ** gamma


def bark(name, saturation=1.0, gain=(1, 1, 1), gamma=1.0):
    color, normal = polyhaven(name)
    return grade(color, saturation, gain, gamma), FULL, normal


def scanned_bark(name, saturation, gain):
    prefix = ambientcg(name)
    color = load_image(f"{prefix}_Color.jpg", SIZE, SIZE)[..., :3]
    normal = load_image(f"{prefix}_NormalGL.jpg", NORMAL_SIZE, NORMAL_SIZE)[..., :3]
    return grade(color, saturation, gain), FULL, normal


def flat_detail(height, contrast, strength):
    """Neutral material: a multiplier around 0.86 for the vertex tint, plus relief."""
    v = np.clip(0.86 + (height - 0.5) * contrast, 0, 1)
    return np.repeat(v[..., None], 3, -1), FULL, height_normal(halve(height), strength)


def tile_materials(rng):
    fine = tile_noise(rng, SIZE, 60, 0.4)
    broad = tile_noise(rng, SIZE, 2, 1.5)
    grain = tile_noise(rng, SIZE, 24, 0.8, (1, 28))
    speck = tile_noise(rng, SIZE, 90, 0.2)
    paint = flat_detail(broad * 0.8 + fine * 0.2, 0.14, 0.7)
    iron = flat_detail(broad * 0.45 + fine * 0.55, 0.42, 3.0)
    cells = tile_noise(rng, SIZE, 10, 0.9)
    steel = flat_detail(np.floor(cells * 9) / 9 * 0.6 + broad * 0.4, 0.42, 0.5)
    photo, _ = polyhaven("bamboo_veneer")
    photo = photo.transpose(1, 0, 2)
    photo = photo / photo.mean((0, 1)) * 0.80
    wood_height = grain * 0.7 + broad * 0.3
    wood = np.clip(photo * (0.55 + 0.9 * wood_height)[..., None], 0, 1), FULL, height_normal(halve(wood_height), 2.0)
    spots = (speck > 0.72) * 0.22 - (speck < 0.27) * 0.30
    stone_v = np.clip(0.82 + spots + (broad - 0.5) * 0.22, 0, 1)
    stone = np.repeat(stone_v[..., None], 3, -1), FULL, height_normal(halve(fine), 1.4)
    scratch = tile_noise(rng, SIZE, 8, 0.7, (1, 14))
    plastic = flat_detail(broad * 0.55 + scratch * 0.25 + fine * 0.20, 0.17, 1.0)
    y, x = np.mgrid[0:SIZE, 0:SIZE] / SIZE * 64
    weave = 0.5 + 0.5 * np.where((np.floor(x) + np.floor(y)) % 2 < 1, np.sin(x % 1 * math.pi), np.sin(y % 1 * math.pi)) - 0.3
    fabric = flat_detail(np.clip(weave * 0.7 + broad * 0.3, 0, 1), 0.30, 2.0)
    soil_c, soil_n = polyhaven("farm_soil")
    soil = grade(soil_c, 0.8, (1.35, 1.3, 1.25)), FULL, soil_n
    return {PAINT: paint, IRON: iron, STEEL: steel, WOOD: wood, STONE: stone, PLASTIC: plastic, FABRIC: fabric, SOIL: soil}


def write_strips(name, layers):
    """Stacks layers into three images: colour, and opacity and normals (r, g = normal xy; b = opacity)."""
    save_image(os.path.join(TEXTURES, f"{name}_color.webp"), np.concatenate([l[0] for l in layers]), 86)
    alpha = np.concatenate([l[1] for l in layers])
    save_image(os.path.join(TEXTURES, f"{name}_alpha.webp"), np.repeat(alpha[..., None], 3, -1), 80)
    save_image(os.path.join(TEXTURES, f"{name}_normal.webp"), np.concatenate([l[2] for l in layers]), 88)


def build_tree_textures():
    trees = [
        bark("japanese_sycamore", 0.95, (1.10, 1.06, 0.98), 0.95),
        scanned_bark("Bark007", 0.45, (1.05, 1.0, 0.92)),
        bark("pine_bark", 0.85, (1.05, 1.0, 1.0)),
        bark("palm_tree_bark", 0.9, (0.80, 0.74, 0.66)),
        bark("japanese_cedar_bark", 0.6, (1.35, 1.35, 1.4)),
        paint_plane_leaves(np.random.default_rng(11)),
        paint_hackberry_leaves(np.random.default_rng(12)),
        paint_generic_leaves(np.random.default_rng(13)),
        paint_pine_needles(np.random.default_rng(14)),
        paint_palm_fronds(np.random.default_rng(15)),
        paint_cypress_sprays(np.random.default_rng(16)),
    ]
    write_strips("trees", trees)


def build_furniture_textures():
    rng = np.random.default_rng(21)
    flat = tile_materials(rng)
    flat |= {SIGNS: paint_signs(), SHRUB: paint_shrubs(rng), PRINT: paint_print()}
    write_strips("furniture", [flat[i] for i in range(11)])


# ------------------------------------------------------------------ GLB


def write_glb(path, nodes):
    """nodes: (name, extras, indices, [(attribute, array, normalized)])."""
    blob = bytearray()
    views, accessors, meshes, out = [], [], [], []

    def accessor(a, kind, component, normalized=False, target=34962, bounds=False):
        while len(blob) % 4:
            blob.append(0)
        views.append({"buffer": 0, "byteOffset": len(blob), "byteLength": a.nbytes, "target": target})
        if a.ndim > 1:
            views[-1]["byteStride"] = a.strides[0]
        blob.extend(a.tobytes())
        entry = {"bufferView": len(views) - 1, "componentType": component, "count": len(a), "type": kind}
        if normalized:
            entry["normalized"] = True
        if bounds:
            entry["min"] = a.min(0).tolist()
            entry["max"] = a.max(0).tolist()
        accessors.append(entry)
        return len(accessors) - 1

    types = {np.dtype(np.float32): 5126, np.dtype(np.uint8): 5121, np.dtype(np.int8): 5120}
    for name, extras, idx, attrs in nodes:
        prim = {"attributes": {}, "material": 0}
        for key, a, normalized in attrs:
            a = np.ascontiguousarray(a)
            # Normals are stored as int8 x 4 for alignment and exposed as VEC3 with a 4-byte stride.
            kind = "VEC3" if key in ("POSITION", "NORMAL") else f"VEC{a.shape[1]}"
            prim["attributes"][key] = accessor(a, kind, types[a.dtype], normalized, bounds=key == "POSITION")
        small = len(attrs[0][1]) < 65536
        prim["indices"] = accessor(idx.astype(np.uint16 if small else np.uint32).ravel(), "SCALAR", 5123 if small else 5125, target=34963)
        meshes.append({"name": name, "primitives": [prim]})
        out.append({"name": name, "mesh": len(meshes) - 1, "extras": extras})
    while len(blob) % 4:
        blob.append(0)
    doc = {
        "asset": {"version": "2.0", "generator": "arraona props.py"},
        "extensionsUsed": ["KHR_mesh_quantization"],
        "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0,
        "scenes": [{"nodes": list(range(len(out)))}],
        "nodes": out,
        "meshes": meshes,
        "materials": [{"name": "props", "doubleSided": True}],
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{"byteLength": len(blob)}],
    }
    text = json.dumps(doc, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, 28 + len(text) + len(blob)))
        fh.write(struct.pack("<II", len(text), 0x4E4F534A) + text)
        fh.write(struct.pack("<II", len(blob), 0x004E4942) + blob)


def pack_normals(n):
    q = np.zeros((len(n), 4), np.int8)
    q[:, :3] = np.round(unit(n) * 127)
    return q


# ------------------------------------------------------------------ trees


class Soup:
    def __init__(self):
        self.pos, self.nrm, self.uv, self.data, self.idx = [], [], [], [], []
        self.count = 0

    def add(self, pos, nrm, uv, data, idx):
        self.pos.append(np.asarray(pos, np.float32))
        self.nrm.append(np.asarray(nrm, np.float32))
        self.uv.append(np.asarray(uv, np.float32))
        self.data.append(np.asarray(np.clip(np.round(data), 0, 255), np.uint8))
        self.idx.append(np.asarray(idx, np.int64).reshape(-1, 3) + self.count)
        self.count += len(pos)

    def arrays(self):
        return tuple(np.concatenate(a) for a in (self.pos, self.nrm, self.uv, self.data, self.idx))

    @property
    def triangles(self):
        return sum(len(i) for i in self.idx)


class Branch:
    def __init__(self, points, radii, level, bend0=0.0, bend1=0.0):
        self.p = np.asarray(points, dtype=np.float64)
        self.r = np.asarray(radii, dtype=np.float64)
        self.level = level
        self.b0, self.b1 = bend0, bend1

    def resample(self, segments):
        n = len(self.p) - 1
        if segments >= n:
            return self.p, self.r, np.linspace(0, 1, n + 1)
        t = np.linspace(0, n, segments + 1)
        i = np.minimum(t.astype(int), n - 1)
        f = (t - i)[:, None]
        return self.p[i] * (1 - f) + self.p[i + 1] * f, self.r[i] * (1 - f[:, 0]) + self.r[i + 1] * f[:, 0], t / n


def tube(soup, branch, layer, sides, segments, tile, rng=None, lumps=0.0):
    p, r, t = branch.resample(segments)
    n = len(p)
    tangent = unit(np.gradient(p, axis=0))
    ref = np.array([1.0, 0, 0]) if abs(tangent[0][0]) < 0.8 else np.array([0, 0, 1.0])
    side = unit(np.cross(tangent[0], ref))
    along = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=1))])
    around = max(1, round(TAU * r.max() / tile[0]))
    phase = rng.random() if rng is not None else 0.0
    ang = np.linspace(0, TAU, sides + 1)
    wobble = np.ones((n, sides + 1))
    if lumps and rng is not None:
        for k in (2, 3, 5):
            wobble += lumps / k * np.sin(ang[None] * k + rng.uniform(0, TAU) + p[:, 1:2] * rng.uniform(-1.4, 1.4))
    P, N, U = [], [], []
    for i in range(n):
        side = unit(side - tangent[i] * np.dot(side, tangent[i]))
        up = np.cross(tangent[i], side)
        ring = np.cos(ang)[:, None] * side + np.sin(ang)[:, None] * up
        P.append(p[i] + ring * (r[i] * wobble[i])[:, None])
        N.append(ring)
        U.append(np.stack([ang / TAU * around + phase, np.full(sides + 1, along[i] / tile[1] + phase)], 1))
    bend = branch.b0 + (branch.b1 - branch.b0) * t
    data = np.zeros((n, sides + 1, 4))
    data[..., 0] = layer
    data[..., 1] = 255 * (0.72 if branch.level > 1 else 1.0)
    data[..., 3] = 255 * bend[:, None]
    q = np.arange((n - 1) * (sides + 1)).reshape(n - 1, sides + 1)[:, :-1].ravel()
    w = sides + 1
    idx = np.stack([q, q + w, q + 1, q + 1, q + w, q + w + 1], 1)
    soup.add(np.concatenate(P), np.concatenate(N), np.concatenate(U), data.reshape(-1, 4), idx)


class Leaves:
    def __init__(self, pos, direction, bend):
        self.pos = np.asarray(pos, dtype=np.float64).reshape(-1, 3)
        self.dir = unit(np.asarray(direction, dtype=np.float64).reshape(-1, 3))
        self.bend = np.asarray(bend, dtype=np.float64)


class Crown:
    def __init__(self, center, radii, floor=0.42):
        self.c, self.r, self.floor = np.asarray(center, float), np.asarray(radii, float), floor

    def occlusion(self, p):
        q = (p - self.c) / self.r
        depth = smoothstep(0.25, 1.0, np.linalg.norm(q, axis=1))
        return (self.floor + (1 - self.floor) * depth) * (0.82 + 0.18 * smoothstep(-0.9, 0.5, q[:, 1]))

    def outward(self, p):
        return unit((p - self.c) / self.r**2 + np.array([0, 0.15 / self.r.mean(), 0]))


def cards(soup, leaves, crown, layer, cells, size, rng, centered=False, bent=0.88, facing=0.8, tilt_up=0.0):
    """One textured quad per anchor. Normals lean towards the crown's outward direction for soft shading."""
    p, d = leaves.pos, leaves.dir
    n = len(p)
    out = crown.outward(p)
    v = unit(d + rng.normal(0, 0.35, (n, 3)) + np.array([0, tilt_up, 0]))
    face = unit(out * facing + rng.normal(0, 0.62, (n, 3)))
    face = unit(face - v * np.sum(face * v, 1, keepdims=True))
    u = np.cross(v, face)
    s = (size * rng.uniform(0.82, 1.2, n))[:, None]
    base = p - v * s * (0.5 if centered else 0.04)
    corners = np.stack([base - u * s / 2, base + u * s / 2, base + v * s + u * s / 2, base + v * s - u * s / 2], 1)
    flip = np.where(np.sum(face * out, 1, keepdims=True) < 0, -1, 1)
    normal = unit(face * flip * (1 - bent) + out * bent)
    # Spread the four corner normals so every card shades as a small rounded tuft.
    spread = np.stack([-u - v, u - v, u + v, v - u], 1) * 0.30
    nrm = unit(normal[:, None] + spread)
    cell = np.asarray(cells)[rng.integers(0, len(cells), n)]
    cx, cy = (cell % 2) * 0.5, (cell // 2) * 0.5
    e = 0.004
    quad = np.array([[e, e], [0.5 - e, e], [0.5 - e, 0.5 - e], [e, 0.5 - e]])
    mirror = rng.random(n) < 0.5
    uv = np.repeat(quad[None], n, 0)
    uv[mirror, :, 0] = 0.5 - uv[mirror, :, 0]
    uv += np.stack([cx, cy], 1)[:, None]
    uv[..., 1] = 1 - uv[..., 1]  # glTF: v grows downwards
    ao = crown.occlusion(corners.reshape(-1, 3))
    data = np.zeros((n * 4, 4))
    data[:, 0] = layer
    data[:, 1] = ao * 255
    data[:, 2] = np.tile([40, 40, 255, 255] if not centered else [140, 140, 200, 200], n)
    data[:, 3] = np.repeat(leaves.bend, 4) * 255
    q = np.arange(n)[:, None] * 4
    soup.add(corners.reshape(-1, 3), nrm.reshape(-1, 3), uv.reshape(-1, 2), data, np.concatenate([q + [0, 1, 2], q + [0, 2, 3]]))


def trim(leaves, reach):
    """Drops anchors whose card would stick out of the crown, then any tuft no longer joined to it."""
    def index(points):
        kd = kdtree.KDTree(len(points))
        for i, q in enumerate(points):
            kd.insert(q, i)
        kd.balance()
        return kd

    kd = index(leaves.pos)
    around = lambda q, r: len(kd.find_range(q, r))
    tips = leaves.pos + leaves.dir * reach
    keep = np.array([around(a, 0.5) >= 12 and around(b, 0.42) >= 6 for a, b in zip(leaves.pos, tips)])
    leaves = Leaves(leaves.pos[keep], leaves.dir[keep], leaves.bend[keep])
    kd = index(leaves.pos)
    group = np.full(len(leaves.pos), -1)
    for start in range(len(group)):
        if group[start] >= 0:
            continue
        group[start] = start
        queue = [start]
        while queue:
            for _, i, _ in kd.find_range(leaves.pos[queue.pop()], 0.42):
                if group[i] < 0:
                    group[i] = start
                    queue.append(i)
    ids, sizes = np.unique(group, return_counts=True)
    keep = np.isin(group, ids[sizes >= 0.015 * len(group)])
    return Leaves(leaves.pos[keep], leaves.dir[keep], leaves.bend[keep])


def settle(kept, size, group):
    """Thinning can leave a card alone in the air; each one needs others that overlap it."""
    for _ in range(3):
        centers = kept.pos + kept.dir * size * 0.5
        near = np.array([np.sum(np.sum((centers - c) ** 2, 1) < (size * 0.62) ** 2) for c in centers])
        keep = near >= group
        if keep.all():
            break
        kept = Leaves(kept.pos[keep], kept.dir[keep], kept.bend[keep])
    return kept


def cut_back(shoot, leaves):
    """Ends a shoot where its foliage ends, so no bare rod pokes out of the crown."""
    covered = [np.sum(np.sum((leaves.pos - q) ** 2, 1) < 0.35**2) >= 8 for q in shoot.p]
    last = max((i for i, c in enumerate(covered) if c), default=0)
    if last < 1:
        return None
    k = last + 1
    share = last / (len(shoot.p) - 1)
    return Branch(shoot.p[:k], shoot.r[:k], shoot.level, shoot.b0, shoot.b0 + (shoot.b1 - shoot.b0) * share)


def thin(leaves, target, rng):
    """Merges anchors on a voxel grid until about `target` remain, so lower levels keep the crown's silhouette."""
    lo, hi = 0.05, 6.0
    for _ in range(26):
        cell = (lo + hi) / 2
        key = np.floor(leaves.pos / cell).astype(int)
        uniq, inverse = np.unique(key, axis=0, return_inverse=True)
        if len(uniq) > target:
            lo = cell
        else:
            hi = cell
    inverse = inverse.ravel()
    count = np.bincount(inverse).astype(float)
    mean = lambda a: np.stack([np.bincount(inverse, a[:, k]) / count for k in range(a.shape[1])], 1)
    pos = mean(leaves.pos)
    order = rng.permutation(len(leaves.pos))
    pick = np.empty(len(uniq), int)
    pick[inverse[order]] = order  # one real member per cell keeps the outline ragged
    keep = np.argsort(-count)[:target]
    return Leaves((pos * 0.45 + leaves.pos[pick] * 0.55)[keep], leaves.dir[pick][keep], leaves.bend[pick][keep])


def direction(azimuth, tilt):
    return np.array([math.sin(tilt) * math.cos(azimuth), math.cos(tilt), math.sin(tilt) * math.sin(azimuth)])


def grow(rng, start, heading, length, steps, wander, lift, droop=0.0):
    """Polyline that wanders, bends upwards by `lift` and sags by `droop` towards its tip."""
    p, d, out = np.array(start, float), unit(heading), [np.array(start, float)]
    for i in range(steps):
        t = i / steps
        d = unit(d + rng.normal(0, wander, 3) + np.array([0, lift * (1 - t) - droop * t, 0]))
        p = p + d * length / steps
        out.append(p.copy())
    return np.array(out)


def trunk_radii(n, r0, r1, flare):
    t = np.linspace(0, 1, n)
    return r0 + (r1 - r0) * t + r0 * flare * np.exp(-t * n * 0.9)


def london_plane(seed, fork, limbs_n, spread, top):
    """Pollarded street plane: clean trunk, a few heavy limbs ending in swollen knuckles, long summer shoots."""
    rng = np.random.default_rng(seed)
    branches, pos, dirs, bend = [], [], [], []
    lean = rng.normal(0, 0.03, 2)
    ys = np.array([-0.15, 0.0, 0.12, 0.3, 0.7, 1.3, 2.0, 2.6, fork])
    path = np.stack([lean[0] * ys + 0.03 * np.sin(ys * 1.3 + seed), ys, lean[1] * ys + 0.03 * np.cos(ys * 1.1 + seed)], 1)
    r = np.interp(ys, [-0.15, 0, 0.12, 0.3, 0.7, 2.6, fork], [0.36, 0.33, 0.275, 0.235, 0.21, 0.185, 0.20])
    branches.append(Branch(path, r, 0))
    knuckles = []
    head = path[-1]
    for i in range(limbs_n):
        az = TAU * (i + rng.uniform(-0.2, 0.2)) / limbs_n
        tilt = rng.uniform(0.66, 0.94) * spread
        # Branch collars follow the bole, including on leaning roadside specimens.
        collar = fork - rng.uniform(0.08, 0.55)
        start = np.array([np.interp(collar, ys, path[:, 0]), collar, np.interp(collar, ys, path[:, 2])])
        limb = grow(rng, start, direction(az, tilt), rng.uniform(1.5, 2.1), 6, 0.10, 0.10)
        branches.append(Branch(limb, np.linspace(0.125, 0.088, 7), 1, 0, 0.05))
        for j in range(2 + (rng.random() < 0.55)):
            # The first fork carries the limb on; the others leave from inside it so no open end shows.
            onward = limb[-1] - limb[-2]
            away = direction(az + (0.0, 0.62, -0.62)[j] + rng.normal(0, 0.12), tilt * rng.uniform(0.6, 1.0))
            heading = unit(onward) * 0.8 + away * 0.35 if j == 0 else away
            sub = grow(rng, limb[-1 - j], heading, rng.uniform(0.9, 1.6) + 0.25 * j, 6, 0.10, 0.12)
            branches.append(Branch(sub, [0.088 if j == 0 else 0.072, 0.074, 0.064, 0.064, 0.098, 0.112, 0.045], 1, 0.05, 0.12))
            knuckles.append((sub[-2], az))
    leader = grow(rng, head + (0, -0.1, 0), (rng.normal(0, 0.15), 1, rng.normal(0, 0.15)), top, 6, 0.10, 0.05)
    branches.append(Branch(leader, [0.13, 0.10, 0.082, 0.07, 0.10, 0.115, 0.045], 1, 0, 0.12))
    knuckles.append((leader[-2], rng.uniform(0, TAU)))
    # Second tier: short arms off the leader, headed back every winter like the main limbs.
    for i in range(4):
        az = TAU * (i + rng.uniform(-0.25, 0.25)) / 4 + 0.6
        arm = grow(rng, leader[2 + i % 3], direction(az, rng.uniform(0.7, 1.0) * spread), rng.uniform(0.9, 1.5), 6, 0.10, 0.12)
        branches.append(Branch(arm, [0.066, 0.056, 0.05, 0.052, 0.082, 0.092, 0.04], 1, 0.05, 0.12))
        knuckles.append((arm[-2], az))
    shoots = max(5, round(100 / len(knuckles)))
    axis = head[[0, 2]]
    for knot, az in knuckles:
        away = np.array([knot[0] - axis[0], 0, knot[2] - axis[1]])
        for k in range(shoots):
            d = unit(unit(away) * rng.uniform(0.1, 0.9) + np.array([0, rng.uniform(0.35, 1.25), 0]) + rng.normal(0, 0.55, 3))
            length = rng.uniform(1.3, 2.7) * (1.1 if d[1] > 0.6 else 0.85)
            shoot = grow(rng, knot, d, length, 5, 0.10, 0.06, 0.34)
            branches.append(Branch(shoot, np.linspace(0.019, 0.005, 6), 2, 0.12, 0.8))
            for _ in range(40):
                t = rng.uniform(0.1, 1.0) ** 0.85
                i = min(4, int(t * 5))
                f = t * 5 - i
                at = shoot[i] * (1 - f) + shoot[i + 1] * f
                off = rng.normal(0, 1, 3)
                off = unit(off) * rng.uniform(0.0, 0.34) * (0.4 + t)
                pos.append(at + off)
                dirs.append(unit(shoot[i + 1] - shoot[i]) * 0.5 + unit(off) * 0.9 + (0, -0.25, 0))
                bend.append(0.15 + 0.75 * t)
    pos = np.array(pos)
    # Bare around the fork, so the pollarded limbs show from below.
    keep = (pos[:, 1] > 2.75) & (np.hypot(pos[:, 0], pos[:, 2]) > 1.5 - 0.75 * (pos[:, 1] - fork))
    leaves = Leaves(pos[keep], np.array(dirs)[keep], np.array(bend)[keep])
    return branches, leaves, dict(bark=BARK_PLANE, leaf=LEAF_PLANE, tile=(1.1, 2.2), size=(0.62, 1.12, 1.85), lumps=0.06)


def space_colonisation(rng, trunk, envelope, attractors, step=0.28, influence=2.4, kill=0.62):
    """Runions et al.: branches compete for points scattered through the crown envelope."""
    nodes = [np.array(p, float) for p in trunk]
    parent = [i - 1 for i in range(len(nodes))]
    goals = envelope(rng, attractors)
    tree_from = max(0, len(nodes) - 3)
    for _ in range(90):
        if len(goals) == 0:
            break
        kd = kdtree.KDTree(len(nodes) - tree_from)
        for i in range(tree_from, len(nodes)):
            kd.insert(nodes[i], i)
        kd.balance()
        pull = {}
        for g in goals:
            _, i, dist = kd.find(g)
            if dist < influence * (3 if len(nodes) < len(trunk) + 12 else 1):
                pull.setdefault(i, []).append(unit(g - nodes[i]))
        if not pull:
            break
        fresh = []
        for i, dirs in pull.items():
            d = unit(np.sum(dirs, 0) + rng.normal(0, 0.18, 3) + np.array([0, 0.12, 0]))
            q = nodes[i] + d * step
            if kd.find(q)[2] > step * 0.35:
                fresh.append((q, i))
        if not fresh:
            break
        for q, i in fresh:
            nodes.append(q)
            parent.append(i)
        kd = kdtree.KDTree(len(nodes))
        for i, q in enumerate(nodes):
            kd.insert(q, i)
        kd.balance()
        goals = np.array([g for g in goals if kd.find(g)[2] > kill])
    return np.array(nodes), np.array(parent)


def skeleton_branches(nodes, parent, tip_radius, exponent, base_radius):
    n = len(nodes)
    load = np.zeros(n)
    children = [[] for _ in range(n)]
    for i in range(1, n):
        children[parent[i]].append(i)
    for i in range(n - 1, -1, -1):
        load[i] = tip_radius**exponent if not children[i] else sum(load[c] for c in children[i])
    radius = load ** (1 / exponent)
    radius *= base_radius / radius[0]
    chains, stack = [], [(0, -1)]
    while stack:
        start, before = stack.pop()
        chain = [start] if before < 0 else [before, start]
        while children[chain[-1]]:
            kids = sorted(children[chain[-1]], key=lambda c: -load[c])
            for k in kids[1:]:
                stack.append((k, chain[-1]))
            chain.append(kids[0])
        chains.append(chain)
    return chains, np.maximum(radius, tip_radius), children


def broadleaf(seed, height, fork, crown, trunk_r, species):
    """Dense dome on a short bole, grown by space colonisation. crown = (radius, vertical radius)."""
    rng = np.random.default_rng(seed)
    rx, ry = crown
    cy = height - ry
    lump = [(direction(rng.uniform(0, TAU), rng.uniform(0.3, 1.9)), rng.uniform(0.1, 0.24)) for _ in range(9)]

    def envelope(rng, count):
        d = unit(rng.normal(0, 1, (count * 3, 3)))
        rad = rng.random(count * 3) ** 0.42
        bulge = 0.86 + sum(a * np.maximum(0, d @ v) ** 4 for v, a in lump)
        p = d * (rad * bulge)[:, None] * (rx, ry, rx) + (0, cy, 0)
        return p[p[:, 1] > fork + 0.35 * np.hypot(p[:, 0], p[:, 2]) * 0.3][:count]

    ys = np.linspace(0, fork, 9)
    sway = rng.normal(0, 0.05, 2)
    trunk = np.stack([np.sin(ys * 1.2) * sway[0], ys, np.sin(ys * 0.9 + 1) * sway[1]], 1)
    nodes, parent = space_colonisation(rng, trunk, envelope, species.get("buds", 620))
    chains, radius, children = skeleton_branches(nodes, parent, 0.0085, 2.25, trunk_r)
    dist = np.linalg.norm(nodes - trunk[-1], axis=1)
    reach = dist / dist.max()
    branches = []
    for c in chains:
        pts, rad = nodes[c].copy(), radius[c].copy()
        if c[0] == 0:
            pts[0, 1] = -0.15
            rad[:9] += trunk_r * np.array([0.75, 0.32, 0.12, 0.05, 0, 0, 0, 0, 0])[: len(rad[:9])]
        else:
            rad[0] = min(rad[0], rad[1] * 1.35)
        level = 0 if c[0] == 0 else (1 if rad[1] > 0.035 else 2)
        branches.append(Branch(pts, rad, level, 0 if level == 0 else reach[c[0]] * 0.4, 0 if level == 0 else reach[c[-1]] * 0.75))
    # In a stocky holm oak even terminal branches can exceed 3 cm after radius scaling.
    twigs = np.array([i for i in range(len(trunk), len(nodes)) if not children[i] or radius[i] < 0.03])
    q = np.repeat(twigs, math.ceil(5200 / len(twigs)))
    d = unit(nodes[q] - nodes[parent[q]])
    off = unit(rng.normal(0, 1, (len(q), 3)))
    p = nodes[q] + off * rng.uniform(0, 0.36, (len(q), 1)) + d * rng.uniform(0, 0.3, (len(q), 1))
    leaves = Leaves(p, d * 0.4 + off * 0.8 + (0, species["hang"], 0), 0.2 + 0.7 * reach[q])
    return branches, leaves, species


HACKBERRY = dict(bark=BARK_HACKBERRY, leaf=LEAF_HACKBERRY, tile=(1.1, 1.1), size=(0.54, 1.05, 1.95), lumps=0.03, hang=-0.45)
GENERIC = dict(bark=BARK_HACKBERRY, leaf=LEAF_GENERIC, tile=(1.3, 1.3), size=(0.56, 1.02, 1.95), lumps=0.05, hang=-0.2)


def stone_pine(seed, height, radius, aleppo=False):
    rng = np.random.default_rng(seed)
    fork = height * (0.36 if aleppo else 0.56)
    ys = np.linspace(-0.15, fork, 9)
    lean = rng.normal(0, 0.115 if aleppo else 0.06, 2)
    trunk = np.stack([lean[0] * ys + 0.10 * np.sin(ys * 0.6 + seed), ys, lean[1] * ys + 0.08 * np.cos(ys * 0.7)], 1)
    branches = [Branch(trunk, trunk_radii(9, 0.25, 0.17, 0.35), 0)]
    pos, dirs, bend = [], [], []
    limbs = 9
    for i in range(limbs):
        az = i * 2.4 + rng.uniform(-0.3, 0.3)
        tilt = rng.uniform(0.25, 1.0) if i else 0.05
        reach = radius * rng.uniform(0.62, 0.86) * math.sin(tilt)
        rise = height - fork - rng.uniform(0.7, 1.2) - 0.7 * (reach / radius) ** 2 * (height - fork) * 0.4
        if aleppo and i:
            # Pinus halepensis: staggered lateral limbs, not the flat parasol of P. pinea.
            rise *= rng.uniform(0.38, 0.98)
        length = math.hypot(reach, rise)
        start = trunk[-1 - i % 3] if i else trunk[-1]
        limb = grow(rng, start, (math.cos(az) * reach, rise, math.sin(az) * reach), length, 8, 0.07, 0.02)
        branches.append(Branch(limb, np.linspace(0.105, 0.035, 9), 1, 0, 0.25))
        for j in range(9):
            at = limb[rng.integers(4, 9)]
            sub = grow(rng, at, direction(rng.uniform(0, TAU), rng.uniform(0.6, 1.35)), rng.uniform(0.7, 1.5), 4, 0.12, 0.16)
            branches.append(Branch(sub, np.linspace(0.028, 0.010, 5), 2, 0.25, 0.5))
            for _ in range(52):
                t = rng.uniform(0.35, 1)
                k = min(3, int(t * 4))
                off = unit(rng.normal(0, 1, 3) + (0, 0.5, 0))
                q = sub[k] + (sub[k + 1] - sub[k]) * (t * 4 - k) + off * rng.uniform(0, 0.42) * (1, 0.7, 1)
                pos.append(q)
                dirs.append(off * 0.7 + (0, 0.8, 0))
                bend.append(0.35 + 0.3 * t)
    spec = dict(bark=BARK_PINE, leaf=LEAF_PINE, tile=(1.6, 1.6), size=(0.50, 0.98, 1.7), lumps=0.05, up=0.7)
    return branches, Leaves(pos, dirs, bend), spec


def cypress(seed, height, radius):
    rng = np.random.default_rng(seed)
    branches = [Branch([(0, -0.15, 0), (0, 0.1, 0), (0, 0.7, 0), (0, height * 0.5, 0), (0, height * 0.93, 0)], [0.20, 0.16, 0.13, 0.08, 0.02], 0)]
    n = 5000
    t = rng.beta(1.0, 1.25, n)
    az = rng.uniform(0, TAU, n)
    profile = radius * np.sin(np.pi * np.clip(t * 0.86 + 0.14, 0, 1)) ** 0.62 * (1 - 0.35 * t)
    ridge = 1 + 0.10 * np.sin(az * 5 + t * 9) + 0.07 * np.sin(az * 9 - t * 21)
    r = profile * ridge * rng.uniform(0.62, 1.0, n)
    y = 0.42 + t * (height - 0.9)
    out = np.stack([np.cos(az), np.zeros(n), np.sin(az)], 1)
    pos = out * r[:, None] + np.stack([np.zeros(n), y, np.zeros(n)], 1)
    leaves = Leaves(pos, out * 0.33 + (0, 1, 0), 0.05 + 0.35 * t)
    spec = dict(bark=BARK_CYPRESS, leaf=LEAF_CYPRESS, tile=(1.0, 2.0), size=(0.50, 0.85, 1.35), lumps=0.04, up=0.8, core=radius * 0.62)
    return branches, leaves, spec


def build_broad(branches, leaves, spec, seed):
    """Three levels of detail from one skeleton and one set of leaf anchors."""
    leaves = trim(leaves, spec["size"][0] * 0.6)
    branches = [b for b in (cut_back(b, leaves) if b.level == 2 else b for b in branches) if b]
    top = leaves.pos.max(0)
    low = leaves.pos.min(0)
    center, radii = (top + low) / 2, (top - low) / 2 + 0.25
    center[1] -= radii[1] * 0.15
    crown = Crown(center, radii)
    lods = []
    for lod, (cards_n, plan) in enumerate((
        (4500, {0: (14, 12), 1: (8, 6), 2: (3, 3)}),
        (1130, {0: (8, 6), 1: (5, 3), 2: (3, 1)}),
        (112, {0: (5, 2), 1: (3, 1)}),
    )):
        soup = Soup()
        rng = np.random.default_rng(seed * 10 + lod)
        ranked = sorted((b for b in branches if b.level in plan), key=lambda b: (b.level, -b.r[: 2].max() * len(b.p)))
        room = (3000, 640, 78)[lod]
        for b in ranked:
            sides, segments = plan[b.level]
            if soup.triangles + sides * min(segments, len(b.p) - 1) * 2 > room:
                continue
            tube(soup, b, spec["bark"], sides, segments, spec["tile"], np.random.default_rng(len(b.p)), spec["lumps"] if b.level == 0 else 0)
        if "core" in spec:
            h = top[1]
            pts = [(0, h * f, 0) for f in (0.05, 0.12, 0.35, 0.65, 0.9)]
            core = Branch(pts, spec["core"] * np.array([0.5, 0.9, 1.0, 0.75, 0.1]), 3, 0.02, 0.2)
            tube(soup, core, spec["leaf"], (10, 7, 5)[lod], (4, 3, 2)[lod], (0.9, 0.9))
            soup.data[-1][:, 1] = 70
        kept = thin(leaves, min(round(cards_n * spec.get("density", 1)), len(leaves.pos)), rng)
        kept = settle(kept, spec["size"][lod], (5, 5, 2)[lod])
        kept.bend = np.clip(kept.bend, 0, 1)
        cells = (0, 1) if lod == 0 else (2, 3)
        cards(soup, kept, crown, spec["leaf"], cells, spec["size"][lod], rng, lod > 0, tilt_up=spec.get("up", 0.0))
        lods.append(soup)
    return lods


def date_palm(seed, trunk_h, trunk_r, fronds, length, arch):
    """Trunk with old leaf bases and arching pinnate fronds folded along the midrib."""
    rng = np.random.default_rng(seed)
    lods = []
    ys = np.array([-0.15, 0.0, 0.2, 0.6, 0.35 * trunk_h, 0.6 * trunk_h, 0.82 * trunk_h, trunk_h - 0.55, trunk_h - 0.2, trunk_h + 0.1])
    r = trunk_r * np.array([1.45, 1.32, 1.1, 1.0, 0.96, 0.95, 0.96, 1.18, 1.30, 0.75])
    lean = rng.normal(0, 0.02, 2)
    trunk = Branch(np.stack([lean[0] * ys, ys, lean[1] * ys], 1), r, 0)
    top = np.array([lean[0] * trunk_h, trunk_h, lean[1] * trunk_h])
    crown = Crown(top + (0, 0.2, 0), (length * 0.8, length * 0.8, length * 0.8), 0.5)
    plan = []
    for i in range(fronds):
        t = i / (fronds - 1)
        plan.append((i * 2.39996 + rng.normal(0, 0.08), 0.12 + 1.95 * t**1.1 + rng.normal(0, 0.07), length * rng.uniform(0.86, 1.05) * (0.72 + 0.28 * math.sin(math.pi * min(1, t * 1.2 + 0.1))), rng.normal(0, 0.35), i % 2))
    for lod, (sides, segs, steps, keep) in enumerate(((14, 9, 16, 1), (8, 6, 7, 1), (5, 2, 2, 2))):
        soup = Soup()
        tube(soup, trunk, BARK_PALM, sides, segs, (1.3, 1.3), np.random.default_rng(seed), 0.03)
        if lod == 0:
            for k in range(130):
                az, y = k * 2.39996, trunk_h - 0.1 - 1.15 * (k / 130)
                rr = np.interp(y, ys, r) * 0.95
                base = np.array([lean[0] * y + math.cos(az) * rr, y, lean[1] * y + math.sin(az) * rr])
                tip = base + np.array([math.cos(az) * 0.13, 0.20, math.sin(az) * 0.13])
                tube(soup, Branch([base, tip], [0.055, 0.03], 1), BARK_PALM, 4, 1, (0.6, 0.6))
        for az, tilt, l, roll, half in plan[::keep]:
            d = direction(az, tilt)
            pts = [top.copy()]
            for s in range(steps):
                d = unit(d + np.array([0, -arch / steps * (0.35 + 1.5 * s / steps), 0]))
                pts.append(pts[-1] + d * l / steps)
            pts = np.array(pts)
            tangent = unit(np.gradient(pts, axis=0))
            flat = np.array([-math.sin(az), 0, math.cos(az)])
            up = unit(np.cross(flat, tangent))
            up *= np.where(up[:, 1:2] < 0, -1, 1) if tilt < 1.2 else 1
            side = unit(np.cross(tangent, up))
            side = side * math.cos(roll) + up * math.sin(roll)
            up = unit(np.cross(side, tangent))
            w = 0.52 * l / 3.4 * (1.35 if keep > 1 else 1)
            t = np.linspace(0, 1, steps + 1)
            rows = np.stack([pts - side * w + up * w * 0.45, pts, pts + side * w + up * w * 0.45], 1)
            up = np.where(up[:, 1:2] < -0.2, -up, up)
            nrm = unit(np.stack([up + side * 0.45, up, up - side * 0.45], 1) * 0.75 + crown.outward(rows.reshape(-1, 3)).reshape(-1, 3, 3) * 0.45)
            v0 = half * 0.5
            uv = np.stack([np.repeat(t[:, None], 3, 1) * 0.985 + 0.004, 1 - np.broadcast_to([v0 + 0.004, v0 + 0.25, v0 + 0.496], (steps + 1, 3))], -1)
            data = np.zeros((steps + 1, 3, 4))
            data[..., 0] = LEAF_PALM
            data[..., 1] = 255 * (0.5 + 0.5 * smoothstep(0.05, 0.6, t))[:, None] * (1.0 if tilt < 1.7 else 0.75)
            data[..., 2] = (np.array([200, 20, 200]) * t[:, None])
            data[..., 3] = 255 * (0.9 * t**1.5)[:, None]
            q = (np.arange(steps)[:, None] * 3 + np.array([0, 1])).ravel()
            soup.add(rows.reshape(-1, 3), nrm.reshape(-1, 3), uv.reshape(-1, 2), data.reshape(-1, 4), np.stack([q, q + 3, q + 1, q + 1, q + 3, q + 4], 1))
        lods.append(soup)
    return lods


CELLS = (8, 4)
CELL = 256


def tree_models():
    planes = [
        london_plane(101, 3.1, 4, 1.0, 3.7),
        london_plane(102, 2.85, 5, 1.31, 2.85),
        london_plane(107, 3.4, 3, 0.9, 4.4),
    ]
    hackberries = [
        broadleaf(201, 9.0, 2.7, (3.3, 3.25), 0.135, HACKBERRY),
        broadleaf(202, 8.2, 2.5, (3.5, 2.9), 0.15, HACKBERRY),
        broadleaf(203, 10.0, 2.9, (3.1, 3.7), 0.14, HACKBERRY),
    ]
    # Narrow young street trees keep a clear stem above the pavement.
    sapling = dict(GENERIC, buds=210, size=(0.32, 0.63, 1.14), density=0.38)
    others = [broadleaf(301, 7.2, 2.4, (2.6, 2.5), 0.14, GENERIC), broadleaf(302, 5.2, 2.55, (1.1, 1.48), 0.065, sapling)]
    pines = [stone_pine(401, 11.0, 4.3), stone_pine(402, 9.4, 3.8)]
    models = []
    for kind, group in (("plane", planes), ("hackberry", hackberries), ("generic", others), ("pine", pines)):
        for i, (b, l, s) in enumerate(group):
            models.append((f"{kind}_{i}", build_broad(b, l, s, 31 + i)))
    models.append(("palm_0", date_palm(501, 8.2, 0.21, 74, 3.5, 1.15)))
    models.append(("palm_1", date_palm(502, 5.4, 0.36, 92, 3.9, 1.0)))
    models.append(("cypress_0", build_broad(*cypress(601, 10.0, 0.95), 61)))
    oak = dict(GENERIC, bark=BARK_PINE, tile=(0.88, 1.35), lumps=0.125, hang=-0.08, size=(0.48, 0.93, 1.82))
    melia = dict(HACKBERRY, buds=350, hang=-0.68, density=0.78, size=(0.49, 0.95, 1.72))
    models.append(("oak_0", build_broad(*broadleaf(701, 7.1, 1.85, (3.4, 2.6), 0.235, oak), 71)))
    models.append(("melia_0", build_broad(*broadleaf(801, 7.5, 2.8, (3.15, 2.15), 0.148, melia), 81)))
    models.append(("aleppo_0", build_broad(*stone_pine(901, 11.6, 4.65, aleppo=True), 91)))
    assert len(models) * 2 <= CELLS[0] * CELLS[1]
    return models


def tree_images():
    images = []
    color = load_image(os.path.join(TEXTURES, "trees_color.webp"), SIZE, SIZE * TREE_LAYERS)
    alpha = load_image(os.path.join(TEXTURES, "trees_alpha.webp"), SIZE, SIZE * TREE_LAYERS)
    for i in range(TREE_LAYERS):
        px = color[i * SIZE : (i + 1) * SIZE].copy()
        px[..., 3] = alpha[i * SIZE : (i + 1) * SIZE, :, 0]
        img = bpy.data.images.new(f"layer{i}", SIZE, SIZE, alpha=True)
        img.alpha_mode = "CHANNEL_PACKED"
        img.pixels.foreach_set(px[::-1].ravel())
        img.update()
        images.append(img)
    return images


def bake_billboards(models):
    """Two orthogonal views per tree, albedo and crown normals, into one atlas."""
    scene = reset_scene()
    scene.cycles.samples = 32
    images = tree_images()
    kinds = {k: [emission_material(f"{k}{i}", k, img) for i, img in enumerate(images)] for k in ("color", "bent_normal")}
    w, h = CELLS[0] * CELL, CELLS[1] * CELL
    color, alpha = np.zeros((h, w, 3)), np.zeros((h, w))
    normal = np.full((h, w, 3), (0.5, 0.5, 1.0))
    extras = []
    for m, (_name, lods) in enumerate(models):
        pos, nrm, uv, data, idx = lods[0].arrays()
        size = float(max(pos[:, 1].max(), np.abs(pos[:, [0, 2]]).max() * 2) * 1.02)
        extras.append(size)
        me = bpy.data.meshes.new("tree")
        me.from_pydata(pos.tolist(), [], idx.tolist())
        corner = idx.ravel()
        uvs = uv[corner].copy()
        uvs[:, 1] = 1 - uvs[:, 1]
        me.uv_layers.new(name="UVMap").data.foreach_set("uv", uvs.ravel())
        occ = np.ones((len(pos), 4), np.float32)
        occ[:, :3] = (data[:, 1:2] / 255.0) ** 1.4
        me.color_attributes.new("Col", "FLOAT_COLOR", "POINT").data.foreach_set("color", occ.ravel())
        bent = me.attributes.new("bent", "FLOAT_VECTOR", "POINT")
        for i in range(len(images)):
            me.materials.append(kinds["color"][i])
        me.polygons.foreach_set("material_index", data[idx[:, 0], 0].astype(np.int32))
        ob = bpy.data.objects.new("tree", me)
        scene.collection.objects.link(ob)
        for view in (0, 1):
            # View 0 looks along -Z (right = +X), view 1 along -X (right = -Z).
            rot = Matrix.Rotation(view * math.pi / 2, 3, "Y")
            cam = ortho_camera(scene, rot @ Vector((0, size / 2, 60)), size, rot)
            local = nrm @ np.array(rot)
            bent.data.foreach_set("vector", local.astype(np.float32).ravel())
            cell = m * 2 + view
            x0, y0 = cell % CELLS[0] * CELL, cell // CELLS[0] * CELL
            area = np.s_[y0 : y0 + CELL, x0 : x0 + CELL]
            for kind in ("color", "bent_normal"):
                for i in range(len(images)):
                    me.materials[i] = kinds[kind][i]
                shot = render(scene, CELL, CELL, raw=kind != "color")
                if kind == "color":
                    alpha[area] = shot[..., 3]
                    color[area] = bleed(shot[..., :3], shot[..., 3])
                else:
                    normal[area] = bleed(shot[..., :3], shot[..., 3])
            bpy.data.objects.remove(cam)
        bpy.data.objects.remove(ob)
    save_image(os.path.join(TEXTURES, "billboards_color.webp"), color, 88)
    save_image(os.path.join(TEXTURES, "billboards_alpha.webp"), np.repeat(alpha[..., None], 3, -1), 85)
    save_image(os.path.join(TEXTURES, "billboards_normal.webp"), normal, 88)
    return extras


def build_trees():
    models = tree_models()
    cards_size = bake_billboards(models)
    nodes = []
    for m, (name, lods) in enumerate(models):
        height = float(lods[0].arrays()[0][:, 1].max())
        p = lods[0].arrays()[0]
        high = p[p[:, 1] > height * 0.45]
        crown = float(np.percentile(np.hypot(high[:, 0], high[:, 2]), 97) * 2)
        for lod, soup in enumerate(lods):
            pos, nrm, uv, data, idx = soup.arrays()
            extras = {"height": round(height, 3), "crown": round(crown, 3), "card": round(cards_size[m], 3), "cell": m * 2}
            nodes.append((f"{name}_lod{lod}", extras, idx, [("POSITION", pos, False), ("NORMAL", pack_normals(nrm), True), ("TEXCOORD_0", uv, False), ("_DATA", data, False)]))
            print(f"TREE {name}_lod{lod} triangles={len(idx)} vertices={len(pos)} height={height:.1f} crown={crown:.1f}")
    write_glb(os.path.join(MODELS, "props_trees.glb"), nodes)


# ------------------------------------------------------------------ furniture


class Mat:
    def __init__(self, layer, color, rough, metal=0.0, glow=0, tile=1.0, mask=0.0):
        self.layer, self.color, self.rough, self.metal, self.glow, self.tile, self.mask = layer, color, rough, metal, glow, tile, mask


ANTHRACITE = Mat(PAINT, "#33383b", 0.50, 0.0, tile=0.7)
CAST = Mat(IRON, "#23282a", 0.55, 0.0, tile=0.5)
GALVANISED = Mat(STEEL, "#a3a8aa", 0.42, 0.9, tile=0.6)
STAINLESS = Mat(STEEL, "#c3c6c6", 0.28, 1.0, tile=1.6)
SLAT = Mat(WOOD, "#865a39", 0.55, tile=0.9)
GRANITE = Mat(STONE, "#a9a49b", 0.78, tile=0.5)
CONCRETE = Mat(STONE, "#c2bcb0", 0.88, tile=0.9)
RUBBER = Mat(PLASTIC, "#1c1d1e", 0.85, tile=0.4)
LAMP_NIGHT, LAMP_RED, LAMP_AMBER, LAMP_GREEN, LAMP_PANEL, LAMP_WAIT, LAMP_WALK = range(1, 8)


class Model:
    def __init__(self):
        self.parts = []
        self.matrix = Matrix.Identity(4)
        self.only = 0

    def add(self, verts, faces, mat, uvs=None, crease=35.0, grain=None, two_sided_normals=None):
        """Polygons to triangles with crease-aware smooth normals and box-projected UVs in metres."""
        V = np.array([tuple(v) for v in verts], float)
        tris, owner = [], []
        fn, fa = [], []
        for k, f in enumerate(faces):
            pts = V[list(f)]
            n = np.sum(np.cross(pts, np.roll(pts, -1, 0)), 0)
            area = np.linalg.norm(n) / 2
            fn.append(n / max(area * 2, 1e-12))
            fa.append(area)
            for i in range(1, len(f) - 1):
                tris.append((f[0], f[i], f[i + 1]))
                owner.append(k)
        fn, fa = np.array(fn), np.array(fa)
        around = [[] for _ in V]
        for k, f in enumerate(faces):
            for i in f:
                around[i].append(k)
        limit = math.cos(math.radians(crease))
        P, N, U, index, seen = [], [], [], [], {}
        M = np.array(self.matrix)
        R = M[:3, :3]
        for tri, k in zip(tris, owner):
            axis = int(np.argmax(np.abs(fn[k])))
            for slot, i in enumerate(tri):
                near = [j for j in around[i] if fn[j] @ fn[k] >= limit]
                n = unit(np.sum(fn[near] * fa[near][:, None], 0)) if two_sided_normals is None else two_sided_normals
                if uvs is not None:
                    uv = tuple(uvs[i])
                else:
                    a, b = {0: (2, 1), 1: (0, 2), 2: (0, 1)}[axis]
                    if grain is not None and axis != grain:
                        b = grain
                        a = 3 - axis - grain
                    uv = (V[i][a] / mat.tile, V[i][b] / mat.tile)
                key = (i, *np.round(n, 2), *np.round(uv, 4))
                at = seen.get(key)
                if at is None:
                    at = seen[key] = len(P)
                    P.append(R @ V[i] + M[:3, 3])
                    N.append(R @ n)
                    U.append(uv)
                index.append(at)
        n = len(P)
        tint = np.empty((n, 4))
        tint[:] = (*srgb(mat.color), mat.mask)
        kind = np.empty((n, 4))
        kind[:] = (mat.layer, mat.glow, self.only, 0)
        surf = np.empty((n, 4))
        surf[:] = (mat.rough, mat.metal, 1, 0)
        self.parts.append((np.array(P), np.array(N), np.array(U), tint * 255, kind, surf * 255, np.array(index).reshape(-1, 3)))

    def solid(self, verts, faces, mat, bevel=0.0, segments=2, grain=None):
        if bevel > 0:
            bm = bmesh.new()
            vs = [bm.verts.new(v) for v in verts]
            for f in faces:
                bm.faces.new([vs[i] for i in f])
            bm.normal_update()
            edges = [e for e in bm.edges if e.is_manifold and e.calc_face_angle(0) > 0.5]
            bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segments, profile=0.6, affect="EDGES", clamp_overlap=True)
            bm.verts.index_update()
            verts = [v.co.copy() for v in bm.verts]
            faces = [[v.index for v in f.verts] for f in bm.faces]
            bm.free()
        self.add(verts, faces, mat, grain=grain)

    def box(self, center, size, mat, bevel=0.0, segments=2, grain=None, taper=1.0):
        x, y, z = (s / 2 for s in size)
        v = []
        for sy in (-1, 1):
            k = taper if sy > 0 else 1.0
            v += [(center[0] + a * x * k, center[1] + sy * y, center[2] + b * z * k) for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        f = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
        self.solid(v, f, mat, bevel, segments, grain)

    def lathe(self, profile, mat, sides, center=(0, 0, 0), axis="y", crease=35.0, start=0.0, squash=1.0):
        """profile: (radius, height) from bottom to top; closed with caps where the radius is above zero."""
        rows, verts, faces = [], [], []
        for r, h in profile:
            row = []
            for k in range(1 if r <= 1e-6 else sides):
                a = start + TAU * k / sides
                p = (math.cos(a) * r, h, math.sin(a) * r * squash)
                p = p if axis == "y" else ((p[0], p[2], -h) if axis == "z" else (h, p[0], p[2]))
                row.append(len(verts))
                verts.append((p[0] + center[0], p[1] + center[1], p[2] + center[2]))
            rows.append(row)
        for a, b in zip(rows, rows[1:]):
            for k in range(sides):
                k2 = (k + 1) % sides
                if len(a) == 1 and len(b) == 1:
                    continue
                if len(a) == 1:
                    faces.append((a[0], b[k], b[k2]))
                elif len(b) == 1:
                    faces.append((a[k], b[0], a[k2]))
                else:
                    faces.append((a[k], b[k], b[k2], a[k2]))
        if len(rows[0]) > 1:
            faces.append(tuple(rows[0]))
        if len(rows[-1]) > 1:
            faces.append(tuple(reversed(rows[-1])))
        self.add(verts, faces, mat, crease=crease)

    def pipe(self, path, r, mat, sides=8, caps=True):
        p = np.array(path, float)
        r = np.broadcast_to(np.asarray(r, float), (len(p),))
        t = unit(np.gradient(p, axis=0))
        side = unit(np.cross(t[0], (0, 1, 0) if abs(t[0][1]) < 0.9 else (1, 0, 0)))
        verts, faces = [], []
        for i in range(len(p)):
            side = unit(side - t[i] * (side @ t[i]))
            up = np.cross(t[i], side)
            verts += [p[i] + (math.cos(a) * side + math.sin(a) * up) * r[i] for a in np.linspace(0, TAU, sides, False)]
        for i in range(len(p) - 1):
            for k in range(sides):
                a, b = i * sides + k, i * sides + (k + 1) % sides
                faces.append((a, b, b + sides, a + sides))
        if caps:
            faces.append(tuple(reversed(range(sides))))
            faces.append(tuple(range(len(verts) - sides, len(verts))))
        self.add(verts, faces, mat, crease=50)

    def extrude(self, outline, depth, mat, bevel=0.0, axis="x", offset=0.0, segments=2, grain=None):
        """outline: counter-clockwise (a, b) pairs; axis x: a = z, b = y; axis z: a = x, b = y; axis y: a = x, b = z."""
        n = len(outline)
        verts = []
        for s in (-1, 1):
            d = offset + s * depth / 2
            verts += [{"x": (d, b, a), "z": (a, b, d), "y": (a, d, b)}[axis] for a, b in outline]
        faces = [tuple(range(n)), tuple(reversed(range(n, 2 * n)))]
        faces += [(i + n, (i + 1) % n + n, (i + 1) % n, i) for i in range(n)]
        # Normals outwards whatever the outline's winding.
        V = np.array(verts)
        c = V.mean(0)
        volume = sum(np.dot(V[f[0]] - c, np.cross(V[f[i]] - c, V[f[i + 1]] - c)) for f in faces for i in range(1, len(f) - 1))
        if volume < 0:
            faces = [tuple(reversed(f)) for f in faces]
        self.solid(verts, faces, mat, bevel, segments, grain)

    def quad(self, corners, mat, uv, normal=None):
        """corners: bottom left, bottom right, top right, top left; uv: (u0, v0, u1, v1) measured from the bottom."""
        u0, v0, u1, v1 = uv
        self.add(corners, [(0, 1, 2, 3)], mat, uvs=[(u0, 1 - v0), (u1, 1 - v0), (u1, 1 - v1), (u0, 1 - v1)], two_sided_normals=normal)

    def arrays(self):
        out, base, idx = [], 0, []
        for part in self.parts:
            idx.append(part[6] + base)
            base += len(part[0])
        for k in range(6):
            out.append(np.concatenate([p[k] for p in self.parts]))
        return (*out, np.concatenate(idx))


def arc(cx, cy, r, a0, a1, n):
    return [(cx + r * math.cos(a), cy + r * math.sin(a)) for a in np.linspace(a0, a1, n)]


def lamp_wall(m, lod):
    y = 4.15
    if lod == 0:
        m.box((0, y + 0.02, -0.012), (0.16, 0.46, 0.024), CAST, 0.008)
        for dy in (-0.16, 0.20):
            m.lathe([(0.016, 0), (0.016, 0.012), (0.008, 0.020)], CAST, 8, (0, y + dy, -0.022), "z")
    else:
        m.box((0, y + 0.02, -0.012), (0.16, 0.46, 0.024), CAST)
    bar = [(0, y + 0.16, -0.02), (0, y + 0.17, -0.30), (0, y + 0.17, -0.62), (0, y + 0.17, -0.74)]
    m.pipe(bar, 0.015, CAST, (8, 4)[lod])
    brace = [(0, y - 0.14 + 0.31 * math.sin(t * math.pi / 2), -0.03 - 0.52 * (1 - math.cos(t * math.pi / 2))) for t in np.linspace(0, 1, (9, 4)[lod])]
    m.pipe(brace, 0.012, CAST, (6, 3)[lod])
    if lod == 0:
        curl = [(0, y + 0.075 + math.sin(a) * (0.075 - a * 0.0062), -0.17 - math.cos(a) * (0.075 - a * 0.0062)) for a in np.linspace(0, 9.4, 26)]
        m.pipe(curl, 0.008, CAST, 6)
    z = -0.72
    top = y + 0.15
    m.lathe([(0.012, top - 0.08), (0.02, top - 0.04), (0.012, top + 0.03)], CAST, (10, 4)[lod], (0, 0, z))
    # Square lantern hanging from the arm: glass tapering downwards, pitched cap, finial below.
    q = math.pi / 4
    glass = Mat(PAINT, "#e8e1cf", 0.25, glow=LAMP_NIGHT, tile=0.5)
    m.lathe([(0.105, top - 0.46), (0.165, top - 0.17)], glass, 4, (0, 0, z), start=q, crease=10)
    m.lathe([(0.10, top - 0.50), (0.125, top - 0.475), (0.115, top - 0.455)], CAST, 4, (0, 0, z), start=q, crease=10)
    m.lathe([(0.175, top - 0.18), (0.205, top - 0.165), (0.20, top - 0.145), (0.085, top - 0.085), (0.05, top - 0.07), (0.0, top - 0.055)], CAST, 4, (0, 0, z), start=q, crease=20)
    m.lathe([(0, top - 0.56), (0.018, top - 0.54), (0.012, top - 0.515), (0.04, top - 0.50)], CAST, (10, 4)[lod], (0, 0, z))
    for k in range(4):
        a = q + k * TAU / 4
        lo, hi = 0.107, 0.168
        m.pipe([(math.cos(a) * lo, top - 0.465, z + math.sin(a) * lo), (math.cos(a) * hi, top - 0.165, z + math.sin(a) * hi)], 0.009, CAST, (6, 3)[lod], False)


def lamp_post(m, lod):
    s = (20, 8)[lod]
    m.lathe([(0.17, 0), (0.17, 0.02), (0.10, 0.03), (0.10, 0.05), (0.082, 0.07), (0.08, 1.25), (0.055, 1.32), (0.052, 1.36), (0.040, 5.35)], ANTHRACITE, s)
    if lod == 0:
        for k in range(4):
            a = TAU * (k + 0.5) / 4
            m.lathe([(0.017, 0.02), (0.017, 0.036), (0.009, 0.036), (0.009, 0.055)], GALVANISED, 6, (math.cos(a) * 0.137, 0, math.sin(a) * 0.137))
        m.box((0, 0.72, 0.079), (0.085, 0.32, 0.012), ANTHRACITE, 0.004)
        m.lathe([(0.008, 0), (0.008, 0.008)], STAINLESS, 8, (0.0, 0.84, 0.084), "z")
    n = (10, 4)[lod]
    arm = [(0, 5.32, 0)] + [(0, 5.32 + 0.38 * math.sin(t * math.pi / 2), -0.78 * (1 - math.cos(t * math.pi / 2)) - 0.0) for t in np.linspace(0.12, 1, n)] + [(0, 5.70, -1.02)]
    m.pipe(arm, np.linspace(0.038, 0.026, len(arm)), ANTHRACITE, (10, 5)[lod])
    m.lathe([(0.255, 5.655), (0.275, 5.672), (0.262, 5.70), (0.10, 5.735), (0.05, 5.76), (0, 5.762)], ANTHRACITE, (28, 10)[lod], (0, 0, -1.10))
    m.lathe([(0, 5.654), (0.235, 5.654), (0.255, 5.656)], Mat(PAINT, "#ece7da", 0.35, glow=LAMP_NIGHT, tile=0.6), (28, 10)[lod], (0, 0, -1.10))


def lamp_eix(m, lod):
    """Corten I-section leans towards -Z (the road); the bracket points towards the pavement."""
    corten = Mat(IRON, "#86503a", 0.88, 0.45, tile=0.7)
    silver = Mat(PAINT, "#d5d8d5", 0.38, 0.45, tile=0.7)
    lens = Mat(PAINT, "#edf0e7", 0.35, glow=LAMP_NIGHT, tile=0.6)
    lean = math.tan(math.radians(19))
    height = 8.7

    # Three tapered plates form a genuine I-section, rather than a solid rectangular post.
    def plate(x0, x1, z0, z1):
        verts = []
        for y, k in ((0, 1), (height, 0.48)):
            verts += [(x * k, y, z * k - lean * y) for x, z in
                      ((x0, z0), (x1, z0), (x1, z1), (x0, z1))]
        m.solid(verts, [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1),
                        (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], corten)
    plate(-0.035, 0.035, -0.22, 0.22)
    plate(-0.18, 0.18, -0.22, -0.175)
    plate(-0.18, 0.18, 0.175, 0.22)
    m.box((0, 0.025, 0), (0.48, 0.05, 0.58), corten)

    # Perforated triangular gusset, with actual open holes through the plate.
    origin = -lean * 4
    def low(z): return 3.48 + 0.26 * z
    def high(z): return 4.52 - 0.37 * z
    cuts = (0.12, 0.65, 1.15, 1.65)
    radii = (0.16, 0.115, 0.065)
    sides = (12, 6)[lod]
    for a, b, radius in zip(cuts, cuts[1:], radii):
        mid = (a + b) / 2
        cy = (low(mid) + high(mid)) / 2
        # The outer loop follows the taper of the bracket.
        outer = []
        inner = []
        for i in range(sides):
            angle = 2 * math.pi * i / sides
            dz, dy = math.cos(angle), math.sin(angle)
            t = min((b - mid) / max(abs(dz), 1e-9),
                    ((high(mid) - cy) if dy >= 0 else (cy - low(mid))) / max(abs(dy), 1e-9))
            z = mid + dz * t
            outer.append((z, min(high(z), max(low(z), cy + dy * t))))
            inner.append((mid + radius * dz, cy + radius * dy))
        verts = [(x, y, origin + z) for x in (-0.035, 0.035) for loop in (outer, inner) for z, y in loop]
        n = sides
        faces = []
        for i in range(n):
            j = (i + 1) % n
            faces += [(i, j, n + j, n + i), (2*n + i, 3*n + i, 3*n + j, 2*n + j),
                      (n + i, n + j, 3*n + j, 3*n + i), (i, 2*n + i, 2*n + j, j)]
        m.add(verts, faces, corten, crease=10)
    # Slim silver continuation and the two flat LED heads.
    ztop = -lean * height
    m.pipe([(0, height, ztop), (0, 10.65, ztop - lean * 1.95),
            (0, 10.65, ztop - lean * 1.95 - 0.48)], (0.055, 0.04, 0.04), silver, (10, 5)[lod])
    zhead = ztop - lean * 1.95 - 0.62
    m.box((0, 10.65, zhead), (0.30, 0.09, 0.62), silver, (0.025, 0)[lod])
    m.box((0, 10.598, zhead), (0.24, 0.012, 0.48), lens)
    m.pipe([(0, 5.2, -lean * 5.2), (0, 5.55, -lean * 5.2 + 0.65),
            (0, 5.55, -lean * 5.2 + 1.0)], 0.035, silver, (10, 5)[lod])
    m.box((0, 5.55, -lean * 5.2 + 1.12), (0.25, 0.08, 0.50), silver, (0.02, 0)[lod])
    m.box((0, 5.503, -lean * 5.2 + 1.12), (0.20, 0.012, 0.38), lens)


def bench(m, lod):
    w = 1.80
    bev = (0.007, 0)[lod]
    for x in (-0.66, 0.66):
        side = [(0.27, 0.0), (0.33, 0.0), (0.30, 0.10), (0.265, 0.40), (0.33, 0.83), (0.295, 0.84), (0.215, 0.435), (-0.20, 0.405), (-0.215, 0.10), (-0.26, 0.0), (-0.19, 0.0), (-0.165, 0.10), (-0.15, 0.335), (0.0, 0.352), (0.20, 0.352), (0.245, 0.10)]
        m.extrude(side, 0.045, CAST, bev, offset=x)
        if lod == 0:
            for z in (-0.225, 0.30):
                m.box((x, 0.006, z), (0.11, 0.012, 0.10), CAST, 0.003)
    if lod == 0:
        m.pipe([(-0.66, 0.24, 0.02), (0.66, 0.24, 0.02)], 0.012, CAST, 8)
    grain = 0
    seat = [(-0.225, 0.408), (-0.125, 0.421), (-0.025, 0.426), (0.075, 0.428), (0.17, 0.436)]
    for z, y in seat:
        m.matrix = Matrix.Translation((0, y, z)) @ Matrix.Rotation(-0.05 - 0.5 * max(0, -0.18 - z), 4, "X")
        m.box((0, 0.018, 0), (w, 0.036, 0.084), SLAT, bev * 1.3, 2, grain)
    for t in (0.18, 0.46, 0.74):
        y, z = 0.44 + t * 0.44, 0.228 + t * 0.075
        m.matrix = Matrix.Translation((0, y, z - 0.012)) @ Matrix.Rotation(0.165, 4, "X")
        m.box((0, 0, 0), (w, 0.098, 0.032), SLAT, bev * 1.3, 2, grain)
    m.matrix = Matrix.Identity(4)
    if lod == 0:
        for x in (-0.66, 0.66):
            for z, y in seat:
                m.lathe([(0.009, 0), (0.007, 0.004), (0, 0.005)], STAINLESS, 8, (x, y + 0.036, z))


def bin_(m, lod):
    s = (24, 9)[lod]
    m.lathe([(0.15, 0), (0.15, 0.02), (0.05, 0.03), (0.05, 0.12)], ANTHRACITE, s)
    m.lathe([(0.17, 0.12), (0.19, 0.135), (0.205, 0.68), (0.215, 0.69), (0.215, 0.715), (0.20, 0.72), (0.185, 0.70), (0.175, 0.30), (0, 0.29)], Mat(STEEL, "#7c8284", 0.45, 0.85, tile=0.5), s)
    if lod == 0:
        slot = Mat(PAINT, "#0b0c0d", 0.9)
        for row in range(4):
            for k in range(18):
                a = TAU * (k + row * 0.5) / 18
                y = 0.22 + row * 0.115
                r = 0.1925 + (y - 0.135) * 0.0275
                c, sn = math.cos(a), math.sin(a)
                h, w = 0.040, 0.0085
                p = lambda dx, dy: ((r + 0.0012 + dy * 0.0275) * c - dx * sn, y + dy, (r + 0.0012 + dy * 0.0275) * sn + dx * c)
                m.add([p(-w, -h), p(-w, h), p(w, h), p(w, -h)], [(0, 1, 2, 3)], slot)
    for x in (-0.195, 0.195):
        m.box((x, 0.82, 0), (0.012, 0.24, 0.045), ANTHRACITE, (0.003, 0)[lod])
    m.lathe([(0.225, 0.925), (0.232, 0.935), (0.225, 0.955), (0.13, 0.99), (0, 1.0)], ANTHRACITE, s)
    m.lathe([(0, 0.924), (0.225, 0.925)], ANTHRACITE, s)


def bollard(m, lod):
    s = (20, 8)[lod]
    p = [(0.088, 0), (0.088, 0.03), (0.075, 0.045), (0.062, 0.10), (0.056, 0.13), (0.048, 0.62), (0.050, 0.66), (0.062, 0.675), (0.064, 0.69), (0.062, 0.705), (0.046, 0.72), (0.042, 0.76), (0.050, 0.79), (0.066, 0.83), (0.070, 0.865), (0.062, 0.90), (0.038, 0.93), (0, 0.942)]
    m.lathe(p if lod == 0 else [p[i] for i in (0, 3, 5, 8, 11, 14, 16, 17)], CAST, s, crease=40)
    band = Mat(PAINT, "#cfd2d0", 0.3, 0.2, tile=0.5)
    m.lathe([(0.0535, 0.515), (0.0545, 0.52), (0.053, 0.57), (0.0515, 0.575)], band, s)


def container(m, lod):
    """Side-loading municipal container; the body takes one of four plain colours."""
    body = Mat(PLASTIC, "#ffffff", 0.52, mask=1.0, tile=1.1)
    dark = Mat(PLASTIC, "#2b2d2e", 0.65, tile=0.8)
    bev = (0.035, 0)[lod]
    half = [(-0.56, 0.16), (0.56, 0.16), (0.62, 0.30), (0.62, 1.22), (0.52, 1.46), (0.20, 1.60), (-0.30, 1.60), (-0.62, 1.30), (-0.62, 0.30)]
    m.extrude(half, 1.66, body, bev, segments=3)
    for x in (-0.845, 0.845):
        m.extrude([(-0.50, 0.24), (0.50, 0.24), (0.54, 0.34), (0.54, 1.16), (0.45, 1.36), (0.16, 1.48), (-0.26, 1.48), (-0.53, 1.22), (-0.53, 0.34)], 0.05, body, (0.018, 0)[lod], offset=x)
        m.extrude([(-0.13, 0.86), (0.13, 0.86), (0.13, 0.97), (-0.13, 0.97)], 0.10, dark, (0.02, 0)[lod], offset=x * 1.035)
    # Loading hatch on the pavement side (-Z), following the slanted upper face.
    slope = math.atan2(0.32, 0.30)
    m.matrix = Matrix.Translation((0, 1.455, -0.468)) @ Matrix.Rotation(slope, 4, "X")
    m.box((0, 0.0, -0.012), (1.02, 0.34, 0.05), dark, (0.018, 0)[lod])
    if lod == 0:
        m.pipe([(-0.36, -0.10, -0.035), (-0.36, -0.10, -0.075), (0.36, -0.10, -0.075), (0.36, -0.10, -0.035)], 0.013, GALVANISED, 8)
    m.matrix = Matrix.Identity(4)
    if lod == 0:
        for y in (0.52, 0.80, 1.08):
            for z in (-0.625, 0.625):
                m.box((0, y, z), (1.40, 0.055, 0.035), body, 0.014)
        reflect = Mat(PAINT, "#e4e4e0", 0.25)
        for x in (-0.74, 0.74):
            for z in (-0.623, 0.623):
                m.box((x, 0.72, z), (0.06, 0.62, 0.006), reflect, 0.002)
        m.pipe([(-0.36, 0.17, -0.71), (-0.36, 0.12, -0.74), (0.36, 0.12, -0.74), (0.36, 0.17, -0.71)], 0.014, GALVANISED, 8)
        m.box((0, 0.15, -0.63), (0.78, 0.04, 0.16), dark, 0.01)
    for x in (-0.62, 0.62):
        for z in (-0.42, 0.42):
            m.box((x, 0.08, z), (0.16, 0.16, 0.14), dark, (0.012, 0)[lod])


def signal(m, lod):
    s = (18, 7)[lod]
    m.lathe([(0.12, 0), (0.12, 0.02), (0.062, 0.03), (0.06, 0.20), (0.052, 0.22), (0.050, 3.35), (0.03, 3.38), (0, 3.385)], Mat(PAINT, "#4a5052", 0.45, tile=0.7), s)
    shell = Mat(PLASTIC, "#17191a", 0.55, tile=0.8)
    z = -0.15
    for y in (2.42, 3.08):
        m.box((0, y, -0.06), (0.05, 0.05, 0.12), shell, (0.006, 0)[lod])
    m.box((0, 2.75, z), (0.29, 0.92, 0.16), shell, (0.025, 0)[lod], 3)
    m.box((0, 2.75, z + 0.055), (0.46, 1.10, 0.012), shell, (0.004, 0)[lod])
    for k, (c, g) in enumerate((("#54201c", LAMP_RED), ("#57401a", LAMP_AMBER), ("#1b4a38", LAMP_GREEN))):
        y = 3.04 - k * 0.29
        f = z - 0.08
        m.lathe([(0.112, 0), (0.112, 0.022), (0.102, 0.024)], shell, (22, 8)[lod], (0, y, f), "z")
        m.lathe([(0.102, 0.012), (0.08, 0.022), (0.045, 0.029), (0, 0.032)], Mat(PLASTIC, c, 0.18, glow=g, tile=0.3), (22, 8)[lod], (0, y, f), "z", crease=60)
        if lod == 0:
            n, verts, faces = 16, [], []
            for i in range(n + 1):
                a = -0.28 + (math.pi + 0.56) * i / n
                reach = 0.19 * (0.55 + 0.45 * max(0, math.sin(a)))
                for r in (0.115, 0.109):
                    verts += [(math.cos(a) * r, y + math.sin(a) * r, f - 0.002), (math.cos(a) * r, y + math.sin(a) * r * 0.96, f - reach)]
            for i in range(n):
                b = i * 4
                faces += [(b, b + 4, b + 5, b + 1), (b + 2, b + 3, b + 7, b + 6), (b + 1, b + 5, b + 7, b + 3)]
            m.add(verts, faces, shell)


    # Pedestrian head, facing across the carriageway: traffic passes on the +X side.
    m.box((0.115, 2.03, 0.0), (0.13, 0.46, 0.24), shell, (0.014, 0)[lod])
    m.box((0.04, 2.03, 0.0), (0.06, 0.05, 0.05), shell)
    glass = Mat(PLASTIC, "#0c0e0f", 0.2, tile=0.3)
    still = [((-0.026, -0.080), (-0.026, 0.035), (0.026, 0.035), (0.026, -0.080))]
    stride = [((-0.022, -0.005), (-0.022, 0.035), (0.022, 0.035), (0.022, -0.005)), ((-0.020, 0.0), (0.004, 0.0), (-0.030, -0.080), (-0.054, -0.080)), ((-0.004, 0.0), (0.020, 0.0), (0.054, -0.080), (0.030, -0.080))]
    for y, limbs, c, g in ((2.135, still, "#5a1a16", LAMP_WAIT), (1.925, stride, "#15402f", LAMP_WALK)):
        m.add([(0.1815, y - 0.092, 0.095), (0.1815, y - 0.092, -0.095), (0.1815, y + 0.092, -0.095), (0.1815, y + 0.092, 0.095)], [(0, 1, 2, 3)], glass)
        figure = Mat(PLASTIC, c, 0.3, glow=g, tile=0.3)
        for limb in limbs:
            m.add([(0.183, y + b, -a) for a, b in limb], [(0, 1, 2, 3)], figure, two_sided_normals=np.array([1.0, 0, 0]))
        m.add([(0.183, y + 0.060 + 0.020 * math.sin(a), 0.020 * math.cos(a)) for a in np.linspace(0, TAU, (12, 6)[lod], False)], [tuple(range((12, 6)[lod]))], figure, two_sided_normals=np.array([1.0, 0, 0]))


def sign(m, lod):
    s = (16, 6)[lod]
    m.lathe([(0.030, 0), (0.030, 2.92), (0.026, 2.935), (0, 2.94)], GALVANISED, s)
    back = Mat(PAINT, "#8f9496", 0.45, 0.6, tile=0.6)
    face = Mat(SIGNS, "#ffffff", 0.32)
    y, r = 2.55, 0.31
    n = (40, 14)[lod]
    shapes = [
        [(r * 1.02 * math.cos(a), y + r * 1.02 * math.sin(a)) for a in np.linspace(math.pi / 8, TAU + math.pi / 8, 8, False)],
        [(r * math.cos(a), y + r * math.sin(a)) for a in np.linspace(0, TAU, n, False)],
        [(r * math.cos(a), y + r * math.sin(a)) for a in np.linspace(0, TAU, n, False)],
        [(-0.30, y - 0.30), (0.30, y - 0.30), (0.30, y + 0.30), (-0.30, y + 0.30)],
    ]
    for k, shape in enumerate(shapes):
        m.only = k + 1
        m.extrude(shape, 0.022, back, 0, "z", -0.052)
        half = (0.317, 0.317, 0.317, 0.313)[k]
        u, v = (k % 2) * 0.5, (k // 2) * 0.5
        front = [(x, yy, -0.0645) for x, yy in shape]
        uvs = [(u + 0.25 + (-x) / half * 0.25 * 0.985, 1 - (v + 0.25 + (yy - y) / half * 0.25 * 0.985)) for x, yy in shape]
        m.add(front, [tuple(reversed(range(len(shape))))], face, uvs=uvs)
    m.only = 0
    if lod == 0:
        for dy in (-0.16, 0.16):
            m.lathe([(0.036, -0.02), (0.036, 0.02)], GALVANISED, 14, (0, y + dy, 0))
            m.box((0, y + dy, -0.036), (0.12, 0.03, 0.012), GALVANISED, 0.003)


ALLOY = Mat(PAINT, "#d0ccc0", 0.36, 0.26)
TRIM = Mat(STEEL, "#93999b", 0.39, 0.45)
PAPER = Mat(PRINT, "#ffffff", 0.38, glow=LAMP_PANEL)


def bus_plate(m, x, y, z, width, height, side=-1, title=False):
    a, b = x - side * width / 2, x + side * width / 2
    lo, hi = y - height / 2, y + height / 2
    # Inset from the cell boundary; the vertex shader selects the slot for this instance.
    uv = (.008, .87, .492, .991) if title else (.5015, 1 - .93/42, .6235, 1 - .07/42)
    m.quad([(a, lo, z), (b, lo, z), (b, hi, z), (a, hi, z)], PAPER, uv)


def bus_pole(m, lod):
    bevel = (0.012, 0)[lod]
    m.lathe([(.091, 0), (.091, .12), (.06, .17), (.06, 2.79)], ALLOY, (12, 6)[lod])
    m.box((0, 2.54, 0), (.71, .46, .14), TRIM, bevel)
    m.box((0, 1.48, -.075), (.45, .4, .061), ALLOY, bevel)
    for s in (-1, 1):
        bus_plate(m, 0, 2.62, .073*s, .67, .19, s, True)
        bus_plate(m, 0, 2.435, .073*s, .67, .15, s)
    if not lod:
        bus_plate(m, 0, 1.53, -.109, .42, .098)
        for y in (1.21, 1.77, 2.24):
            m.lathe([(.064, y), (.064, y + .04)], Mat(PAINT, "#087746", .42), 12)


def canopy(t):
    # Section from the rear gutter towards the street: a quarter-ellipse at the leading edge.
    return .69 - 1.42*t, 2.58 - .25*(1 - math.sqrt(max(0, 1-t*t)))


def bus_shelter(m, lod):
    """Three bays, cantilevered translucent roof and a glazed information case on the left."""
    bev = 0 if lod else .006
    enamel = Mat(PAINT, "#eeeede", .34, .18)

    def label(x, y, z, w, h, uv):
        a, b = x+w/2, x-w/2
        m.quad([(a,y-h/2,z), (b,y-h/2,z), (b,y+h/2,z), (a,y+h/2,z)], PAPER, uv)

    for x in (-1.8, 0, 1.8):
        m.lathe([(.082, 0), (.082, .045), (.045, .08), (.045, 2.37)], enamel, (12, 6)[lod], (x, 0, .625))
    for y in (.16, 2.18):
        m.box((0, y, .625), (3.64, .035, .047), TRIM, bev)
    for x in (-1.85, -.62, .62, 1.85):
        profile = [(x, y-.022, z) for z, y in (canopy(t) for t in np.linspace(0, 1, (11, 5)[lod]))]
        m.pipe(profile, .029, enamel, (8, 5)[lod])
        m.box((x, 2.37, .57), (.044, .35, .145), ALLOY, bev)
    m.box((0, 2.31, .586), (3.7, .23, .102), enamel, bev)
    m.box((0, 2.33, -.73), (3.79, .035, .036), ALLOY, bev)
    m.box((0, 2.49, .665), (3.79, .19, .06), TRIM, bev)
    m.box((0, 2.192, .54), (3.44, .016, .052), Mat(PAINT, "#fff5db", .35, glow=LAMP_NIGHT))
    # Crop just the upper line of the per-instance plate for the right-hand fascia.
    label(-1.215, 2.31, .531, 1.14, .137, (.529, 1-.535/42, .624, 1-.14/42))
    for x in (-.34, .34):
        m.box((x, 2.411, -.378), (.027, .218, .046), TRIM, bev)
    m.box((0, 2.29, -.378), (.89, .337, .09), ALLOY, bev)
    label(0, 2.345, -.426, .833, .166, (.01, .44, .49, .585))
    # Reuse the suspended panel face, selecting its screen by stop reference.
    for slot, stop in enumerate(bus_stops()):
        if stop["ref"] in ("13", "49"):
            m.only = slot + 1
            label(0, 2.345, -.429, .833, .166, (.005, .41, .495, .4325))
    m.only = 0
    label(0, 2.20, -.427, .813, .096, (.501, 1-.94/42, .624, 1-.51/42))
    # Double-sided schematic, visible from the street and from the pavement.
    m.box((1.17, 1.595, .541), (1.10, .875, .072), TRIM, bev)
    for s in (-1, 1):
        a, b, z = 1.17 - s*.527, 1.17 + s*.527, .541 + s*.039
        m.quad([(a,1.18,z), (b,1.18,z), (b,2.01,z), (a,2.01,z)], PAPER, (.004,.003,.496,.41))
    m.box((1.743, 1.21, .015), (.061, 1.86, 1.09), ALLOY, bev)
    for s in (-1, 1):
        x = 1.743 + s*.034
        a, b = .015 + s*.515, .015 - s*.515
        for lo, hi, uv in ((.33, .85, (.01,.614,.49,.845)), (.88, 1.7, (.004,.003,.496,.41)), (1.74,2.07,(.01,.44,.49,.585))):
            m.quad([(x,lo,a), (x,lo,b), (x,hi,b), (x,hi,a)], PAPER, uv)
    for x in (.76, 1.58):
        m.box((x, 2.107, .54), (.019, .155, .02), TRIM)
    for x in (-1.8, 1.8):
        m.lathe([(.032, 0), (.032, 2.275)], enamel, 8, (x, 0, -.60))
        for y in (.17, 2.19):
            m.box((x, y, .01), (.055, .043, 1.24), ALLOY, bev)
    for x in (-1.12, .22):
        m.pipe([(x, .018, .46), (x, .406, .46), (x, .406, .18)], .028, TRIM, (8, 5)[lod])
        m.box((x, .015, .46), (.16, .03, .15), TRIM, bev)
    if lod:
        m.box((-.45, .46, .35), (1.7, .05, .34), ALLOY)
    else:
        for i in range(8):
            m.box((-.45, .46, .195 + i*.044), (1.7, .035, .036), ALLOY, .005)
        for x in (-1.29, -.46, .39):
            m.box((x, .44, .35), (.035, .056, .36), TRIM, bev)
        for x in (-1.69, -.09, .09, 1.69):
            for y in (.255, 2.102):
                m.lathe([(.021, 0), (.021, .034)], STAINLESS, 8, (x,y,.603), axis="z")


def bus_shelter_glass(m, _lod):
    glass = Mat(PAINT, "#cfe0dc", .06)
    for x in (-.9, .9):
        m.quad([(x+.85,.19,.625),(x-.85,.19,.625),(x-.85,2.16,.625),(x+.85,2.16,.625)], glass, (0,0,1,1))
    for x in (-1.8, 1.8):
        m.quad([(x,.19,-.59),(x,.19,.6),(x,2.17,.6),(x,2.17,-.59)], glass, (0,0,1,1))
    vertices = [(x, y, z) for t in np.linspace(0, 1, 17) for z, y in [canopy(t)] for x in (-1.89, 1.89)]
    m.add(vertices, [(i,i+1,i+3,i+2) for i in range(0,32,2)], glass)


def foliage_ball(m, center, radius, count, size, cell, seed, squash=0.8, up=0.3):
    rng = np.random.default_rng(seed)
    leaf = Mat(SHRUB, "#ffffff", 0.75)
    for i in range(count):
        y = 1 - 1.7 * (i + 0.5) / count
        a = i * 2.39996
        rr = math.sqrt(max(0, 1 - y * y))
        n = unit([math.cos(a) * rr, y + up, math.sin(a) * rr])
        p = np.array(center) + n * (radius, radius * squash, radius) * rng.uniform(0.62, 0.95)
        v = unit(np.array([0, 1, 0]) + n * 0.6 + rng.normal(0, 0.35, 3))
        u = unit(np.cross(v, n + rng.normal(0, 0.25, 3)))
        s = size * rng.uniform(0.8, 1.2)
        q = [p - u * s / 2 - v * s / 2, p + u * s / 2 - v * s / 2, p + u * s / 2 + v * s / 2, p - u * s / 2 + v * s / 2]
        cu, cv = (cell % 2) * 0.5, (cell // 2) * 0.5
        m.quad(q, leaf, (cu + 0.004, cv + 0.004, cu + 0.496, cv + 0.496), n)


def planter(m, lod):
    s = (28, 10)[lod]
    m.lathe([(0.36, 0), (0.38, 0.02), (0.50, 0.60), (0.515, 0.62), (0.515, 0.69), (0.50, 0.705), (0.455, 0.705), (0.44, 0.69), (0.43, 0.62)], CONCRETE, s)
    m.lathe([(0.43, 0.62), (0.25, 0.65), (0, 0.66)], Mat(SOIL, "#ffffff", 0.95, tile=0.8), s)
    n = (1.0, 0.36)[lod]
    big = (1.0, 1.55)[lod]
    m.only = 1
    foliage_ball(m, (0, 1.02, 0), 0.46, int(120 * n), 0.30 * big, 0, 5)
    m.only = 2
    foliage_ball(m, (0, 0.86, 0), 0.44, int(110 * n), 0.30 * big, 1, 6, 0.62)
    m.only = 3
    foliage_ball(m, (0, 0.92, 0), 0.40, int(90 * n), 0.42 * big, 2, 7, 0.55, 0.7)
    m.only = 0


def fountain(m, lod):
    s = (24, 9)[lod]
    p = [(0.17, 0), (0.17, 0.05), (0.15, 0.07), (0.125, 0.12), (0.115, 0.16), (0.105, 0.80), (0.115, 0.83), (0.14, 0.85), (0.145, 0.88), (0.125, 0.90), (0.115, 0.94), (0.115, 1.05), (0.14, 1.07), (0.145, 1.09), (0.10, 1.14), (0.05, 1.18), (0.03, 1.20), (0.04, 1.225), (0.03, 1.25), (0, 1.262)]
    green = Mat(IRON, "#25392f", 0.5, tile=0.5)
    m.lathe(p if lod == 0 else [p[i] for i in (0, 2, 4, 5, 8, 10, 13, 15, 19)], green, s, crease=30)
    if lod == 0:
        for k in range(12):
            a = TAU * k / 12
            m.pipe([(math.cos(a) * 0.112, 0.20, math.sin(a) * 0.112), (math.cos(a) * 0.105, 0.76, math.sin(a) * 0.105)], 0.007, green, 5)
        m.lathe([(0.032, 0), (0.032, 0.012), (0.016, 0.018), (0.016, 0.05)], STAINLESS, 14, (0, 0.98, -0.11), "z")
        m.lathe([(0.030, 0.045), (0.032, 0.052), (0.030, 0.062), (0, 0.066)], STAINLESS, 14, (0, 0.98, -0.11), "z")
    brass = Mat(STEEL, "#b08d4a", 0.35, 0.95, tile=0.8)
    m.pipe([(0, 0.74, -0.09), (0, 0.745, -0.17), (0, 0.735, -0.20), (0, 0.70, -0.21)], (0.017, 0.015, 0.014, 0.013), brass, (10, 4)[lod])
    basin = [(0.10, 0.18), (0.16, 0.20), (0.20, 0.26), (0.205, 0.285), (0.19, 0.285), (0.15, 0.235), (0, 0.225)]
    m.lathe(basin, green, s, (0, 0, -0.20))
    m.box((0, 0.014, -0.34), (0.62, 0.028, 0.62), GRANITE, (0.006, 0)[lod])
    if lod == 0:
        slot = Mat(IRON, "#0d0f0f", 0.9)
        for i in range(7):
            m.box((-0.15 + i * 0.05, 0.029, -0.40), (0.018, 0.003, 0.30), slot)


def hydrant(m, lod):
    s = (20, 8)[lod]
    red = Mat(PAINT, "#a51c1a", 0.42, tile=0.5)
    m.lathe([(0.16, 0), (0.16, 0.03), (0.105, 0.035), (0.10, 0.07), (0.092, 0.09), (0.090, 0.56), (0.115, 0.575), (0.12, 0.60), (0.115, 0.625), (0.10, 0.64), (0.10, 0.74), (0.085, 0.80), (0.05, 0.835), (0.03, 0.845), (0.03, 0.88), (0, 0.885)], red, s, crease=40)
    if lod == 0:
        for k in range(8):
            a = TAU * k / 8
            m.lathe([(0.012, 0.03), (0.012, 0.045), (0, 0.047)], GALVANISED, 6, (math.cos(a) * 0.133, 0, math.sin(a) * 0.133))
    cap = Mat(PAINT, "#c9c7bd", 0.4, 0.3, tile=0.5)
    m.lathe([(0.055, 0.08), (0.055, 0.135), (0.062, 0.14), (0.062, 0.175), (0.052, 0.18), (0.02, 0.185), (0.02, 0.205), (0, 0.207)], cap, (16, 7)[lod], (0, 0.50, 0), "z")
    for sx in (-1, 1):
        prof = [(0.042, 0.075), (0.042, 0.12), (0.048, 0.125), (0.048, 0.155), (0.016, 0.16), (0.016, 0.178), (0, 0.18)]
        m.matrix = Matrix.Rotation(-sx * math.pi / 2, 4, "Y")
        m.lathe(prof, cap, (14, 6)[lod], (0, 0.50, 0), "z")
    m.matrix = Matrix.Identity(4)


def tree_pit(m, _lod):
    """Steel-edged square of soil around a street tree."""
    e = 0.52
    m.quad([(-e, 0.012, e), (e, 0.012, e), (e, 0.012, -e), (-e, 0.012, -e)], Mat(SOIL, "#ffffff", 0.95), (0, 0, 1.0, 1.0), (0, 1, 0))
    edge = Mat(IRON, "#6d5a4c", 0.6, 0.4, tile=0.4)
    for s in (-1, 1):
        m.box((0, 0.0, s * e), (2 * e + 0.05, 0.05, 0.05), edge, 0.004, 1)
        m.box((s * e, 0.0, 0), (0.05, 0.05, 2 * e - 0.05), edge, 0.004, 1)


# Use the low-contrast finish rather than the mottled galvanised steel texture.
ALUMINIUM = Mat(PAINT, "#e2e4e6", 0.22, 0.92, tile=1.6)


def terrace_chair(m, lod):
    # A bent aluminium hoop runs from one armrest around the back to the other.
    sides = (8, 3)[lod]
    # Keep both welds on the hoop even when the distant mesh drops samples.
    weld = math.acos(0.15 / 0.225)
    angles = np.linspace(0, math.pi / 2, (8, 4)[lod])
    joint = (3, 2)[lod]
    angles[joint] = weld
    half = [(0.225 * math.cos(a), 0.645 + 0.21 * math.sin(a), 0.125 + 0.20 * math.sin(a))
            for a in angles]
    hoop = half + [(-x, y, z) for x, y, z in reversed(half[:-1])]
    for sign in (-1, 1):
        x = sign * 0.225
        if lod:
            # Keep a horizontal tangent between the bends so the tube frame cannot flip across the armrest.
            m.pipe([(x, 0, -0.26), (x, 0.64, -0.19), (x, 0.645, -0.03),
                    (x, 0.645, 0.125), (x, 0, 0.26)], 0.018, ALUMINIUM, sides)
        else:
            for dx in (0, -sign * 0.023):
                a = x + dx
                m.pipe([(a, 0, -0.26), (a, 0.44, -0.20), (a, 0.60, -0.20),
                        (a, 0.63, -0.19), (a, 0.645, -0.16), (a, 0.645, 0.125),
                        (a, 0.63, 0.157), (a, 0.60, 0.17), (a, 0, 0.26)], 0.0115, ALUMINIUM, sides)
            m.pipe([(x, 0.42, -0.2), (x, 0.42, 0.2)], 0.011, ALUMINIUM, sides)
        top = hoop[joint if sign > 0 else -joint - 1]
        m.pipe([(top[0], 0.42, 0.16), (top[0], 0.46, 0.205), top], 0.009, ALUMINIUM, sides)
    m.pipe(hoop, 0.012, ALUMINIUM, sides)
    if not lod:
        m.pipe([(-0.22, 0.36, -0.21), (0.22, 0.36, -0.21)], 0.008, ALUMINIUM, sides)
    for z in ([0] if lod else np.linspace(-0.17, 0.17, 6)):
        m.box((0, 0.43, z), (0.425, 0.014, 0.40 if lod else 0.065), ALUMINIUM)
    base = m.matrix
    m.matrix = base @ Matrix.Translation((0, 0.68, 0.249)) @ Matrix.Rotation(0.197, 4, "X")
    for y in (-0.09, 0, 0.09):
        m.box((0, y, 0), (0.30, 0.069, 0.012), ALUMINIUM, 0 if lod else 0.004, 1)
        if not lod:
            # Rolled ribs on the inside of the backrest, open against the slat.
            for offset in (-0.024, -0.012, 0, 0.012, 0.024):
                strip = [(x, y + offset + dy, z) for x in (-0.145, 0.145)
                         for dy, z in ((-0.002, -0.006), (0, -0.007), (0.002, -0.006))]
                m.add(strip, [(0, 1, 4, 3), (1, 2, 5, 4)], ALUMINIUM, crease=20)
    m.matrix = base


def terrace_table(m, lod):
    m.box((0, 0.73, 0), (0.70, 0.028, 0.70), ALUMINIUM, 0 if lod else 0.005, 1)
    # Each edge has a U-shaped rail. The adjacent rails form paired legs.
    for sign in (-1, 1):
        if lod:
            for x in (-0.30, 0.30):
                m.box((x, 0.358, sign * 0.30), (0.038, 0.716, 0.038), ALUMINIUM)
            continue
        path = [(-0.315, 0), (-0.315, 0.635), (-0.307, 0.67), (-0.28, 0.695),
                (-0.245, 0.702), (0.245, 0.702), (0.28, 0.695), (0.307, 0.67), (0.315, 0.635), (0.315, 0)]
        m.pipe([(x, y, sign * 0.295) for x, y in path], 0.014, ALUMINIUM)
        m.pipe([(sign * 0.295, y, z) for z, y in path], 0.014, ALUMINIUM)


def terrace_group(m, lod, parasol):
    terrace_table(m, lod)
    # Keep chair offsets in sync with damage-kinds.ts.
    for k in range(4):
        a = TAU * k / 4 + (0.06, -0.09, 0.04, -0.05)[k]
        m.matrix = Matrix.Rotation(a, 4, "Y") @ Matrix.Translation((0, 0, 0.66 + (0.0, 0.05, 0.02, 0.07)[k]))
        terrace_chair(m, lod)
    m.matrix = Matrix.Identity(4)
    if parasol:
        terrace_parasol(m, lod)
    if lod == 0:
        # Cups and an ashtray
        china = Mat(PAINT, "#f0eee8", 0.18)
        for x, z in ((0.17, 0.10), (-0.14, -0.16)):
            m.lathe([(0.030, 0.744), (0.062, 0.750), (0.064, 0.754), (0.028, 0.750), (0.024, 0.756), (0.036, 0.800), (0.033, 0.800), (0.024, 0.765), (0, 0.763)], china, 14, (x, 0, z))


def terrace_set(m, lod):
    terrace_group(m, lod, True)


def terrace_open(m, lod):
    terrace_group(m, lod, False)


def terrace_parasol(m, lod):
    """Stands in the middle of the table and covers the whole set."""
    m.lathe([(0.019, 0.744), (0.019, 2.62), (0.012, 2.66), (0, 2.665)], Mat(WOOD, "#c79a62", 0.5, tile=0.6), (12, 5)[lod])
    canopy = Mat(FABRIC, "#ffffff", 0.9, mask=1.0, tile=0.35)
    r, eave, peak, val = 1.42, 2.12, 2.60, 0.15
    n = 8
    sub = (5, 1)[lod]
    ribs = [(math.cos(TAU * i / n), math.sin(TAU * i / n)) for i in range(n)]
    verts, faces, uvs = [(0, peak, 0)], [], [(0.0, 0.0)]
    rows = []
    for j in range(1, sub + 1):
        t = j / sub
        row = []
        for i in range(n):
            for h in range(2):
                a, b = ribs[i], ribs[(i + 1) % n]
                f = h / 2
                x, z = (a[0] + (b[0] - a[0]) * f) * r * t, (a[1] + (b[1] - a[1]) * f) * r * t
                sag = 0.05 * math.sin(math.pi * t) + (0.045 * t if h else 0)
                row.append(len(verts))
                verts.append((x, peak - (peak - eave) * t - sag + (0.02 if h and j == sub else 0), z))
                uvs.append((x / 0.35, z / 0.35))
        rows.append(row)
    w = 2 * n
    faces += [(0, rows[0][(i + 1) % w], rows[0][i]) for i in range(w)]
    for p, q in zip(rows, rows[1:]):
        faces += [(p[i], p[(i + 1) % w], q[(i + 1) % w], q[i]) for i in range(w)]
    hem = []
    for i, v in enumerate(rows[-1]):
        x, y, z = verts[v]
        hem.append(len(verts))
        verts.append((x * 1.005, y - val * (1.0 if i % 2 == 0 else 1.12), z * 1.005))
        uvs.append((i * 1.4, val / 0.35))
    faces += [(rows[-1][i], rows[-1][(i + 1) % w], hem[(i + 1) % w], hem[i]) for i in range(w)]
    m.add(verts, faces, canopy, uvs=uvs, crease=28)
    if lod == 0:
        for c, s_ in ribs:
            m.pipe([(c * 0.05, 2.54, s_ * 0.05), (c * r * 0.5, 2.265, s_ * r * 0.5), (c * r * 0.985, eave - 0.012, s_ * r * 0.985)], 0.007, Mat(WOOD, "#c79a62", 0.55), 4)
            m.pipe([(c * 0.03, 2.02, s_ * 0.03), (c * r * 0.5, 2.26, s_ * r * 0.5)], 0.006, Mat(WOOD, "#c79a62", 0.55), 4)
        m.lathe([(0.032, 1.99), (0.036, 2.0), (0.036, 2.05), (0.03, 2.06)], Mat(WOOD, "#b0824c", 0.5), 12)


# ------------------------------------------------------------------ what is left of them after a crash
# Each keeps the frame of the whole, so that it appears exactly where it was.


def anchor(m, lod):
    """Broken paving and sheared bolts where something stood."""
    rng = np.random.default_rng(3)
    n = (14, 8)[lod]
    rim = [(math.cos(a) * r, 0.004, math.sin(a) * r) for a, r in zip(np.linspace(0, TAU, n, False), rng.uniform(0.17, 0.30, n))]
    inner = [(x * 0.62, 0.012, z * 0.62) for x, _, z in rim]
    faces = [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    m.add(rim + inner, faces, Mat(STONE, "#6d6a64", 0.95, tile=0.4))
    m.add(inner, [tuple(reversed(range(n)))], Mat(SOIL, "#8d8478", 0.98, tile=0.5))
    rust = Mat(IRON, "#6a4a38", 0.7, 0.3, tile=0.2)
    for k in range(4):
        a = TAU * (k + 0.5) / 4
        h = (0.05, 0.028, 0.04, 0.022)[k]
        m.matrix = Matrix.Translation((math.cos(a) * 0.12, 0, math.sin(a) * 0.12)) @ Matrix.Rotation(0.25, 4, "X")
        m.lathe([(0.011, 0), (0.011, h), (0.004, h + 0.008), (0, h + 0.004)], rust, (8, 4)[lod])
    m.matrix = Matrix.Identity(4)


def tree_stump(m, lod):
    """Splintered foot of a snapped trunk, of radius 1 so that it can be scaled to the tree."""
    rng = np.random.default_rng(8)
    n = (18, 9)[lod]
    bark = Mat(WOOD, "#75695a", 0.95, tile=0.8)
    wood = Mat(WOOD, "#d9b98a", 0.85, tile=0.5)
    turn = np.linspace(0, TAU, n, False)
    foot = [(math.cos(a) * 1.35, 0.0, math.sin(a) * 1.35) for a in turn]
    # Torn higher on one side, where the trunk hung on longest.
    top = [(math.cos(a), 0.30 + 0.16 * math.cos(a) + rng.uniform(-0.06, 0.10), math.sin(a)) for a in turn]
    m.add(foot + top, [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)], bark, grain=1)
    ring = [(x * 0.55, y + rng.uniform(-0.12, 0.05), z * 0.55) for x, y, z in top]
    faces = [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)] + [(i + n, 2 * n, (i + 1) % n + n) for i in range(n)]
    m.add(top + ring + [(0, 0.20, 0)], faces, wood, crease=15, grain=1)
    if lod == 0:
        for _ in range(12):
            a, r = rng.uniform(0, TAU), rng.uniform(0.3, 0.9)
            x, z, h, w = math.cos(a) * r, math.sin(a) * r, rng.uniform(0.38, 0.62), rng.uniform(0.05, 0.10)
            m.add([(x - w, 0.2, z), (x + w, 0.2, z), (x + rng.uniform(-0.1, 0.1), h, z + rng.uniform(-0.1, 0.1)), (x, 0.2, z + w)], [(0, 1, 2), (1, 3, 2), (3, 0, 2)], wood, crease=10, grain=1)


def trash_bag(m, lod):
    n = (14, 7)[lod]
    skin = Mat(PLASTIC, "#1d2022", 0.32, tile=0.25)
    m.lathe([(0.10, 0), (0.19, 0.05), (0.205, 0.14), (0.15, 0.25), (0.04, 0.32), (0.028, 0.34), (0.055, 0.40), (0, 0.385)], skin, n, crease=25, squash=0.82)


def bench_leg(m, lod):
    side = [(0.27, 0.0), (0.33, 0.0), (0.30, 0.10), (0.265, 0.40), (0.33, 0.83), (0.295, 0.84), (0.215, 0.435), (-0.20, 0.405), (-0.215, 0.10), (-0.26, 0.0), (-0.19, 0.0), (-0.165, 0.10), (-0.15, 0.335), (0.0, 0.352), (0.20, 0.352), (0.245, 0.10)]
    m.extrude(side, 0.045, CAST, (0.007, 0)[lod])


def bench_seat(m, lod):
    for k, (z, y) in enumerate([(-0.225, 0.408), (-0.125, 0.421), (-0.025, 0.426), (0.075, 0.428), (0.17, 0.436)]):
        # One slat is gone and two have snapped short.
        if k == 0:
            continue
        w, x = ((1.8, 0), (1.15, -0.32), (1.8, 0), (1.42, 0.19))[k - 1]
        m.box((x, y + 0.018, z), (w, 0.036, 0.084), SLAT, (0.009, 0)[lod], 2, 0)


def bench_back(m, lod):
    for t, w, x in ((0.18, 1.8, 0), (0.46, 1.8, 0), (0.74, 1.3, -0.25)):
        m.matrix = Matrix.Translation((x, 0.44 + t * 0.44, 0.216 + t * 0.075)) @ Matrix.Rotation(0.165, 4, "X")
        m.box((0, 0, 0), (w, 0.098, 0.032), SLAT, (0.009, 0)[lod], 2, 0)
    m.matrix = Matrix.Identity(4)


def planter_shard(m, lod):
    """A quarter of the pot, broken along ragged lines."""
    rng = np.random.default_rng(12)
    profile = [(0.34, 0.0), (0.40, 0.10), (0.44, 0.30), (0.50, 0.60), (0.515, 0.69)]
    n = (8, 3)[lod]
    rows, verts = len(profile), []
    jag = rng.uniform(-0.09, 0.09, (rows, 2))
    for thick in (0.0, 0.075):
        for j, (r, y) in enumerate(profile):
            for i in range(n + 1):
                a = -math.pi / 4 + math.pi / 2 * i / n + (jag[j][0] if i == 0 else jag[j][1] if i == n else 0)
                verts.append((math.sin(a) * (r - thick), y, math.cos(a) * (r - thick)))
    w, inner = n + 1, rows * (n + 1)
    faces = []
    for j in range(rows - 1):
        for i in range(n):
            q = j * w + i
            faces += [(q, q + 1, q + 1 + w, q + w), (q + inner + w, q + 1 + w + inner, q + 1 + inner, q + inner)]
        for i in (0, n):
            q = j * w + i
            side = (q, q + w, q + w + inner, q + inner)
            faces.append(side if i == 0 else tuple(reversed(side)))
    for i in range(n):
        faces.append((i + inner, i + 1 + inner, i + 1, i))
        q = (rows - 1) * w + i
        faces.append((q, q + 1, q + 1 + inner, q + inner))
    m.add(verts, faces, CONCRETE, crease=30)


def planter_soil(m, lod):
    """The heap the pot leaves behind, with its plant."""
    rng = np.random.default_rng(4)
    n = (20, 9)[lod]
    rows = [[(math.cos(a) * r * k, y * k2, math.sin(a) * r * k) for a, k, k2 in zip(np.linspace(0, TAU, n, False), rng.uniform(0.85, 1.15, n), rng.uniform(0.85, 1.15, n))] for r, y in ((0.72, 0.0), (0.50, 0.11), (0.28, 0.24))]
    verts = [p for row in rows for p in row] + [(0, 0.29, 0)]
    faces = [(j * n + i, (j + 1) * n + i, (j + 1) * n + (i + 1) % n, j * n + (i + 1) % n) for j in range(2) for i in range(n)]
    faces += [(2 * n + i, 3 * n, 2 * n + (i + 1) % n) for i in range(n)]
    m.add(verts, faces, Mat(SOIL, "#ffffff", 0.97, tile=0.7), crease=60)
    count, big = ((1.0, 1.0), (0.36, 1.55))[lod]
    for only, height, radius, leaves, size, cell, squash, up in ((1, 0.52, 0.42, 90, 0.30, 0, 0.7, 0.3), (2, 0.42, 0.42, 80, 0.30, 1, 0.6, 0.3), (3, 0.46, 0.38, 70, 0.42, 2, 0.5, 0.7)):
        m.only = only
        foliage_ball(m, (0.12, height, -0.06), radius, int(leaves * count), size * big, cell, 20 + only, squash, up)
    m.only = 0


PIECES = [
    ("anchor", anchor), ("tree_stump", tree_stump), ("trash_bag", trash_bag), ("bench_leg", bench_leg),
    ("bench_seat", bench_seat), ("bench_back", bench_back), ("planter_shard", planter_shard), ("planter_soil", planter_soil),
    ("terrace_table", terrace_table), ("terrace_chair", terrace_chair), ("terrace_parasol", terrace_parasol),
]  # fmt: skip


FURNITURE = [
    ("lamp_wall", lamp_wall), ("lamp_post", lamp_post), ("lamp_eix", lamp_eix), ("bench", bench), ("bin", bin_), ("bollard", bollard),
    ("container", container), ("signal", signal), ("sign", sign), ("bus_shelter", bus_shelter), ("bus_pole", bus_pole),
    ("bus_shelter_glass", bus_shelter_glass), ("planter", planter), ("fountain", fountain), ("hydrant", hydrant),
    ("terrace_set", terrace_set), ("terrace_open", terrace_open), ("tree_pit", tree_pit),
]  # fmt: skip


def write_furniture(file, models):
    nodes = []
    for name, build in models:
        for lod in (0, 1):
            if lod and name in ("bus_shelter_glass", "tree_pit"):
                continue
            m = Model()
            build(m, lod)
            pos, nrm, uv, tint, kind, surf, idx = m.arrays()
            if not np.all(np.linalg.norm(nrm, axis=1) > 0.99):
                raise ValueError(f"Invalid vertex normal in {name}_lod{lod}")
            u8 = lambda a: np.clip(np.round(a), 0, 255).astype(np.uint8)
            nodes.append((f"{name}_lod{lod}", {}, idx, [
                ("POSITION", pos.astype(np.float32), False), ("NORMAL", pack_normals(nrm), True), ("TEXCOORD_0", uv.astype(np.float32), False),
                ("_TINT", u8(tint), True), ("_KIND", u8(kind), False), ("_SURF", u8(surf), True),
            ]))
            print(f"FURNITURE {name}_lod{lod} triangles={len(idx)} vertices={len(pos)} size={np.round(np.ptp(pos, 0), 2).tolist()}")
    write_glb(os.path.join(MODELS, file), nodes)


def build_furniture():
    write_furniture("props_furniture.glb", FURNITURE)


def build_pieces():
    write_furniture("props_pieces.glb", PIECES)


# Billboards are rendered from the tree textures, so the order matters.
STEPS = {
    "tree-textures": build_tree_textures,
    "furniture-textures": build_furniture_textures,
    "trees": build_trees,
    "furniture": build_furniture,
    "pieces": build_pieces,
}

if __name__ == "__main__":
    wanted = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else list(STEPS)
    for step in wanted:
        STEPS[step]()
