"""Source of public/models/car.glb and car-parked.glb: the Vallesa 1.4, an invented compact hatchback.

Run: Blender --background --python tools/blender/car.py

Blender frame: X right, Y forward, Z up, origin at ground level midway between the axles.
The glTF exporter turns that into X right, Y up, -Z forward.

Two Catmull-Clark cages (lower body, greenhouse) with semi-sharp creases define the shape. Every panel is
a region of the subdivided surface, cut in the surface's own unrolled domain, so neighbouring panels share
one continuous surface and its normals while keeping real shut gaps between them.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
OUT = os.path.join(ROOT, "public", "models")
FONTS = os.path.join(bpy.utils.resource_path("LOCAL"), "datafiles", "fonts")

LENGTH, WIDTH, HEIGHT = 4.05, 1.78, 1.46
AXLE = 1.28
HUB_X = 0.76
WHEEL_R, WHEEL_W = 0.315, 0.205
NOSE, TAIL = 2.08, -1.97
ARCH_R = 0.362
GAP, EDGE = 0.004, 0.0016
LEVELS = 4
K = 2**LEVELS


def smooth(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3 - 2 * t)


def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


# ---------------------------------------------------------------- materials


def material(name, color, rough=0.5, metal=0.0, coat=0.0, alpha=1.0, emit=0.0, two_sided=False):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Alpha"].default_value = alpha
    if coat:
        b.inputs["Coat Weight"].default_value = coat
        b.inputs["Coat Roughness"].default_value = 0.04
    if emit:
        b.inputs["Emission Color"].default_value = (*color, 1)
        b.inputs["Emission Strength"].default_value = emit
    if alpha < 1:
        m.surface_render_method = "BLENDED"
    m.use_backface_culling = not two_sided
    return m


def make_materials():
    M = {}

    def add(name, *a, **k):
        M[name] = material(name, *a, **k)

    add("paint", (0.262, 0.012, 0.009), 0.24, 0.2, coat=1.0)
    add("trim", (0.018, 0.018, 0.019), 0.62)
    add("trim_gloss", (0.008, 0.008, 0.009), 0.08)
    add("shell", (0.006, 0.006, 0.006), 0.95)
    add("chrome", (0.78, 0.79, 0.8), 0.12, 1.0)
    add("letters", (0.78, 0.79, 0.8), 0.15, 1.0)
    add("glass", (0.012, 0.016, 0.015), 0.03, alpha=0.42)
    add("glass_inside", (0.012, 0.016, 0.015), 0.03, alpha=0.1)
    add("lens_clear", (0.03, 0.03, 0.032), 0.03, alpha=0.1)
    add("lens_red", (0.42, 0.004, 0.006), 0.05, alpha=0.62)
    add("lamp_housing", (0.05, 0.05, 0.055), 0.4, 0.4)
    add("lamp_amber", (0.55, 0.17, 0.02), 0.3)
    add("lamp_head", (0.85, 0.88, 0.92), 0.15)
    add("lamp_beam", (0.42, 0.45, 0.5), 0.06, 0.9)
    add("lamp_tail", (0.5, 0.01, 0.012), 0.25)
    add("lamp_brake", (0.45, 0.008, 0.01), 0.25)
    add("lamp_reverse", (0.8, 0.82, 0.84), 0.25)
    add("mirror", (0.85, 0.87, 0.88), 0.02, 1.0)
    add("plate", (0.82, 0.82, 0.8), 0.35)
    add("ink", (0.012, 0.012, 0.014), 0.5)
    add("rubber", (0.014, 0.014, 0.015), 0.85)
    add("rim", (0.5, 0.51, 0.53), 0.26, 0.9)
    add("rim_dark", (0.035, 0.036, 0.04), 0.35, 0.5)
    add("disc", (0.33, 0.33, 0.34), 0.35, 1.0)
    add("caliper", (0.16, 0.16, 0.17), 0.5, 0.5)
    add("fabric", (0.035, 0.037, 0.042), 0.95)
    add("fabric_light", (0.1, 0.105, 0.115), 0.95)
    add("cabin", (0.048, 0.048, 0.051), 0.7)
    add("dash", (0.058, 0.058, 0.062), 0.72)
    add("leather", (0.036, 0.036, 0.038), 0.55)
    add("accent", (0.42, 0.42, 0.43), 0.32, 0.9)
    add("carpet", (0.02, 0.02, 0.022), 1.0)
    add("screen", (0.01, 0.012, 0.016), 0.1)
    add("lens_dull", (0.7, 0.7, 0.68), 0.4)
    add("lamp_red_dash", (0.4, 0.02, 0.02), 0.4)
    add("gauge_face", (0.006, 0.006, 0.007), 0.45)
    add("gauge_ink", (0.8, 0.82, 0.85), 0.6, emit=0.6)
    # Drawn by CarVisual.tsx, each over its own unit square.
    for name in ("gauge_speed", "gauge_rpm", "gauge_boost", "gate"):
        add(name, (0.006, 0.006, 0.007), 0.45)
    add("stitch", (0.34, 0.32, 0.29), 0.9)
    add("needle", (0.9, 0.12, 0.03), 0.5, emit=0.8)
    add("headliner", (0.42, 0.42, 0.41), 0.95)
    add("exhaust", (0.35, 0.34, 0.33), 0.35, 1.0)
    nodes, links = M["rubber"].node_tree.nodes, M["rubber"].node_tree.links
    image, bump = nodes.new("ShaderNodeTexImage"), nodes.new("ShaderNodeNormalMap")
    image.image = tread_normals()
    links.new(image.outputs[0], bump.inputs["Color"])
    links.new(bump.outputs[0], nodes["Principled BSDF"].inputs["Normal"])
    return M


# ---------------------------------------------------------------- mesh accumulation


class Mesh:
    """Triangles and quads with explicit vertex normals."""

    def __init__(self):
        self.v, self.n, self.t, self.f, self.m = [], [], [], [], []
        self.count = 0

    def add(self, v, n, f, mat, uv=None):
        v = np.asarray(v, float).reshape(-1, 3)
        n = unit(np.asarray(n, float).reshape(-1, 3))
        uv = np.zeros((len(v), 2)) if uv is None else np.asarray(uv, float)
        # Two-sided sheets are listed as a face and its reverse; the reverse gets its own vertices.
        f, seen, back = [tuple(int(i) for i in q) for q in f], set(), []
        for k, q in enumerate(f):
            s = frozenset(q)
            if s in seen:
                f[k] = tuple(len(v) + len(back) + i for i in range(len(q)))
                back.extend(q)
            seen.add(s)
        if back:
            v, n, uv = np.vstack([v, v[back]]), np.vstack([n, -n[back]]), np.vstack([uv, uv[back]])
        self.v.append(v)
        self.n.append(n)
        self.t.append(uv)
        o = self.count
        self.f.extend(tuple(i + o for i in face) for face in f)
        self.m.extend([mat] * len(f))
        self.count += len(v)

    def merge(self, other, matrix=None):
        if not other.count:
            return
        v, n, t = np.vstack(other.v), np.vstack(other.n), np.vstack(other.t)
        flip = False
        if matrix is not None:
            a = np.array(matrix)
            v = v @ a[:3, :3].T + a[:3, 3]
            n = unit(n @ np.linalg.inv(a[:3, :3]))
            flip = np.linalg.det(a[:3, :3]) < 0
        o = self.count
        self.v.append(v)
        self.n.append(n)
        self.t.append(t)
        self.f.extend(tuple(i + o for i in (reversed(f) if flip else f)) for f in other.f)
        self.m.extend(other.m)
        self.count += len(v)

    def merge_both(self, other):
        self.merge(other)
        self.merge(other, Matrix.Scale(-1, 4, (1, 0, 0)))

    def build(self, name, materials, sky=None):
        """sky: open share of the sky at each vertex, stored as the vertex colour."""
        me = bpy.data.meshes.new(name)
        v, n, t = np.vstack(self.v), np.vstack(self.n), np.vstack(self.t)
        me.from_pydata(v.tolist(), [], self.f)
        names = sorted(set(self.m))
        for k in names:
            me.materials.append(materials[k])
        me.polygons.foreach_set("material_index", [names.index(k) for k in self.m])
        me.polygons.foreach_set("use_smooth", [True] * len(me.polygons))
        layer = me.uv_layers.new(name="UVMap")
        idx = np.empty(len(me.loops), int)
        me.loops.foreach_get("vertex_index", idx)
        layer.data.foreach_set("uv", t[idx].ravel())
        if sky is not None:
            shade = me.color_attributes.new("sky", "BYTE_COLOR", "POINT")
            shade.data.foreach_set("color", np.c_[sky, sky, sky, np.ones(len(sky))].ravel())
            me.color_attributes.active_color = shade
        me.normals_split_custom_set_from_vertices(n.tolist())
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob

    def triangles(self):
        return sum(len(f) - 2 for f in self.f)


def add_solid(mesh, verts, faces, mat, angle=35.0, uv=None):
    """Adds a mesh whose normals are smoothed across edges flatter than `angle`."""
    verts = np.asarray(verts, float)
    fn, area = [], []
    for f in faces:
        p = verts[list(f)]
        c = np.zeros(3)
        for i in range(1, len(f) - 1):
            c += np.cross(p[i] - p[0], p[i + 1] - p[0])
        a = np.linalg.norm(c)
        area.append(a)
        fn.append(c / a if a > 1e-14 else np.zeros(3))
    around = {}
    for i, f in enumerate(faces):
        for k in f:
            around.setdefault(k, []).append(i)
    limit = math.cos(math.radians(angle))
    V, N, F, T, seen = [], [], [], [], {}
    for i, f in enumerate(faces):
        if area[i] <= 1e-14:
            continue
        out = []
        for c, k in enumerate(f):
            n = np.zeros(3)
            for j in around[k]:
                if fn[j] @ fn[i] >= limit:
                    n += fn[j] * area[j]
            n = unit(n)
            t = (0.0, 0.0) if uv is None else tuple(uv[i][c])
            key = (k, *np.round(n, 3), *np.round(t, 5))
            if key not in seen:
                seen[key] = len(V)
                V.append(verts[k])
                N.append(n)
                T.append(t)
            out.append(seen[key])
        F.append(out)
    mesh.add(V, N, F, mat, T)


def loft(rings, closed=True, caps=(True, True)):
    """Rings of equal length joined with quads; outward when rings turn counter-clockwise about the loft direction."""
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = []
    for i in range(len(rings) - 1):
        for j in range(n if closed else n - 1):
            k = (j + 1) % n
            faces.append((i * n + j, i * n + k, (i + 1) * n + k, (i + 1) * n + j))
    if closed and caps[0]:
        faces.append(tuple(reversed(range(n))))
    if closed and caps[1]:
        faces.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
    return verts, faces


def superellipse(center, a_axis, b_axis, a, b, power=2.0, count=24):
    c, u, w = (np.asarray(x, float) for x in (center, a_axis, b_axis))
    out = []
    for i in range(count):
        t = 2 * math.pi * i / count
        ct, st = math.cos(t), math.sin(t)
        out.append(
            c
            + u * a * math.copysign(abs(ct) ** (2 / power), ct)
            + w * b * math.copysign(abs(st) ** (2 / power), st)
        )
    return out


def tube(path, radius, count=8, caps=True):
    path = [np.asarray(p, float) for p in path]
    radii = radius if isinstance(radius, (list, tuple)) else [radius] * len(path)
    rings, ref = [], None
    for i, p in enumerate(path):
        d = unit(path[min(i + 1, len(path) - 1)] - path[max(i - 1, 0)])
        if ref is None:
            ref = np.array([0, 0, 1.0]) if abs(d[2]) < 0.8 else np.array([1.0, 0, 0])
        a = unit(np.cross(d, ref))
        b = np.cross(d, a)
        ref = -b if np.dot(-b, ref) > 0 else b
        rings.append(superellipse(p, a, np.cross(d, a), radii[i], radii[i], 2, count))
    return loft(rings, True, (caps, caps))


def lathe(profile, segments, axis="x"):
    """Revolves (axial, radius) points; the outside is to the left of the profile direction seen with radius up."""
    verts, faces = [], []
    n = len(profile)
    for i in range(segments):
        t = 2 * math.pi * i / segments
        c, s = math.cos(t), math.sin(t)
        for a, r in profile:
            verts.append((a, r * c, r * s) if axis == "x" else (r * c, a, -r * s) if axis == "y" else (r * c, r * s, a))
    for i in range(segments):
        k = (i + 1) % segments
        for j in range(n - 1):
            q = [i * n + j, k * n + j, k * n + j + 1, i * n + j + 1]
            if profile[j][1] < 1e-9:
                q = [q[0], q[2], q[3]]
            elif profile[j + 1][1] < 1e-9:
                q = [q[0], q[1], q[2]]
            faces.append(tuple(q))
    return verts, faces


def rounded_box(size, radius, segments=2, matrix=None):
    if max(size) < .1:
        segments = 1
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    bmesh.ops.bevel(bm, geom=bm.edges[:], offset=radius, segments=segments, profile=0.5, affect="EDGES", clamp_overlap=True)
    if matrix is not None:
        bmesh.ops.transform(bm, matrix=matrix, verts=bm.verts)
    bm.verts.index_update()
    v = [tuple(p.co) for p in bm.verts]
    f = [tuple(p.index for p in q.verts) for q in bm.faces]
    bm.free()
    return v, f


def frame(origin, x, y):
    """Matrix with columns x, y, x cross y."""
    x, y = unit(x), np.asarray(y, float)
    z = unit(np.cross(x, y))
    y = np.cross(z, x)
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, y, z, origin
    return Matrix(m.tolist())


# ---------------------------------------------------------------- subdivision surfaces


class Patch:
    """One rectangular chart of a subdivided cage, sampled on a dense grid addressed by cage indices (u, v)."""

    def __init__(self, P, flip):
        self.P, self.flip = P, flip
        self.finish()

    def finish(self):
        P = self.P
        du, dv = np.gradient(P, axis=0), np.gradient(P, axis=1)
        n = np.cross(du, dv) * (-1 if self.flip else 1)
        self.N = unit(n)
        self.nu, self.nv = (P.shape[0] - 1) / K, (P.shape[1] - 1) / K
        su = np.linalg.norm(np.diff(P, axis=0), axis=2).mean(1)
        sv = np.linalg.norm(np.diff(P, axis=1), axis=2).mean(0)
        self.S, self.T = np.r_[0, np.cumsum(su)], np.r_[0, np.cumsum(sv)]
        self.gu, self.gv = np.arange(P.shape[0]) / K, np.arange(P.shape[1]) / K
        self.bvh = None

    def st(self, u, v):
        """Unrolled metres; extrapolates linearly past the chart so cutting shapes may overshoot."""
        s = np.interp(u, self.gu, self.S) + np.minimum(u, 0) * 0.2 + np.maximum(u - self.nu, 0) * 0.2
        t = np.interp(v, self.gv, self.T) + np.minimum(v, 0) * 0.05 + np.maximum(v - self.nv, 0) * 0.05
        return np.stack([s, t], -1)

    def uv(self, st):
        return np.interp(st[:, 0], self.S, self.gu), np.interp(st[:, 1], self.T, self.gv)

    def sample(self, u, v):
        x = np.clip(np.asarray(u, float) * K, 0, self.P.shape[0] - 1.000001)
        y = np.clip(np.asarray(v, float) * K, 0, self.P.shape[1] - 1.000001)
        i, j = x.astype(int), y.astype(int)
        a, b = (x - i)[..., None], (y - j)[..., None]

        def mix(A):
            return (A[i, j] * (1 - a) + A[i + 1, j] * a) * (1 - b) + (A[i, j + 1] * (1 - a) + A[i + 1, j + 1] * a) * b

        return mix(self.P), unit(mix(self.N))

    def at(self, st):
        return self.sample(*self.uv(np.atleast_2d(st)))

    def cast(self, origin, direction):
        if self.bvh is None:
            nu, nv = self.P.shape[:2]
            idx = np.arange(nu * nv).reshape(nu, nv)
            q = np.stack([idx[:-1, :-1], idx[1:, :-1], idx[1:, 1:], idx[:-1, 1:]], -1).reshape(-1, 4)
            self.bvh = BVHTree.FromPolygons(self.P.reshape(-1, 3).tolist(), q.tolist())
        loc, _, face, _ = self.bvh.ray_cast(Vector(origin), Vector(direction))
        if loc is None:
            return None
        i, j = divmod(face, self.P.shape[1] - 1)
        p = self.P[i, j]
        e, f = self.P[i + 1, j] - p, self.P[i, j + 1] - p
        d = np.array(loc) - p
        a, b = np.linalg.lstsq(np.stack([e, f], 1), d, rcond=None)[0]
        return (i + min(max(a, 0), 1)) / K, (j + min(max(b, 0), 1)) / K

    def look(self, view, a, b):
        """(u, v) of the surface point seen at (a, b): side -> (y, z), front/rear -> (x, z), top -> (x, y)."""

        def ray(da):
            if view == "side":
                return self.cast((4, a, b + da), (-1, 0, 0))
            if view == "front":
                return self.cast((a, 6, b + da), (0, -1, 0))
            if view == "rear":
                return self.cast((a, -6, b + da), (0, 1, 0))
            return self.cast((a, b + da, 6), (0, 0, -1))

        for k in range(60):
            for s in (1, -1) if k else (1,):
                hit = ray(-s * k * 0.004)
                if hit:
                    u, v = hit
                    if k and view != "top":
                        v = self.nv + k * 0.08 if s > 0 else -k * 0.08
                    return u, v
        raise ValueError(f"{view} ({a}, {b}) misses the surface")

    def points(self, pts):
        """Mixed list of ('uv'|'side'|'front'|'rear'|'top', a, b) to unrolled metres."""
        out = []
        for kind, a, b in pts:
            u, v = (a, b) if kind == "uv" else self.look(kind, a, b)
            out.append(self.st(np.float64(u), np.float64(v)))
        return np.array(out)


def subdivide(name, drum, lid, corner, creases_drum, creases_lid):
    """drum[u][v] runs from the front centre line round the right side to the rear centre line; lid closes its top."""
    nu, nv = drum.shape[:2]
    ni = nu - 2 * corner
    keys, verts = {}, []

    def canonical(chart, a, b):
        if chart == "l":
            if a == 0:
                return "d", b, nv - 1
            if a == ni - 1:
                return "d", nu - 1 - b, nv - 1
            if b == corner:
                return "d", corner + a, nv - 1
        return chart, a, b

    def vertex(chart, a, b, side):
        chart, a, b = canonical(chart, a, b)
        p = drum[a, b] if chart == "d" else lid[a, b]
        centre = a in (0, nu - 1) if chart == "d" else b == 0
        k = (chart, a, b, 1 if centre else side)
        if k not in keys:
            keys[k] = len(verts)
            verts.append((0.0 if centre else side * p[0], p[1], p[2]))
        return keys[k]

    faces, mats, uvs = [], [], []
    for side in (1, -1):
        for chart, na, nb in (("d", nu, nv), ("l", ni, corner + 1)):
            for a in range(na - 1):
                for b in range(nb - 1):
                    q = [(a, b), (a, b + 1), (a + 1, b + 1), (a + 1, b)]
                    if chart == "l":
                        q.reverse()
                    if side < 0:
                        q.reverse()
                    faces.append([vertex(chart, *c, side) for c in q])
                    mats.append(2 if side < 0 else 0 if chart == "d" else 1)
                    uvs.extend((c[0] / 64, c[1] / 64) for c in q)
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    for _ in range(3):
        me.materials.append(None)
    me.polygons.foreach_set("material_index", mats)
    layer = me.uv_layers.new(name="UVMap")
    layer.data.foreach_set("uv", np.array(uvs).ravel())
    edges = {tuple(sorted(e.vertices)): e.index for e in me.edges}
    crease = np.zeros(len(me.edges))
    for chart, lines in (("d", creases_drum), ("l", creases_lid)):
        for (a0, b0), (a1, b1), w in lines:
            for side in (1, -1):
                e = tuple(sorted((vertex(chart, a0, b0, side), vertex(chart, a1, b1, side))))
                if e in edges:
                    crease[edges[e]] = w
    me.attributes.new("crease_edge", "FLOAT", "EDGE").data.foreach_set("value", crease)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    mod = ob.modifiers.new("subdivision", "SUBSURF")
    mod.levels = mod.render_levels = LEVELS
    mod.uv_smooth = "NONE"
    mod.use_limit_surface = True
    dg = bpy.context.evaluated_depsgraph_get()
    ev = ob.evaluated_get(dg).to_mesh()
    co = np.empty(len(ev.vertices) * 3)
    ev.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    vi = np.empty(len(ev.loops), int)
    ev.loops.foreach_get("vertex_index", vi)
    uv = np.empty(len(ev.loops) * 2)
    ev.uv_layers[0].data.foreach_get("uv", uv)
    grid = np.rint(uv.reshape(-1, 2) * 64 * K).astype(int)
    mi = np.empty(len(ev.polygons), int)
    ev.polygons.foreach_get("material_index", mi)
    total = np.empty(len(ev.polygons), int)
    ev.polygons.foreach_get("loop_total", total)
    loop_mat = np.repeat(mi, total)
    out = []
    for m, shape in ((0, (nu, nv)), (1, (ni, corner + 1))):
        P = np.full(((shape[0] - 1) * K + 1, (shape[1] - 1) * K + 1, 3), np.nan)
        s = loop_mat == m
        P[grid[s, 0], grid[s, 1]] = co[vi[s]]
        assert not np.isnan(P).any(), f"{name}: subdivision grid has holes"
        out.append(P)
    bpy.data.objects.remove(ob)
    out[0][0, :, 0] = out[0][-1, :, 0] = 0
    out[1][:, 0, 0] = 0
    return Patch(out[0], True), Patch(out[1], False)


# ---------------------------------------------------------------- the two cages


def drum_points(plan, z, d):
    """Rows of the drum: the plan outline drawn in by d and lifted to z, both (points, rows)."""
    tangent = np.gradient(plan, axis=0)
    normal = unit(np.stack([-tangent[:, 1], tangent[:, 0]], -1))
    normal[0], normal[-1] = (0, 1), (0, -1)
    drum = np.zeros((*z.shape, 3))
    drum[..., :2] = plan[:, None] - normal[:, None] * d[..., None]
    drum[..., 2] = z
    return drum


def house_points(base, top, rows, bulge):
    """Rows of a greenhouse drum between two outlines, swelling between them."""
    drum = np.zeros((len(base), rows, 3))
    for v in range(rows):
        t = v / (rows - 1)
        p = base * (1 - t) + top * t
        out = unit(np.gradient(p[:, :2], axis=0) @ np.array([[0, 1], [-1, 0]]))
        out[0], out[-1] = (0, 1), (0, -1)
        swell = 4 * t * (1 - t) * bulge
        p = p.copy()
        p[:, :2] += out * swell * .8
        p[:, 2] += swell * .6
        p[0, 0] = p[-1, 0] = 0
        drum[:, v] = p
    return drum


def lid_points(drum, c, ys, zs, power, reach, ridge=0.0):
    """Lid over a drum: zs is the height of the centre line at ys, falling to the drum's edge."""
    nu = len(drum)
    ni = nu - 2 * c
    lid = np.zeros((ni, c + 1, 3))
    side = drum[c:nu - c, -1]
    for i in range(ni):
        for j in range(c + 1):
            r = j / c
            fy = drum[j, -1, 1] - drum[c, -1, 1]
            by = drum[nu - 1 - j, -1, 1] - drum[nu - 1 - c, -1, 1]
            y = side[i, 1] + fy * max(0, 1 - i / reach) ** 1.3 + by * max(0, 1 - (ni - 1 - i) / reach) ** 1.3
            crown = np.interp(y, ys, zs) + (ridge if j <= 2 else 0)
            lid[i, j] = (side[i, 0] * r, y, crown - (crown - side[i, 2]) * r**power)
    return lid


def lower_cage():
    plan = np.array([
        (0, 2.08), (.21, 2.076), (.42, 2.05), (.60, 1.985), (.735, 1.865),
        (.805, 1.72), (.845, 1.56), (.866, 1.42), (.875, 1.28), (.880, 1.10), (.885, .92), (.888, .72),
        (.89, .45), (.89, .15), (.89, -.15), (.89, -.45), (.89, -.72), (.887, -.95), (.882, -1.12),
        (.876, -1.28), (.864, -1.43), (.838, -1.58), (.79, -1.72),
        (.715, -1.835), (.585, -1.91), (.41, -1.95), (.205, -1.968), (0, -1.97),
    ])
    zf = np.array([.175, .195, .26, .355, .465, .57, .655, .708, .748, .785, .815])
    zs = np.array([.165, .19, .25, .35, .51, .665, .762, .805, .848, .895, .932])
    zr = np.array([.235, .26, .32, .41, .52, .625, .725, .825, .90, .96, 1.005])
    df = np.array([.10, .045, .015, .003, 0, .006, .018, .030, .052, .085, .125])
    ds = np.array([.10, .058, .040, .008, .033, .027, .014, 0, .024, .046, .078])
    dr = np.array([.12, .06, .02, .003, 0, .008, .022, .036, .055, .085, .125])
    y = plan[:, 1:2]
    front, rear = smooth((y - .75) / 1.2), smooth((-.15 - y) / 1.7)
    frontd, reard = smooth((y - 1.2) / .7), smooth((-1.2 - y) / .6)
    z = zs + (zf - zs) * front + (zr - zs) * rear
    # The lower door crease climbs towards the rear wheel.
    z[:, 3] += .075 * smooth((.70 - y[:, 0]) / 1.5) * (1 - smooth((-.95 - y[:, 0]) / .5))
    d = ds + (df - ds) * frontd + (dr - ds) * reard
    nu, c = len(plan), 4
    drum = drum_points(plan, z, d)
    hood_y = [-2, .55, .8, .95, 1.1, 1.28, 1.40, 1.55, 1.72, 1.87, 1.97, 2.2]
    hood_z = [.968, .968, .970, .966, .955, .940, .927, .908, .882, .850, .813, .76]
    lid = lid_points(drum, c, hood_y, hood_z, 2.6, 7, .007)
    creases = [((u, 7), (u + 1, 7), .66 if 7 <= u <= 21 else .36) for u in range(4, nu - 5)]
    creases += [((u, 3), (u + 1, 3), .58) for u in range(9, 19)]
    creases += [((u, 1), (u + 1, 1), .4) for u in range(nu - 1)]
    lines = [((i, 2), (i + 1, 2), .3) for i in range(1, 8)]
    return subdivide("lower_cage", drum, lid, c, creases, lines)


def greenhouse_cage():
    base = np.array([
        (0, 1.07, .90), (.22, 1.055, .90), (.43, 1.0, .895), (.60, .91, .89), (.70, .80, .88),
        (.76, .66, .87), (.78, .48, .87), (.79, .25, .87), (.793, 0, .87), (.793, -.25, .87), (.79, -.5, .875),
        (.782, -.75, .88), (.766, -1.0, .885), (.742, -1.2, .89), (.71, -1.40, .90), (.658, -1.58, .91),
        (.59, -1.70, .92), (.46, -1.765, .925), (.31, -1.80, .93), (.155, -1.815, .93), (0, -1.82, .93),
    ])
    top = np.array([
        (0, .20, 1.40), (.17, .195, 1.398), (.33, .17, 1.392), (.46, .12, 1.382), (.545, .04, 1.368),
        (.582, -.06, 1.36), (.598, -.17, 1.358), (.606, -.29, 1.358), (.61, -.42, 1.358), (.611, -.55, 1.358),
        (.610, -.68, 1.356), (.606, -.81, 1.352), (.60, -.93, 1.347), (.59, -1.04, 1.341), (.575, -1.15, 1.334),
        (.553, -1.25, 1.328), (.52, -1.33, 1.326), (.40, -1.375, 1.336), (.27, -1.395, 1.345), (.135, -1.405, 1.349),
        (0, -1.41, 1.35),
    ])
    nu, nv, c = len(base), 7, 4
    drum = house_points(base, top, nv, .020)
    ry = [-1.41, -1.2, -1.0, -.7, -.4, -.15, .05, .20]
    rz = [1.36, 1.401, 1.428, 1.454, 1.46, 1.449, 1.426, 1.40]
    lid = lid_points(drum, c, ry, rz, 2.8, 5)
    creases = [((u, nv - 1), (u + 1, nv - 1), .32) for u in range(nu - 1)]
    creases += [((u, v), (u, v + 1), .2) for u in (4, 16) for v in range(nv - 1)]
    return subdivide("greenhouse_cage", drum, lid, c, creases, [])


def fit(lower, hood, house, roof):
    """Flares the arches, then stretches the subdivided surfaces onto the contract dimensions."""
    for hub in (AXLE, -AXLE):
        r = np.hypot(lower.P[..., 1] - hub, lower.P[..., 2] - WHEEL_R)
        w = np.where(r < ARCH_R, 1, np.exp(-(((r - ARCH_R) / .05) ** 2)))
        w = w * smooth((lower.P[..., 0] - .5) / .25)
        lower.P[..., 0] += .013 * w
    lo = lower.P
    y0, y1, x1 = lo[..., 1].min(), lo[..., 1].max(), lo[..., 0].max()
    z1, base = roof.P[..., 2].max(), .5
    for patch in (lower, hood, house, roof):
        P = patch.P
        P[..., 0] *= WIDTH / 2 / x1
        P[..., 1] = TAIL + (P[..., 1] - y0) * (NOSE - TAIL) / (y1 - y0)
        z = P[..., 2]
        P[..., 2] = np.where(z > base, base + (z - base) * (HEIGHT - base) / (z1 - base), z)
        patch.finish()


# ---------------------------------------------------------------- cutting shapes in the unrolled domain


def round_corners(P, radii, step=.045, closed=True):
    P = np.asarray(P, float)
    n = len(P)
    if not isinstance(radii, (list, tuple)):
        radii = [radii] * n
    out = []
    for i in range(n):
        p, a, b = P[i], P[i - 1], P[(i + 1) % n]
        r = radii[i]
        la, lb = np.linalg.norm(a - p), np.linalg.norm(b - p)
        if r <= 0 or min(la, lb) < 1e-9 or (not closed and i in (0, n - 1)):
            out.append(p)
            continue
        da, db = (a - p) / la, (b - p) / lb
        half = math.acos(max(-1, min(1, da @ db))) / 2
        if half > 1.55:
            out.append(p)
            continue
        t = min(r / math.tan(half), .48 * la, .48 * lb)
        r = t * math.tan(half)
        centre = p + unit(da + db) * r / math.sin(half)
        s, e = p + da * t - centre, p + db * t - centre
        sweep = math.pi - 2 * half
        k = max(2, int(math.ceil(sweep / .26)))
        sign = 1 if s[0] * e[1] - s[1] * e[0] > 0 else -1
        for q in range(k + 1):
            w = sign * sweep * q / k
            out.append(centre + np.array([s[0] * math.cos(w) - s[1] * math.sin(w), s[0] * math.sin(w) + s[1] * math.cos(w)]))
    dense = []
    m = len(out)
    for i in range(m if closed else m - 1):
        a, b = out[i], out[(i + 1) % m]
        k = max(1, int(math.ceil(np.linalg.norm(b - a) / step)))
        dense.extend(a + (b - a) * q / k for q in range(k))
    if not closed:
        dense.append(out[-1])
    keep = [dense[0]]
    for p in dense[1:]:
        if np.linalg.norm(p - keep[-1]) > 1e-4:
            keep.append(p)
    if closed and np.linalg.norm(keep[0] - keep[-1]) < 1e-4:
        keep.pop()
    keep = np.array(keep)
    if closed:
        x, y = keep.T
        if (x * np.roll(y, -1) - np.roll(x, -1) * y).sum() < 0:
            keep = keep[::-1]
    return keep


def grow(P, d):
    """Offsets a counter-clockwise polygon outwards."""
    if not d:
        return P
    a, b = P - np.roll(P, 1, 0), np.roll(P, -1, 0) - P
    na, nb = unit(np.stack([a[:, 1], -a[:, 0]], -1)), unit(np.stack([b[:, 1], -b[:, 0]], -1))
    m = unit(na + nb)
    return P + m * d / np.maximum((m * nb).sum(1, keepdims=True), .45)


def inside(poly, pts):
    x, y = pts[:, 0][:, None], pts[:, 1][:, None]
    x0, y0 = poly[:, 0][None], poly[:, 1][None]
    x1, y1 = np.roll(poly[:, 0], -1)[None], np.roll(poly[:, 1], -1)[None]
    with np.errstate(divide="ignore", invalid="ignore"):
        hit = ((y0 > y) != (y1 > y)) & (x < (x1 - x0) * (y - y0) / (y1 - y0) + x0)
    return hit.sum(1) % 2 == 1


def distance(poly, pts):
    a, b = poly, np.roll(poly, -1, 0)
    best = np.full(len(pts), 1e9)
    for p, q in zip(a, b):
        e = q - p
        t = np.clip(((pts - p) @ e) / max(e @ e, 1e-18), 0, 1)
        best = np.minimum(best, np.linalg.norm(pts - p - t[:, None] * e, axis=1))
    return best


def ticks(count, spec):
    """Grid lines over cage indices; spec maps an interval index to its number of steps (key -1 = default)."""
    out = []
    for i in range(int(round(count))):
        k = spec.get(i, spec[-1])
        out.extend(i + q / k for q in range(k))
    return np.array(out + [count])


def region(patch, ins, outs, us, vs, inset=(0, 0, 0, 0), extra=None, bounds=None):
    """Triangulates (chart minus insets) within every `ins` and outside every `outs`. Returns domain points, triangles."""
    s0, s1, t0, t1 = 0, patch.S[-1], 0, patch.T[-1]
    s0, s1, t0, t1 = s0 + inset[0], s1 - inset[1], t0 + inset[2], t1 - inset[3]
    gs, gt = np.interp(us, patch.gu, patch.S), np.interp(vs, patch.gv, patch.T)
    gs, gt = gs[(gs > s0 + .004) & (gs < s1 - .004)], gt[(gt > t0 + .004) & (gt < t1 - .004)]
    rect = np.array(
        [(s, t0) for s in (s0, *gs)] + [(s1, t) for t in (t0, *gt)]
        + [(s, t1) for s in (s1, *gs[::-1])] + [(s0, t) for t in (t1, *gt[::-1])]
    )
    lines = [rect, *ins, *outs]
    g = np.stack(np.meshgrid(gs, gt, indexing="ij"), -1).reshape(-1, 2)
    if extra is not None:
        g = np.vstack([g, extra])
    for q in ins:
        g = g[inside(q, g)]
    for q in outs:
        g = g[~inside(q, g)]
    for q in lines:
        lo, hi = q.min(0) - .02, q.max(0) + .02
        near = ((g > lo) & (g < hi)).all(1)
        d = np.full(len(g), 1.0)
        d[near] = distance(q, g[near])
        g = g[d > .0065]
    pts, edges = [], []
    for q in lines:
        o = len(pts)
        pts.extend(q.tolist())
        edges.extend((o + i, o + (i + 1) % len(q)) for i in range(len(q)))
    pts.extend(g.tolist())
    v, _, f, *_ = delaunay_2d_cdt([Vector(p) for p in pts], edges, [], 0, 1e-5, False)
    v = np.array([tuple(p) for p in v])
    f = np.array([tuple(q) for q in f])
    c = v[f].mean(1)
    keep = inside(rect, c)
    for q in ins:
        keep &= inside(q, c)
    for q in outs:
        keep &= ~inside(q, c)
    a = v[f]
    area = np.abs((a[:, 1, 0] - a[:, 0, 0]) * (a[:, 2, 1] - a[:, 0, 1]) - (a[:, 2, 0] - a[:, 0, 0]) * (a[:, 1, 1] - a[:, 0, 1]))
    keep &= area > 1e-9
    f = f[keep]
    used = np.unique(f)
    remap = np.zeros(len(v), int)
    remap[used] = np.arange(len(used))
    return v[used], remap[f]


def boundary_loops(tris):
    """Directed boundary edges as next[] lookup lists."""
    seen = {}
    for a, b, c in tris:
        for e in ((a, b), (b, c), (c, a)):
            seen[e] = True
    return [e for e in seen if (e[1], e[0]) not in seen]


def skin(mesh, patch, reg, mat, depth=.012, edge=EDGE, offset=0.0, relief=None, backing=None, side_mat=None, flange=True, flip=False):
    """Lays a region on the surface with a rounded, turned-in edge. offset moves it along the outward normal; flip makes
    it face inwards."""
    st, tris = reg
    if not len(tris):
        return
    p, n = patch.at(st)
    if relief is not None:
        h = 2e-3
        d = relief(st)
        px, nx = patch.at(st + (h, 0))
        py, ny = patch.at(st + (0, h))
        moved = d > 1e-6
        moved |= relief(st + (h, 0)) > 1e-6
        moved |= relief(st + (0, h)) > 1e-6
        q0 = p - n * d[:, None]
        q1 = px - nx * relief(st + (h, 0))[:, None]
        q2 = py - ny * relief(st + (0, h))[:, None]
        nn = unit(np.cross(q1 - q0, q2 - q0))
        nn *= np.sign((nn * n).sum(1, keepdims=True))
        p, n = q0, np.where(moved[:, None], nn, n)
    p = p + n * offset
    if flip:
        n = -n
    a = p[tris]
    fn = np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0])
    if (fn * n[tris[:, 0]]).sum() < 0:
        tris = tris[:, ::-1]
    centre = np.abs(p[:, 0]) < 1e-5
    n = n.copy()
    n[centre, 0] = 0
    mesh.add(p, n, tris, mat, st)
    if backing:
        back, bmat = backing
        mesh.add(p - n * back, -n, tris[:, ::-1], bmat, st)
    if not flange:
        return
    edges = [e for e in boundary_loops(tris) if not (centre[e[0]] and centre[e[1]])]
    out = np.zeros_like(p)
    for i, j in edges:
        o = unit(np.cross(p[j] - p[i], n[i] + n[j]))
        out[i] += o
        out[j] += o
    out[centre, 0] = 0
    rim = np.unique(np.array(edges))
    o = unit(out[rim])
    look = np.zeros(len(p), int)
    look[rim] = np.arange(len(rim))
    k = len(rim)
    q0 = p[rim]
    q1 = q0 + o * edge - n[rim] * edge
    q2 = q1 - n[rim] * depth
    faces = []
    for i, j in edges:
        a, b = look[i], look[j]
        faces.append((b, a, a + k, b + k))
    mesh.add(np.vstack([q0, q1]), np.vstack([n[rim], o]), faces, mat, np.vstack([st[rim]] * 2))
    if depth > 0:
        mesh.add(np.vstack([q1, q2]), np.vstack([o, o]), faces, side_mat or mat, np.vstack([st[rim]] * 2))


# ---------------------------------------------------------------- body panels


class Car:
    """One full-detail body. `style` picks the openings and trim: the driven compact, or a family car or van for traffic."""

    def __init__(self, style="compact", light=False):
        self.style, self.light = style, light
        self.number = "ARR 0186"
        (self.lower, self.hood), (self.house, self.roof) = self.surfaces()
        fit(self.lower, self.hood, self.house, self.roof)
        self.body, self.glass, self.cabin = Mesh(), Mesh(), Mesh()
        self.half_cabin, self.half_inside, self.steering, self.needles = Mesh(), Mesh(), Mesh(), {}
        self.head, self.tail, self.brake, self.reverse = Mesh(), Mesh(), Mesh(), Mesh()
        # Parts of the cabin that CarVisual.tsx moves, with their pose, and named places on them.
        self.moving, self.points = {}, {}
        self.shapes()

    def surfaces(self):
        return lower_cage(), greenhouse_cage()

    def low(self, pts, r=0.0):
        return round_corners(self.lower.points(pts), r)

    def high(self, pts, r=0.0):
        return round_corners(self.house.points(pts), r)

    def arch(self, hub):
        a = [("side", hub + ARCH_R * math.cos(t), WHEEL_R + ARCH_R * math.sin(t)) for t in np.radians(np.arange(-20, 201, 4))]
        a += [("side", hub - ARCH_R * .94, .10), ("side", hub + ARCH_R * .94, .10)]
        return self.low(a)

    def shapes(self):
        low, high = self.low, self.high
        off = 1.0
        s = self.s = {}
        s["arch_f"], s["arch_r"] = self.arch(AXLE), self.arch(-AXLE)
        u_side = lambda y, z: ("side", y, z)
        # Everything ahead of this line is bumper; the lamp cuts across its upper end.
        s["bumper_f"] = low([("uv", -off, -2), ("uv", -off, 14), ("uv", 5.2, 14), ("uv", 5.2, 7.6), u_side(1.655, .56), u_side(1.625, .40), u_side(1.62, .05)], [0, 0, 0, .03, .05, 0, 0])
        s["door_f"] = low([("uv", 10.75, 16), u_side(.800, .80), u_side(.812, .45), u_side(.805, .275), u_side(-.14, .272), u_side(-.158, .60), u_side(-.165, .88), ("uv", 14.07, 16)], [0, .2, .2, .07, .02, .3, 0, 0])
        s["door_r"] = low([("uv", 14.07, 16), u_side(-.165, .88), u_side(-.158, .60), u_side(-.14, .272), u_side(-.845, .278), u_side(-.872, .42), u_side(-.965, .60), u_side(-1.02, .76), u_side(-1.03, .90), ("uv", 17.45, 16)], [0, 0, .3, .02, .06, .12, .2, .2, 0, 0])
        s["sill"] = low([u_side(.95, .218), u_side(-.95, .226), ("uv", 18.5, -2), ("uv", 9.5, -2)])
        s["bumper_r"] = low([("uv", 28, -2), ("uv", 28, 4.42), ("uv", 24.1, 4.42), ("uv", 22.6, 5.35), ("uv", 21.75, 5.35), u_side(-1.625, .50), u_side(-1.63, .05)], [0, 0, .06, .05, .05, .02, 0])
        s["gate"] = low([("uv", 28, 4.42), ("uv", 24.25, 4.42), ("uv", 24.0, 6), ("uv", 23.95, 8), ("uv", 23.7, 14), ("uv", 28, 14)], [0, .05, .2, .2, 0, 0])
        s["lamp_f"] = low([("uv", 2.55, 7.15), ("uv", 3.4, 6.75), ("uv", 4.6, 6.75), ("uv", 5.8, 7.35), ("uv", 7.15, 8.7), ("uv", 6.5, 9.05), ("uv", 5.0, 9.25), ("uv", 3.9, 9.3), ("uv", 2.75, 8.75)], [.02, .3, .4, .5, .012, .3, .4, .3, .03])
        s["slot"] = low([("uv", -off, 6.55), ("uv", 1.6, 6.6), ("uv", 2.38, 6.95), ("uv", 2.5, 8.3), ("uv", 1.6, 8.2), ("uv", -off, 8.1)], [0, .1, .02, .018, .1, 0])
        s["intake"] = low([("uv", -off, 1.75), ("uv", 2.2, 1.75), ("uv", 2.95, 2.2), ("uv", 2.6, 4.05), ("uv", -off, 4.05)], [0, .05, .03, .035, 0])
        s["vent"] = low([("uv", 3.35, 2.1), ("uv", 4.35, 2.3), ("uv", 4.5, 3.6), ("uv", 3.75, 3.9), ("uv", 3.3, 3.5)], [.02, .03, .03, .03, .03])
        s["lip"] = low([("uv", -off, -2), ("uv", 5.4, -2), ("uv", 5.4, 1.25), ("uv", -off, 1.25)])
        s["lamp_r"] = low([("uv", 24.0, 5.7), ("uv", 23.0, 5.6), ("uv", 21.9, 6.25), ("uv", 21.0, 7.4), ("uv", 21.35, 8.15), ("uv", 22.6, 8.8), ("uv", 23.75, 9.2)], [.03, .06, .06, .025, .05, .08, .02])
        s["diffuser"] = low([("uv", 28, 1.9), ("uv", 24.6, 1.9), ("uv", 23.2, 1.3), ("uv", 21.6, 1.3), ("uv", 21.6, -2), ("uv", 28, -2)], [0, .06, .1, 0, 0, 0])
        s["recess"] = low([("uv", 28.5, 5.15), ("uv", 25.45, 5.15), ("uv", 25.55, 7.15), ("uv", 28.5, 7.15)], [0, .03, .03, 0])
        s["lamp_r_low"] = low([("uv", 28, 6.62), ("uv", 20, 6.62), ("uv", 20, 4), ("uv", 28, 4)])
        s["flap"] = low([u_side(-1.25, .765), u_side(-1.40, .765), u_side(-1.40, .885), u_side(-1.25, .885)], .035)
        s["reflector"] = low([("uv", 23.0, 2.05), ("uv", 24.4, 2.25), ("uv", 24.4, 2.7), ("uv", 23.0, 2.5)], .012)

        s["screen"] = high([("uv", -off, .3), ("uv", 4.12, .3), ("uv", 4.12, 5.72), ("uv", -off, 5.72)], [0, .02, .05, 0])
        s["screen_in"] = high([("uv", -off, .95), ("uv", 3.7, .95), ("uv", 4.02, 1.3), ("uv", 3.98, 5.35), ("uv", 3.5, 5.5), ("uv", -off, 5.5)], [0, .04, .05, .04, .04, 0])
        s["frame_f"] = high([("uv", 4.48, -2), ("uv", 4.48, 5.86), u_side(-.208, 1.372), u_side(-.165, .90), ("uv", 8.7, -2)], [0, .06, 0, 0, 0])
        s["frame_r"] = high([u_side(-.165, .90), u_side(-.208, 1.372), u_side(-.90, 1.372), u_side(-1.03, .93), ("uv", 12.12, -2), ("uv", 8.7, -2)], [0, 0, .06, .1, 0, 0])
        s["pane_f"] = high([("uv", 4.80, 2.7), u_side(.53, .964), u_side(-.112, .968), u_side(-.150, 1.335), ("uv", 4.80, 5.45)], [.015, .02, .02, .025, .04])
        s["pane_r"] = high([u_side(-.222, .970), u_side(-.962, 1.000), u_side(-.868, 1.318), u_side(-.262, 1.334)], [.02, .035, .045, .025])
        s["pane_q"] = high([u_side(-1.072, 1.012), u_side(-1.29, 1.034), u_side(-1.16, 1.20), u_side(-.995, 1.292)], [.02, .03, .05, .03])
        s["rear"] = high([("uv", 21, .3), ("uv", 16.15, .3), ("uv", 16.15, 5.9), ("uv", 21, 5.9)], [0, .05, .05, 0])
        s["rear_in"] = high([("uv", 21, 1.0), ("uv", 16.75, 1.0), ("uv", 16.75, 5.0), ("uv", 21, 5.0)], [0, .06, .06, 0])
        if self.style == "compact":
            return

        # The other two bodies get their own face, lamps and windows on the same surface.
        van = self.style == "van"
        if van:
            s["lamp_f"] = low([("uv", 3.0, 6.3), ("uv", 4.6, 6.3), ("uv", 5.3, 7.2), ("uv", 5.7, 8.9), ("uv", 4.9, 9.3), ("uv", 3.3, 9.2)], [.03, .06, .08, .04, .05, .03])
            s["slot"] = low([("uv", -off, 7.2), ("uv", 2.75, 7.2), ("uv", 2.85, 8.3), ("uv", -off, 8.3)], [0, .015, .015, 0])
            s["intake"] = low([("uv", -off, 1.6), ("uv", 3.0, 1.6), ("uv", 2.7, 3.7), ("uv", -off, 3.7)], [0, .03, .03, 0])
            s["lamp_r"] = low([("uv", 24.05, 4.9), ("uv", 23.2, 4.9), ("uv", 22.9, 5.4), ("uv", 22.9, 9.0), ("uv", 23.2, 9.4), ("uv", 23.85, 9.4)], [.02, .03, .03, .03, .03, .02])
        else:
            s["lamp_f"] = low([("uv", 2.75, 7.4), ("uv", 3.6, 7.1), ("uv", 4.7, 7.05), ("uv", 6.6, 7.9), ("uv", 7.6, 8.9), ("uv", 5.6, 9.1), ("uv", 2.8, 9.0)], [.02, .2, .2, .3, .02, .3, .02])
            s["slot"] = low([("uv", -off, 6.1), ("uv", 1.5, 6.1), ("uv", 2.2, 6.5), ("uv", 2.6, 8.9), ("uv", -off, 8.9)], [0, .1, .05, .02, 0])
            s["intake"] = low([("uv", -off, 1.8), ("uv", 3.4, 1.9), ("uv", 3.7, 2.7), ("uv", 3.2, 3.3), ("uv", -off, 3.3)], [0, .04, .03, .03, 0])
            s["lamp_r"] = low([("uv", 24.0, 6.3), ("uv", 22.3, 6.3), ("uv", 21.2, 7.0), ("uv", 20.7, 8.3), ("uv", 23.8, 9.1)], [.02, .08, .05, .03, .02])
            s["pane_q"] = high([u_side(-1.072, 1.012), u_side(-1.43, 1.050), u_side(-1.24, 1.27), u_side(-.985, 1.312)], [.02, .03, .04, .03])
        s["lamp_r_low"] = low([("uv", 28, 5.6 if van else 6.95), ("uv", 20, 5.6 if van else 6.95), ("uv", 20, 4), ("uv", 28, 4)])

    def panels(self):
        B, L, s = self.body, self.lower, self.s
        us = ticks(L.nu, {0: 3, 1: 4, 2: 5, 3: 6, 4: 5, 5: 4, 6: 3, 21: 4, 22: 5, 23: 5, 24: 4, 25: 3, 26: 3, -1: 2, 9: 3, 10: 3})
        vs = np.sort(np.r_[ticks(L.nv, {0: 1, 7: 3, -1: 2}), [2.85, 3.15, 6.85, 7.15]])
        o = GAP / 2 + EDGE
        edges = (0, 0, 0, o)

        def cut(name, d=o):
            return grow(s[name], d)

        def panel(ins, outs, mat="paint", mesh=B, **k):
            reg = region(L, [grow(s[i], -o) for i in ins], [cut(i) for i in outs], us, vs, edges, k.pop("extra", None))
            skin(mesh, L, reg, mat, **k)

        # Handle cups are pressed into the door skins.
        cups = [L.points([("side", y, .752)])[0] for y in (-.045, -.905)]
        axes = np.array([.075, .030])

        def relief(st):
            d = np.zeros(len(st))
            for c in cups:
                r = np.linalg.norm((st - c) / axes, axis=1)
                d = np.maximum(d, .013 * np.where(r < 1, (1 - np.clip(r, 0, 1) ** 4) ** 2, 0))
            return d

        rings = [c + axes * f * np.array([math.cos(t), math.sin(t)]) for c in cups for f, m in ((.25, 6), (.5, 12), (.7, 18), (.84, 24), (.95, 28), (1.04, 28)) for t in np.linspace(0, 2 * math.pi, m, endpoint=False)]
        self.cups = cups

        half = Mesh()
        panel(["bumper_f"], ["lamp_f", "slot", "intake", "vent", "lip", "arch_f"], mesh=half)
        panel(["bumper_f", "lip"], ["arch_f"], "trim", mesh=half)
        van = self.style == "van"
        if van:
            # A loading bay has no rear doors: the flank runs on behind the driver's door.
            cups = self.cups = cups[:1]
        panel([], ["bumper_f", "door_f", *(() if van else ("door_r",)), "gate", "bumper_r", "arch_f", "arch_r", "lamp_f", "lamp_r", "sill"], mesh=half)
        panel(["sill"], ["arch_f", "arch_r", "bumper_f", "bumper_r"], "trim", mesh=half)
        panel(["door_f"], ["sill"], mesh=half, relief=relief, extra=np.array(rings))
        if not van:
            panel(["door_r"], ["arch_r", "sill"], mesh=half, relief=relief, extra=np.array(rings))
        panel(["gate"], ["recess", "lamp_r"], mesh=half)
        panel(["bumper_r"], ["arch_r", "diffuser", "lamp_r", "gate", "reflector"], mesh=half)
        panel(["bumper_r", "diffuser"], ["arch_r"], "trim", mesh=half)

        # Hood and cowl on the lid chart.
        D = self.hood
        rear_edge = np.array([D.points([("top", x, 1.035 - .20 * (x / .72) ** 2.2)])[0] for x in np.linspace(.002, .77, 24)])
        rear_edge[0, 1] = -1
        rear_edge = np.vstack([rear_edge, rear_edge[-1] + (0, .5)])
        far = np.array([(-1, rear_edge[-1, 1]), (-1, -1)])
        hood = round_corners(np.vstack([rear_edge, far]), 0)
        cowl = round_corners(np.vstack([rear_edge + (.17, 0), rear_edge[::-1]]), 0)
        hu, hv = ticks(D.nu, {0: 5, 1: 4, -1: 3}), ticks(D.nv, {-1: 4, 3: 6})
        skin(half, D, region(D, [grow(hood, -o)], [], hu, hv, (o, 0, 0, o)), "paint")
        skin(half, D, region(D, [cowl], [], hu, hv, (0, 0, 0, o)), "trim", offset=-.006, flange=False)

        # Dark inner skins stop daylight showing through the shut gaps.
        openings = ["arch_f", "arch_r", "lamp_f", "lamp_r", "slot", "intake", "vent", "recess"]
        cu, cv = ticks(L.nu, {-1: 1, 3: 2, 4: 2, 22: 2, 23: 2}), np.array([0, 1, 2, 3, 5, 7, 8, 9, 10.0])
        reg = region(L, [], [cut(i, .012) for i in openings], cu, cv)
        skin(half, L, reg, "shell", offset=-.018, flange=False)
        ahead = round_corners(np.vstack([rear_edge + (.05, 0), far]), 0)
        skin(half, D, region(D, [ahead], [], ticks(D.nu, {-1: 1}), ticks(D.nv, {-1: 2})), "shell", offset=-.02, flange=False)

        G = self.house
        gu = ticks(G.nu, {0: 3, 1: 3, 2: 3, 3: 4, 4: 4, 15: 4, 16: 4, 17: 3, -1: 2})
        gv = ticks(G.nv, {-1: 2})

        def house(ins, outs, mat, mesh=half, **k):
            reg = region(G, [grow(s[i], -o) for i in ins], [cut(i, k.get("fit", o)) for i in outs], gu, gv, (0, 0, 0, .001))
            k.pop("fit", None)
            skin(mesh, G, reg, mat, **k)

        pillar = "trim_gloss" if self.style == "compact" else "paint"
        house([], ["screen", "rear", "frame_f", *(() if van else ("frame_r", "pane_q"))], pillar)
        house(["frame_f"], ["pane_f"], "trim_gloss")
        if not van:
            house(["frame_r"], ["pane_r"], "trim_gloss")
        windows = ["screen_in", "rear_in", "pane_f", "pane_r", "pane_q"]
        lining = region(G, [], [cut(i, .004) for i in windows], gu, gv)
        skin(half, G, lining, "shell", offset=-.014, flange=False)
        sill = round_corners(G.st(np.array([-1, 22, 22, -1.0]), np.array([-2, -2, 1.45, 1.45])), 0, .1)
        self.inner(self.half_cabin, G, region(G, [sill], [cut(i, .004) for i in windows], gu, gv), "dash", .026, .006)
        self.inner(self.half_cabin, G, region(G, [], [sill, *(cut(i, .004) for i in windows)], gu, gv), "headliner", .026, .006)
        house(["screen"], ["screen_in"], "trim_gloss", backing=(.004, "cabin"), fit=0)
        house(["rear"], ["rear_in"], pillar if van else "trim_gloss", backing=(.004, "cabin"), fit=0)
        panes = Mesh()
        for name, fits in (("screen_in", 0), ("rear_in", 0), ("pane_f", o), *(() if van else (("pane_r", o), ("pane_q", o)))):
            reg = region(G, [grow(s[name], -fits)], [], gu, gv)
            skin(panes, G, reg, "glass", depth=.003, edge=.001, offset=-.0015 if fits else 0, flange=bool(fits))
            skin(self.half_inside, G, reg, "glass_inside", offset=-.005, flange=False, flip=True)
        self.glass.merge_both(panes)

        # Roof skin, split where the tailgate spoiler starts.
        R = self.roof
        ru, rv = ticks(R.nu, {0: 3, 1: 3, -1: 2}), ticks(R.nv, {-1: 4, 3: 6})
        y_cut = -1.27
        s_cut = R.points([("top", .05, y_cut)])[0][0]
        roof = np.array([(-1, -1), (s_cut, -1), (s_cut, 2), (-1, 2)], float)
        tail = np.array([(s_cut, -1), (9, -1), (9, 2), (s_cut, 2)], float)
        self.s_cut = s_cut
        roof, tail = round_corners(roof, 0, .04), round_corners(tail, 0, .04)
        skin(half, R, region(R, [grow(roof, -o)], [], ru, rv, (o, o, 0, .001)), "paint")
        skin(half, R, region(R, [grow(tail, -o)], [], ru, rv, (o, o, 0, .001)), "paint")
        whole = region(R, [], [], ticks(R.nu, {-1: 2}), ticks(R.nv, {-1: 2}))
        skin(half, R, whole, "shell", offset=-.014, flange=False)
        skin(self.half_cabin, R, whole, "headliner", offset=-.026, flange=False, flip=True)
        B.merge_both(half)

    @staticmethod
    def inner(mesh, patch, reg, mat, depth, rise):
        """Lining seen from inside: the region at `depth` under the surface, its edges returning up to `rise`."""
        st, tris = reg
        p, n = patch.at(st)
        a = p[tris]
        if (np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]) * n[tris[:, 0]]).sum() < 0:
            tris = tris[:, ::-1]
        mesh.add(p - n * depth, -n, tris[:, ::-1], mat, st)
        for i, j in boundary_loops(tris):
            if abs(p[i, 0]) < 1e-5 and abs(p[j, 0]) < 1e-5:
                continue
            o = unit(np.cross(p[j] - p[i], n[i] + n[j]))
            q = [p[i] - n[i] * rise, p[j] - n[j] * rise, p[j] - n[j] * depth, p[i] - n[i] * depth]
            mesh.add(q, [o] * 4, [(1, 0, 3, 2)], mat, st[[i, j, j, i]])

    def well(self, mesh, name, depth, wall, floor, top=.008, grid=1):
        """Recess behind an opening of the lower body: walls that taper inwards and a floor."""
        L = self.lower
        st, tris = region(L, [self.s[name]], [], ticks(L.nu, {-1: grid}), ticks(L.nv, {-1: 1}))
        p, n = L.at(st)
        a = p[tris]
        if (np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]) * n[tris[:, 0]]).sum() < 0:
            tris = tris[:, ::-1]
        n[np.abs(p[:, 0]) < 1e-5, 0] = 0
        mesh.add(p - n * depth, n, tris, floor, st)
        edges = [e for e in boundary_loops(tris) if not (abs(p[e[0], 0]) < 1e-5 and abs(p[e[1], 0]) < 1e-5)]
        out = np.zeros_like(p)
        for i, j in edges:
            o = unit(np.cross(p[j] - p[i], n[i] + n[j]))
            out[i] += o
            out[j] += o
        rim = np.unique(np.array(edges))
        k, look = len(rim), {r: i for i, r in enumerate(rim)}
        o = unit(out[rim])
        mesh.add(
            np.vstack([p[rim] - n[rim] * top + o * .002, p[rim] - n[rim] * depth]), np.vstack([-o, -o]),
            [(look[i], look[j], look[j] + k, look[i] + k) for i, j in edges], wall,
        )

    def on(self, patch, u, v, h=0.0):
        """Point and normal at cage indices, h metres off the surface; negative u mirrors to the left side."""
        p, n = patch.sample(np.abs(u), v)
        s = np.where(np.asarray(u) < 0, -1.0, 1.0)[..., None] * (1, 0, 0) + (0, 1, 1)
        return p * s + n * s * h, n * s

    def lattice(self, mesh, name, pitch, slope, depth, mat, width=.0035):
        """Diagonal grille bars clipped to an opening."""
        L, poly = self.lower, self.s[name]
        lo, hi = poly.min(0), poly.max(0)
        lo[0] = max(lo[0], 0)
        span = (hi[1] - lo[1]) / slope
        for sign in (1, -1):
            s = lo[0] - span
            while s < hi[0] + span:
                t = np.linspace(lo[1], hi[1], 7)
                x = s + sign * (t - lo[1]) / slope + (span if sign < 0 else 0)
                st = np.stack([x, t], 1)
                ok = inside(grow(poly, .004), st) & (x >= -1e-6)
                s += pitch
                if ok.sum() < 2:
                    continue
                p, n = L.at(st[ok])
                d = unit(np.gradient(p, axis=0))
                w = np.cross(n, d) * width / 2
                q = p - n * depth
                rows = np.stack([q - w - n * .008, q - w, q + w, q + w - n * .008], 1)
                verts, faces = loft([list(r) for r in rows], closed=False)
                self.solid(mesh, verts, faces, mat, 30, toward=n.mean(0))

    @staticmethod
    def solid(mesh, verts, faces, mat, angle=35, toward=None):
        """add_solid, first turning an open strip so that it faces `toward`."""
        if toward is not None:
            v = np.asarray(verts, float)
            total = sum(np.cross(v[f[1]] - v[f[0]], v[f[2]] - v[f[0]]) for f in faces)
            if total @ np.asarray(toward) < 0:
                faces = [tuple(reversed(f)) for f in faces]
        add_solid(mesh, verts, faces, mat, angle)

    def strip(self, mesh, patch, path, width, h, mat, sides=(1,)):
        """Flat ribbon with a raised rounded section laid on the surface along cage indices."""
        path = spline(path, 14)
        for side in sides:
            p, n = self.on(patch, path[:, 0] * side, path[:, 1])
            d = unit(np.gradient(p, axis=0))
            w = np.cross(n, d) * width / 2
            low = min(-.002, h - .010)
            rows = np.stack([p - w + n * low, p - w * .8 + n * h, p + w * .8 + n * h, p + w + n * low], 1)
            v, f = loft([list(r) for r in rows], closed=False)
            self.solid(mesh, v, f, mat, 50, toward=n.mean(0))

    def lamp_unit(self, mesh, glow, at, r, axis=(0, 1, 0)):
        """Projector: a stepped bowl with a domed lens."""
        look = unit(axis)
        x = unit(np.cross(look, (0, 0, 1)))
        z = np.cross(x, look)
        m = np.eye(4)
        m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = x, look, z, at

        def put(target, profile, seg, mat, angle):
            v, f = lathe([(a * r, q * r) for a, q in profile], seg, "y")
            v = np.array(v)
            total = sum(np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]])[1] for q in f)
            f = f if total > 0 else [tuple(reversed(q)) for q in f]
            v = v @ m[:3, :3].T + m[:3, 3]
            add_solid(target, v, f, mat, angle)

        put(mesh, [(-.5, .74), (-.35, .8), (.05, .98)], 28, "chrome", 40)
        put(mesh, [(.05, .98), (.1, 1.06), (.04, 1.12), (-.7, 1.16)], 28, "trim_gloss", 40)
        dome = [(-.40, .80)] + [(-.40 + .42 * math.sin(t), .78 * math.cos(t)) for t in np.linspace(0, math.pi / 2, 6)]
        dome[-1] = (dome[-1][0], 0.0)
        put(glow, dome, 24, "lamp_beam", 60)

    def front(self):
        L, s = self.lower, self.s
        half = Mesh()
        self.well(half, "lamp_f", .108, "trim_gloss", "lamp_housing", grid=2)
        self.well(half, "slot", .045, "trim", "shell")
        self.well(half, "intake", .07, "trim", "shell")
        self.well(half, "vent", .05, "trim", "trim")
        lens = Mesh()
        us, vs = ticks(L.nu, {-1: 5}), ticks(L.nv, {-1: 2})
        skin(lens, L, region(L, [grow(s["lamp_f"], -.0025)], [], us, vs), "lens_clear", depth=.010)
        self.glass.merge_both(lens)
        glow = Mesh()
        for u, v, r in {"compact": ((3.5, 8.05, .037), (4.42, 8.05, .034)), "family": ((3.45, 8.1, .032), (4.3, 8.1, .032)), "van": ((4.0, 7.7, .052),)}[self.style]:
            p, n = self.on(L, u, v)
            self.lamp_unit(half, glow, p - np.array([.0, .040, 0]) - n * .004, r)
        # Daytime light guide under the projectors.
        path = spline({
            "compact": [(2.85, 7.42), (3.5, 7.08), (4.6, 7.08), (5.7, 7.66), (6.75, 8.62)],
            "family": [(2.95, 8.75), (4.4, 8.85), (5.8, 8.8), (7.1, 8.72)],
            "van": [(3.2, 6.6), (4.0, 6.55), (4.8, 6.75), (5.3, 7.7), (5.5, 8.7)],
        }[self.style], 22)
        p, n = self.on(L, path[:, 0], path[:, 1], -.014)
        v, f = tube(p, .0055, 8)
        add_solid(glow, v, f, "lamp_head", 50)
        p, n = self.on(L, path[:, 0], path[:, 1] - .02, -.026)
        v, f = tube(p, .012, 8)
        add_solid(half, v, f, "trim_gloss", 50)
        amber = [(3.4, 8.95), (4.1, 8.95), (4.9, 8.95)] if self.style == "van" else [(5.35, 8.3), (5.8, 8.42), (6.3, 8.62)]
        self.strip(half, L, amber, .018, -.030, "lamp_amber")
        self.head.merge_both(glow)

        for v in (7.0, 7.4, 7.8):
            self.strip(half, L, [(0, v - .14), (1.4, v - .08), (2.5, v + .1)], .010, -.014, "trim_gloss")
        self.lattice(half, "intake", .040, .75, .018, "trim")
        self.strip(half, L, [(0, 2.9), (1.5, 2.9), (2.85, 2.95)], .022, -.006, "trim_gloss")
        for v in (2.55, 3.45):
            self.strip(half, L, [(3.2, v), (3.9, v + .03), (4.6, v + .06)], .012, -.012, "trim_gloss")
        fog = Mesh()
        p, n = self.on(L, 3.78, 2.98)
        self.lamp_unit(half, fog, p - np.array([0, .022, 0]) - n * .006, .034)
        half.merge(fog)
        self.body.merge_both(half)

        self.plate((0, 1), .548)
        self.emblem(self.lower, "front", (0, .775), .034)

        self.wipers(((-.12, 1.0), (-3.1, 1.12), (-1.3, .25)), ((.25, 1.0), (2.75, 1.10), (1.35, .25)))

    def wipers(self, *pair):
        """Each rests on the lower edge of the windscreen from a to b and turns about its pivot, all in cage indices."""
        G = self.house
        for a, b, pivot in pair:
            u, v = np.linspace(a[0], b[0], 12), np.linspace(a[1], b[1], 12)
            p, n = self.on(G, u, v, .010)
            q, f = tube(p, [.003] + [.0055] * 10 + [.003], 6)
            add_solid(self.body, q, f, "trim", 50)
            p2, _ = self.on(G, u, v, .003)
            q, f = tube(p2, .0025, 4)
            add_solid(self.body, q, f, "rubber", 50)
            mid = (a[0] * .45 + b[0] * .55, a[1] * .45 + b[1] * .55)
            arm = []
            for t, h in ((0, .012), (.12, .020), (.5, .022), (.85, .020), (1, .014)):
                arm.append(self.on(G, np.float64(pivot[0] + (mid[0] - pivot[0]) * t), np.float64(pivot[1] + (mid[1] - pivot[1]) * t), h)[0])
            q, f = tube(arm, [.010, .009, .006, .005, .005], 6)
            add_solid(self.body, q, f, "trim", 50)

    def plate(self, facing, z):
        """European-size plate with a neutral white face and an invented number."""
        y = facing[1]
        p = self.lower.sample(*self.lower.look("front" if y > 0 else "rear", .12, z))[0]
        tilt = 0.0 if y > 0 else self.gate_tilt
        n = np.array([0, y * math.cos(tilt), math.sin(tilt)])
        self.plate_on(self.body, np.array([0, p[1], z]) + n * (.012 if y > 0 else -.018), n, self.number)

    @staticmethod
    def plate_on(mesh, c, n, number):
        """Plate centred at c, facing n, which lies in the car's plane of symmetry."""
        ex = np.array([-np.sign(n[1]), 0, 0])
        ez = np.cross(n, ex)

        def put(v2, h):
            v2 = np.asarray(v2, float)
            return c + v2[:, :1] * ex + v2[:, 1:2] * ez + n * h

        def slab(w, h, r, h0, h1, mat, power=9):
            ring = [(math.copysign(abs(math.cos(t)) ** (2 / power), math.cos(t)) * w / 2, math.copysign(abs(math.sin(t)) ** (2 / power), math.sin(t)) * h / 2) for t in np.linspace(0, 2 * math.pi, 40, endpoint=False)]
            v, f = loft([put(ring, h0), put(np.array(ring) * (1 - r / w), h1)])
            add_solid(mesh, v, f, mat, 30)

        slab(.54, .128, .004, -.03, .003, "trim")
        slab(.52, .112, .002, .002, .0055, "plate", 14)
        v2, f = text_mesh(number, "DejaVuSansMono.woff2", .098, 3)
        v2 = v2 * (.90, 1)
        mesh.add(put(v2, .0061), [n] * len(v2), f, "ink")
        border = [(sx * .254, sz * .0505) for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        for a, b in zip(border, border[1:] + border[:1]):
            a, b = np.array(a), np.array(b)
            d = unit(b - a)
            w = np.array([-d[1], d[0]]) * .0016
            e = d * .0016
            mesh.add(put([a - e - w, b + e - w, b + e + w, a - e + w], .0061), [n] * 4, [(0, 1, 2, 3)], "ink")

    def emblem(self, patch, view, at, size):
        """Lays the badge flat on the centre line."""
        u, v = patch.look(view, .001, at[1])
        p, n = patch.sample(np.float64(u), np.float64(v))
        n = unit(n * (0, 1, 1))
        p = p * (0, 1, 1)
        ex = np.array([-np.sign(n[1]), 0, 0])
        ez = np.cross(n, ex)
        self.badge(self.body, p, ex, ez, n, size)

    @staticmethod
    def badge(mesh, p, ex, ez, n, size, count=40):
        """The invented mark: a weaving shuttle, pointed at both ends, with three slanted threads across its window."""
        t = np.linspace(0, 2 * math.pi, count, endpoint=False)
        x = np.cos(t)
        hull = np.outer(x * 1.55, ex) + np.outer(np.sign(np.sin(t)) * (1 - np.abs(x) ** 1.75) * .50, ez)
        window = np.array(superellipse((0, 0, 0), ex, ez, .80, .235, 3.2, count))
        lift, s = size * .10, size
        v, f = loft([p + hull * s - n * .008, p + hull * s + n * lift * .6, p + hull * s * .90 + n * lift * 1.5, p + window * s * 1.06 + n * lift * 1.9, p + window * s + n * lift * .5], caps=(False, False))
        add_solid(mesh, v, f, "chrome", 28)
        v = p + window * s + n * lift * .5
        mesh.add(v, [n] * len(v), [tuple(range(len(v)))], "trim_gloss")
        for k in (-1, 0, 1):
            c = p + ex * k * s * .42
            a, b, slant = ex * s * .085, ez * s * .235, ex * s * .15
            quad = [c - a - b - slant, c + a - b - slant, c + a + b + slant, c - a + b + slant]
            v = [q + n * lift * .5 for q in quad] + [q + n * lift * 1.4 for q in quad]
            add_solid(mesh, v, [(4, 5, 6, 7), (1, 2, 6, 5), (3, 0, 4, 7)], "chrome", 20)

    def back(self):
        L, s, R = self.lower, self.s, self.roof
        a, b = (self.lower.sample(np.float64(27.99), np.float64(v))[0] for v in (5.2, 7.1))
        self.gate_tilt = math.atan2(b[1] - a[1], b[2] - a[2])
        half, lens = Mesh(), Mesh()
        self.well(half, "lamp_r", .055, "trim", "lamp_housing")
        self.well(half, "recess", .030, "paint", "trim", top=.010)
        us, vs = ticks(L.nu, {-1: 5}), ticks(L.nv, {-1: 2})
        lamp = grow(s["lamp_r"], -.0025)
        skin(lens, L, region(L, [lamp], [s["lamp_r_low"]], us, vs), "lens_red", depth=.010)
        skin(lens, L, region(L, [lamp, grow(s["lamp_r_low"], -.0015)], [], us, vs), "lens_clear", depth=.010)
        skin(lens, L, region(L, [grow(s["reflector"], -.003)], [], us, vs), "lens_red", depth=.010)
        self.glass.merge_both(lens)
        skin(half, L, region(L, [grow(s["reflector"], .003)], [], us, vs), "lamp_housing", offset=-.012, flange=False)

        tail, brake, reverse = Mesh(), Mesh(), Mesh()
        path = spline({
            "compact": [(23.75, 6.95), (22.9, 6.95), (22.1, 7.1), (21.45, 7.5), (21.75, 8.05), (22.7, 8.5), (23.65, 8.8)],
            "family": [(23.7, 7.25), (22.4, 7.2), (21.5, 7.5), (21.15, 8.1), (22.4, 8.45), (23.6, 8.75)],
            "van": [(23.8, 9.1), (23.15, 9.1), (23.1, 7.8), (23.1, 6.0), (23.85, 5.95)],
        }[self.style], 40)
        p, _ = self.on(L, path[:, 0], path[:, 1], -.016)
        v, f = tube(p, .0065, 8)
        add_solid(tail, v, f, "lamp_tail", 50)
        for v0 in (7.3, 7.72, 8.14):
            path = [(23.6, v0), (23.45, v0), (23.3, v0)] if self.style == "van" else [(23.6, v0 + .3 * (self.style == "family")), (22.9, v0 + .28 * (self.style == "family")), (22.35, v0 - .04)]
            self.strip(brake, L, path, .017, -.020, "lamp_brake")
        low = {"compact": 0, "family": .5, "van": -.85}[self.style]
        self.strip(reverse, L, [(23.75, 6.13 + low), (23.5, 6.12 + low), (23.35 if self.style == "van" else 22.95, 6.10 + low)], .034, -.020, "lamp_reverse")
        self.strip(half, L, [(23.3, 5.25), (23.15, 5.25), (23.0, 5.25)] if self.style == "van" else [(22.75, 6.13 + low), (22.5, 6.2 + low), (22.2, 6.32 + low)], .022, -.030, "lamp_amber")

        # Spoiler: leaves the roof tangentially and returns to the rear window.
        t = np.linspace(0, R.T[-1] * .97, 22)
        root = R.S[-1] * .86
        p, n = R.at(np.stack([np.full_like(t, root), t], 1))
        q, _ = R.at(np.stack([np.full_like(t, root - .03), t], 1))
        d = unit(p - q)
        rows = []
        for i in range(len(t)):
            w = t[i] / t[-1]
            reach = .175 * (1 - .75 * w**5)
            e = p[i] + d[i] * reach + np.array([0, 0, .004])
            rows.append([
                p[i] - n[i] * .001, p[i] + d[i] * reach * .3 + n[i] * .0015, p[i] + d[i] * reach * .65 + n[i] * .002, e,
                e + np.array([0, -.004, -.006]), e + np.array([0, -.001, -.014]),
                p[i] + d[i] * reach * .55 - n[i] * .032, p[i] + d[i] * .02 - n[i] * .045,
            ])
        v, f = loft(rows, closed=False)
        self.solid(half, v, f, "paint", 42, toward=(0, -.2, 1))
        tip = [np.array(rows[-1][k]) for k in range(8)]
        add_solid(half, tip, [tuple(range(8))], "paint", 30)
        add_solid(half, tip, [tuple(reversed(range(8)))], "paint", 30)
        self.body.merge_both(half)

        e = rows[0][3]
        v, f = rounded_box((.24, .012, .010), .004, 2, Matrix.Translation((0, e[1] + .004, e[2] - .013)))
        add_solid(self.brake, v, f, "lamp_brake", 40)
        self.tail.merge_both(tail)
        self.brake.merge_both(brake)
        self.reverse.merge_both(reverse)

        self.plate((0, -1), .5 * (a[2] + b[2]) - .012)
        z = b[2] + .012
        y = b[1]
        v, f = rounded_box((.50, .03, .016), .006, 2, Matrix.Translation((0, y - .002, z - .012)))
        add_solid(self.body, v, f, "chrome", 40)
        zb = self.on(L, np.float64(27.9), np.float64(8.5))[0][2]
        self.emblem(L, "rear", (0, zb), .034)
        for word, x in (("Vallesa", -.40), ("1.4", .44)):
            v2, f = text_mesh(word, "Inter.woff2", .036, 3, .0012, bold=True)
            out = np.zeros((len(v2), 3))
            for i, (tx, tz, h) in enumerate(v2):
                u, w = L.look("rear", abs(x + tx), zb - .004 + tz)
                q, m = self.on(L, np.float64(u if x + tx > 0 else -u), np.float64(w))
                out[i] = q + m * (h + .0014)
            add_solid(self.body, out, f, "letters", 30)

        # Rear wiper.
        G = self.house
        u, v = np.linspace(19.9, 17.6, 9), np.linspace(1.25, 1.3, 9)
        p, _ = self.on(G, u, v, .010)
        q, f = tube(p, .005, 6)
        add_solid(self.body, q, f, "trim", 50)
        p = [self.on(G, np.float64(a), np.float64(b), h)[0] for a, b, h in ((19.95, .55, .012), (19.7, .8, .018), (18.8, 1.27, .016))]
        q, f = tube(p, [.013, .009, .005], 8)
        add_solid(self.body, q, f, "trim", 50)

        # Exhaust.
        path = [(-.42, -1.878, .226), (-.42, -1.82, .226), (-.42, -1.74, .23)]
        outer = [superellipse(q, (0, 0, 1), (1, 0, 0), .024, .034, 2.4, 20) for q in path]
        bore = [superellipse(q, (0, 0, 1), (1, 0, 0), .021, .031, 2.4, 20) for q in path]
        v, f = loft([bore[2], bore[0], outer[0], outer[2]])
        self.solid(self.body, v, f[:20], "shell", 40)
        self.solid(self.body, v, f[20:-2], "exhaust", 40)
        self.body.add(bore[1], [(0, -1, 0)] * 20, [tuple(range(20)), tuple(reversed(range(20)))], "shell")

    def sides(self):
        L, G, s = self.lower, self.house, self.s
        half = Mesh()
        # Pull handles over the pressed cups.
        for c in self.cups:
            p0, n0 = L.at(c)
            rings = []
            for t in np.linspace(-1, 1, 15):
                q, n = L.at(c + (t * .098, 0))
                lift = .024 * (1 - abs(t) ** 5) - .003
                b, a = .0125 * (1 - .35 * abs(t) ** 4), .0062
                rings.append(superellipse(q[0] + n[0] * lift, (0, 0, 1), n[0], b, a, 2.6, 12))
            v, f = loft(rings)
            add_solid(half, v, f if self.outward(v, f) else [tuple(reversed(q)) for q in f], "paint", 50)

        # Waist seal between body and glasshouse.
        rows, up = [], []
        for u in np.linspace(9.6, 28, 64):
            p, _ = L.sample(np.float64(u), np.float64(L.nv))
            q, _ = L.sample(np.float64(u), np.float64(L.nv - .25))
            if u < 23:
                gu = np.interp(-p[1], -G.P[:, 0, 1], G.gu)
            else:
                gu = 16.3 + (u - 23.2) * (3.7 / 4.8)
            col, gn = G.sample(np.full(40, np.clip(gu, 0, 20)), np.linspace(0, 2.4, 40))
            k = int(np.argmin(np.abs(col[:, 2] - (p[2] + .012))))
            g = col[k]
            rows.append([q - (0, 0, .004), p + (0, 0, .004), p * .55 + g * .45 + (0, 0, .006), g + gn[k] * .003, g - gn[k] * .01])
        v, f = loft(rows, closed=False)
        self.solid(half, v, f, "trim", 60, toward=(.3, 0, 1))

        arm = ((.765, .640, .985), (.815, .650, .978), (.862, .660, .985), (.89, .665, 1.0))
        self.door_mirror(half, (.925, .665, 1.035), .094, .066, arm)
        self.housings(half)
        self.body.merge_both(half)
        if self.light:
            return
        self.fuel_flap()

        # Aerial.
        p, _ = self.roof.at(self.roof.points([("top", .001, -1.12)]))
        base = p[0] * (0, 1, 1)
        rings = [superellipse(base + (0, -.028 * t, .042 * t - .004), (0, 1, 0), (1, 0, 0), .062 * (1 - t) ** .8 + .006, .016 * (1 - t * .8), 2, 18) for t in np.linspace(0, 1, 7)]
        v, f = loft(rings)
        add_solid(self.body, v, f if self.outward(v, f) else [tuple(reversed(q)) for q in f], "trim_gloss", 60)

    def door_mirror(self, half, at, wide, high, arm):
        """Right-hand mirror about `at` on the arm that carries it."""
        c = np.array(at)
        rings = []
        for t in np.sin(np.linspace(0, math.pi / 2, 9)):
            k = max(0.0, 1 - t**2.3) ** .5
            rings.append(superellipse(c + (-.012 * t, -.045 + .115 * t, -.006 * t), (1, 0, 0), (0, 0, 1), wide * k + .001, high * k + .001, 2.9, 28))
        v, f = loft(rings, caps=(False, True))
        cut = 6 * 28
        self.solid(half, v, f, "paint", 60, toward=(0, 1, 0))
        rim = np.array(rings[0])
        inner = c + (0, -.045, 0) + (rim - c - (0, -.045, 0)) * .93
        v, f = loft([list(rim), list(inner), list(inner + (0, .012, 0))], caps=(False, False))
        self.solid(half, v, f, "trim", 30, toward=(0, -1, 0))
        g = inner + (0, .008, 0)
        half.add(g, [(0, -1, 0)] * 28, [tuple(range(28))], "mirror")
        half.add(g, [(0, -1, 0)] * 28, [tuple(reversed(range(28)))], "mirror")
        rings = [superellipse(q, (0, 1, 0), (0, 0, 1), a, b, 2.4, 14) for q, a, b in zip(arm, (.055, .042, .036, .034), (.032, .018, .014, .013))]
        v, f = loft(rings)
        add_solid(half, v, f if self.outward(v, f) else [tuple(reversed(q)) for q in f], "trim_gloss", 60)
        v, f = rounded_box((.055, .008, .010), .003, 2, Matrix.Translation(c + (.045, .052, .012)) @ Matrix.Rotation(-.55, 4, "Z"))
        add_solid(half, v, f, "lamp_amber", 40)

    def housings(self, half):
        """Dark wells that follow the arch lips."""
        L, r = self.lower, ARCH_R + .016
        for hub in (AXLE, -AXLE):
            rows = []
            for t in np.radians(np.linspace(-15, 195, 36)):
                y, z = hub + r * math.cos(t), WHEEL_R + r * math.sin(t)
                x = L.sample(*L.look("side", y, max(z, .20)))[0][0] - .012
                rows.append([(x, y, z), (.62, y, z), (.50, y, z), (.48, hub + (y - hub) * .92, WHEEL_R + (z - WHEEL_R) * .92)])
            v, f = loft(rows, closed=False)
            v = np.array(v)
            f = [q if np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]]) @ (v[q[0]] * (0, 1, 1) - (0, hub, WHEEL_R)) < 0 else tuple(reversed(q)) for q in f]
            add_solid(half, v, f, "shell", 50)
            wall = np.array([r[-1] for r in rows])
            half.add(wall, [(1, 0, 0)] * len(wall), [tuple(range(len(wall))), tuple(reversed(range(len(wall))))], "shell")

    def fuel_flap(self):
        """A dark line on the right flank."""
        L, loop = self.lower, self.s["flap"]
        pa, na = L.at(grow(loop, .0018))
        pb, nb = L.at(grow(loop, -.0018))
        k = len(loop)
        v, n = np.vstack([pa + na * .0006, pb + nb * .0006]), np.vstack([na, nb])
        self.body.add(v, n, [(i, (i + 1) % k, (i + 1) % k + k, i + k) for i in range(k)], "shell")
        self.body.add(v, n, [(i + k, (i + 1) % k + k, (i + 1) % k, i) for i in range(k)], "shell")

    @staticmethod
    def outward(verts, faces):
        v = np.asarray(verts, float)
        c = v.mean(0)
        vol = 0.0
        for f in faces:
            for i in range(1, len(f) - 1):
                vol += np.dot(v[f[0]] - c, np.cross(v[f[i]] - c, v[f[i + 1]] - c))
        return vol > 0

    @classmethod
    def closed(cls, mesh, rings, mat, angle=50, caps=(True, True)):
        v, f = loft(rings, caps=caps)
        add_solid(mesh, v, f if cls.outward(v, f) else [tuple(reversed(q)) for q in f], mat, angle)

    def floor(self, rear, front, z):
        """Flat dark underbody, narrower between the wheels."""
        row = self.lower.P[:, 0]
        ys = np.array(sorted({*np.linspace(rear, front, 20), AXLE - .385, AXLE + .385, AXLE - .384, AXLE + .384, -AXLE - .385, -AXLE + .385, -AXLE - .384, -AXLE + .384}))
        order = np.argsort(row[:, 1])
        v, f = [], []
        for y in ys:
            x = np.interp(y, row[order, 1], row[order, 0])
            if min(abs(y - AXLE), abs(y + AXLE)) < .3845:
                x = min(x, .5)
            v.extend([(-x, y, z), (x, y, z)])
        f = [(i, i + 2, i + 3, i + 1) for i in range(0, len(v) - 2, 2)]
        self.solid(self.body, v, f, "shell", 30, toward=(0, 0, -1))

    def underside(self):
        B = self.body
        self.floor(-1.80, 1.93, .205)
        self.closed(B, [superellipse((-.42, y, .215), (1, 0, 0), (0, 0, 1), .19, .055, 3.5, 16) for y in (-1.72, -1.70, -1.5, -1.48)], "exhaust")
        q, g = tube([(-.42, -1.49, .215), (-.30, -1.2, .20), (-.12, -.95, .19), (-.10, .6, .19)], .024, 8)
        add_solid(B, q, g, "exhaust", 60)
        for x in (.45, -.45):
            self.closed(B, [superellipse((x, y, .235), (1, 0, 0), (0, 0, 1), .035, .03, 3, 10) for y in (-1.28, -.8)], "trim")
        self.closed(B, [superellipse((x, -1.22, .26), (0, 1, 0), (0, 0, 1), .05, .035, 3, 12) for x in (-.62, .62)], "trim")
        for x in (-1, 1):
            q, g = tube([(x * .30, 1.24, .235), (x * .66, 1.28, .235)], [.045, .028], 8)
            add_solid(B, q, g, "trim", 60)

    # ------------------------------------------------------------ cabin

    def inside(self):
        """Left-hand drive. EYE and SEAT below are mirrored in CarVisual.tsx."""
        C, L = self.cabin, self.lower

        # Dashboard: one lofted section, swelling into the centre stack.
        section = spline([(.955, .915), (.88, .945), (.74, .968), (.60, .978), (.505, .976), (.452, .958), (.438, .925), (.448, .885), (.462, .855), (.448, .83), (.424, .80), (.418, .755), (.436, .70), (.49, .64), (.58, .58), (.72, .50)], 40)
        xs = np.array([.045, .09, .125, .145, .16, .175, .195, .23, .30, .40, .50, .60, .68, .725, .752])
        xs = np.r_[-xs[::-1], 0, xs]
        rows, uv = [], []
        for x in xs:
            r = section.copy()
            face = np.interp(section[:, 1], [.5, .60, .70, .93, .965], [1, 1, 1, .8, 0]) * (section[:, 0] < .66)
            stack = smooth((.20 - abs(x)) / .08)
            r[:, 0] -= face * .038 * stack
            r[:, 0] += face * .05 * (abs(x) / .752) ** 4
            r[:, 1] -= .012 * (abs(x) / .752) ** 3 * (section[:, 1] > .8)
            rows.append([(x, a, b) for a, b in r])
        v, f = loft(rows, closed=False)
        self.solid(C, v, f, "dash", 60, toward=(0, -1, .6))

        def dash_y(x, z):
            i = int(np.clip(np.searchsorted(xs, x), 1, len(xs) - 1))
            w = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
            col = (1 - w) * np.array(rows[i - 1]) + w * np.array(rows[i])
            col = np.array([p for p in col if p[1] < .60 and p[2] < .955])
            order = np.argsort(col[:, 2])
            return np.interp(z, col[order, 2], col[order, 1])

        # Decor band across the passenger side.
        band = []
        for x in np.linspace(.25, .735, 14):
            t = (x - .25) / .485
            e = .0035 * smooth(min(t, 1 - t) / .04 + .1)
            band.append([(x, dash_y(x, z) - k * e, z) for z, k in ((.916, -3), (.914, 1), (.910, 1.6), (.895, 1.6), (.880, 1.6), (.866, 1.6), (.862, 1), (.860, -3))])
        v, f = loft(band, closed=False)
        self.solid(C, v, f, "accent", 40, toward=(0, -1, 0))
        # Glovebox seam and latch.
        for z0, x0, x1 in ((.845, .25, .70), (.690, .25, .70)):
            pts = [(x, dash_y(x, z0) - .0012, z0) for x in np.linspace(x0, x1, 10)]
            v, f = tube(pts, .0016, 4)
            add_solid(C, v, f, "shell", 60)
        v, f = rounded_box((.09, .014, .022), .005, 2, Matrix.Translation((.455, dash_y(.455, .80) - .003, .806)))
        add_solid(C, v, f, "trim_gloss", 40)

        def vent(x, z, w, h, turn=0.0):
            y = dash_y(x, z)
            m = Matrix.Translation((x, y - .004, z)) @ Matrix.Rotation(turn, 4, "Z")
            M3 = np.array(m)
            put = lambda pts: np.asarray(pts, float) @ M3[:3, :3].T + M3[:3, 3]
            r = [superellipse((0, d, 0), (1, 0, 0), (0, 0, 1), w / 2 * k, h / 2 * k, 5, 28) for d, k in ((.02, 1.10), (-.006, 1.10), (-.009, 1.05), (-.006, .96), (.028, .94))]
            v, f = loft([put(q) for q in r], caps=(False, False))
            self.solid(C, v, f, "accent", 35, toward=None if self.outward(v, f) else None)
            back = put(r[-1])
            C.add(back, [(0, -1, 0)] * 28, [tuple(range(28))], "shell")
            for i in range(4):
                zz = (i - 1.5) * h / 4.4
                v, f = rounded_box((w * .93, .016, .0032), .0012, 1, m @ Matrix.Translation((0, .006, zz)) @ Matrix.Rotation(.25, 4, "X"))
                add_solid(C, v, f, "trim", 40)
            v, f = rounded_box((.010, .012, h * .5), .003, 2, m @ Matrix.Translation((0, -.004, 0)))
            add_solid(C, v, f, "trim_gloss", 40)

        vent(-.655, .905, .098, .060, -.12)
        vent(.655, .905, .098, .060, .12)
        vent(-.072, .915, .108, .048)
        vent(.072, .915, .108, .048)

        # Centre stack: display, climate knobs, switch row.
        yc = dash_y(0, .83)
        tilt = Matrix.Rotation(-.12, 4, "X")
        at = Matrix.Translation((0, yc - .012, .828)) @ tilt
        v, f = rounded_box((.215, .024, .118), .007, 3, at)
        add_solid(C, v, f, "trim_gloss", 40)
        A = np.array(at)
        flat = lambda v2, h=-.0128: np.c_[v2[:, 0], np.full(len(v2), h), v2[:, 1]] @ A[:3, :3].T + A[:3, 3]
        face_n = A[:3, :3] @ (0, -1, 0)
        w, h = .092, .047
        C.add(flat(np.array([(-w, -h), (w, -h), (w, h), (-w, h)]), -.0123), [face_n] * 4, [(0, 1, 2, 3)], "screen", [(0, 0), (1, 0), (1, 1), (0, 1)])
        yk = dash_y(0, .725)
        for x in (-.075, 0, .075):
            v, f = lathe([(.012, .0), (.012, .027), (-.004, .027), (-.006, .0225), (-.022, .0205), (-.0235, .018), (-.0225, 0)][::-1], 28, "y")
            v = np.array(v) + (x, yk - .004, .725)
            self.solid(C, v, f if self.outward(v, f) else [tuple(reversed(q)) for q in f], "trim_gloss", 35)
            v, f = rounded_box((.0022, .002, .014), .0006, 1, Matrix.Translation((x, yk - .0275, .735)))
            add_solid(C, v, f, "gauge_ink", 40)
        for i in range(5):
            x = (i - 2) * .036
            y = dash_y(0, .765)
            v, f = rounded_box((.032, .012, .014), .003, 2, Matrix.Translation((x, y - .003, .762)))
            add_solid(C, v, f, "lamp_red_dash" if i == 2 else "trim", 40)

        # Instrument binnacle.
        tau = -GAUGE_TILT
        frame_g = Matrix.Translation(GAUGE) @ Matrix.Rotation(tau, 4, "X")
        G4 = np.array(frame_g)
        g_put = lambda pts: np.asarray(pts, float) @ G4[:3, :3].T + G4[:3, 3]
        hood = []
        for d, k, lean in ((.11, 1.10, 0), (.0, 1.10, .2), (-.045, 1.085, 1), (-.052, 1.05, 1), (-.047, 1.01, 1), (0, .98, 0)):
            ring = np.array(superellipse((0, 0, .004), (1, 0, 0), (0, 0, 1), .150 * k, .064 * k, 3.0, 44))
            ring[:, 1] = d - lean * .045 * np.clip((ring[:, 2] + .02) / .08, 0, 1)
            hood.append(g_put(ring))
        v, f = loft(hood, caps=(False, False))
        ref = np.array([0, 0, 1.0])
        self.solid(C, v, f, "dash", 45)
        if not self.outward(v, f):
            raise AssertionError("binnacle winding")
        disc = np.array(superellipse((0, .0005, .004), (1, 0, 0), (0, 0, 1), .149, .0635, 3.0, 44))
        n_g = G4[:3, :3] @ (0, -1, 0)
        C.add(g_put(disc), [n_g] * 44, [tuple(range(44))], "gauge_face")
        self.needles["rpm"] = self.dial(C, frame_g, (-DIAL_X, 0), DIAL_R, "rpm")
        self.needles["speed"] = self.dial(C, frame_g, (DIAL_X, 0), DIAL_R, "speed")

        column(C, Matrix.Translation(WHEEL_HUB) @ Matrix.Rotation(-STEER_TILT, 4, "X"))

        front_seats = lambda: [self.seat(x) for x in (-.37, .37)]
        print("    dash", C.triangles())
        moving, faces = self.pedals(C)
        self.moving.update(moving)
        self.points.update(faces)
        for step in (self.wheel_rim, self.console, front_seats, self.bench, self.doors_inside, self.roof_fittings, self.tub):
            k = C.triangles() + 2 * self.half_cabin.triangles()
            step()
            print(f"    {step.__name__:14s} +{C.triangles() + 2 * self.half_cabin.triangles() - k}")
        self.cabin.merge_both(self.half_cabin)
        self.glass.merge_both(self.half_inside)

    @classmethod
    def dial(cls, mesh, at, centre, r, kind):
        """Round gauge in the xz plane of `at`; CarVisual.tsx draws its scale. Returns its needle, pointing up, and
        where that goes."""
        G4 = np.array(at)
        put = lambda pts: np.asarray(pts, float) @ G4[:3, :3].T + G4[:3, 3]
        c = np.array([centre[0], -.001, centre[1]])
        ring_o, ring_i = r * 1.06, r * 1.02
        v, f = lathe([(.002, ring_i), (-.003, ring_i), (-.004, (ring_i + ring_o) / 2), (-.003, ring_o), (.002, ring_o)], 48, "y")
        v = put(np.array(v) + c)
        cls.solid(mesh, v, f if cls.outward(v, f) else [tuple(reversed(q)) for q in f], "accent", 40)
        disc = np.array(superellipse((0, 0, 0), (1, 0, 0), (0, 0, 1), ring_i, ring_i, 2, 32))
        mesh.add(put(disc + c), [G4[:3, :3] @ (0, -1, 0)] * 32, [tuple(range(32))], "gauge_" + kind, disc[:, [0, 2]] / (2.04 * r) + .5)
        needle = Mesh()
        tip, tail, hw = r * .90, -r * .2, .0014
        v = [(-hw, -.004, tail), (hw, -.004, tail), (hw * .5, -.004, tip), (-hw * .5, -.004, tip), (0, -.0055, tail), (0, -.005, tip)]
        add_solid(needle, v, [(0, 1, 4), (1, 2, 5, 4), (2, 3, 5), (3, 0, 4, 5)], "needle", 10)
        v, f = lathe([(-.0085, 0), (-.008, .006), (-.003, .0068), (0, .0068)], 20, "y")
        cls.solid(needle, v, f, "trim_gloss", 40, toward=(0, -1, 0))
        return needle, at @ Matrix.Translation(c)

    @classmethod
    def round_vent(cls, mesh, at, r):
        """Air outlet lying on the frame `at`, blowing along its -y."""
        A = np.array(at)
        put = lambda pts: np.asarray(pts, float) @ A[:3, :3].T + A[:3, 3]
        v, f = lathe([(.03, 1.14 * r), (-.006, 1.14 * r), (-.009, 1.07 * r), (-.006, .96 * r), (.026, .90 * r)], 32, "y")
        cls.solid(mesh, put(v), f if cls.outward(v, f) else [tuple(reversed(q)) for q in f], "trim_gloss", 35)
        mesh.add(put(superellipse((0, .024, 0), (1, 0, 0), (0, 0, 1), .92 * r, .92 * r, 2, 24)), [A[:3, :3] @ (0, -1, 0)] * 24, [tuple(range(24))], "shell")
        for i in (-1, 0, 1):
            w = 2 * r * math.sqrt(1 - (i * .5) ** 2) * .93
            v, f = rounded_box((w, .014, .003), .0012, 1, at @ Matrix.Translation((0, .006, i * .5 * r)) @ Matrix.Rotation(.25, 4, "X"))
            add_solid(mesh, v, f, "trim", 40)
        v, f = lathe([(.004, .22 * r), (-.004, .22 * r), (-.006, .16 * r), (-.006, 0)], 16, "y")
        cls.solid(mesh, put(v), f, "accent", 40, toward=A[:3, :3] @ (0, -1, 0))

    def wheel_rim(self):
        """Modelled about the hub with -Y towards the driver."""
        W = self.steering
        R = .180
        grip = lambda t: 1 + .16 * math.exp(-(((abs(t if t < math.pi else 2 * math.pi - t) - 1.25) / .22) ** 2))
        radius = lambda t: R * (1 - .035 * smooth((-math.cos(t) - .72) / .28))
        rows = []
        for i in range(56):
            t = 2 * math.pi * i / 56
            c, s = math.sin(t), math.cos(t)
            rows.append(superellipse((c * radius(t), 0, s * radius(t)), (c, 0, s), (0, 1, 0), .0145 * grip(t), .0165 * grip(t), 2.2, 12))
        rows.append(rows[0])
        self.closed(W, rows, "leather", 80, caps=(False, False))
        rim_seam(W, radius, lambda t: .0145 * grip(t), lambda t: .0165 * grip(t))
        # Airbag pad.
        rings = [superellipse((0, d, -.006), (1, 0, 0), (0, 0, 1), a, b, 2.7, 32) for d, a, b in ((.024, .052, .048), (.010, .066, .056), (-.006, .070, .058), (-.016, .062, .051), (-.021, .045, .036), (-.022, .012, .010))]
        self.closed(W, rings, "cabin", 60)
        groove(W, rings[3], rings[4], .25, .42)
        horn_sign(W, (0, -.0226, -.033), .9)
        self.badge(W, np.array([0, -.022, -.004]), np.array([1.0, 0, 0]), np.array([0, 0, 1.0]), np.array([0, -1.0, 0]), .016)
        # Spokes: two level, one double at the bottom.
        for a0, wide in ((math.radians(97), .021), (math.radians(263), .021), (math.radians(168), .012), (math.radians(192), .012)):
            c, s = math.sin(a0), math.cos(a0)
            side = np.array([-s, 0, c])
            rings = []
            for t in np.linspace(0, 1, 7):
                r = .045 + (R - .050) * t
                rings.append(superellipse((c * r, .014 - .010 * t, s * r - .004 * (1 - t)), side, (0, 1, 0), wide * (1.25 - .55 * math.sin(t * math.pi) - .15 * t), .0075, 3, 14))
            self.closed(W, rings, "cabin" if wide > .015 else "accent", 60)
        for sx in (-1, 1):
            for dz in (.013, -.013):
                v, f = rounded_box((.030, .010, .018), .003, 2, Matrix.Translation((sx * .096, .002, -.010 + dz * .82)))
                add_solid(W, v, f, "trim_gloss", 40)

    def console(self):
        C = self.cabin
        rows = []
        for y, w, z, zb in ((.50, .125, .665, .3), (.42, .125, .655, .3), (.36, .118, .60, .3), (.30, .110, .545, .28), (.20, .105, .515, .26), (.02, .100, .505, .26), (-.12, .098, .515, .26), (-.20, .098, .545, .26), (-.42, .095, .555, .26), (-.50, .092, .545, .26), (-.53, .088, .50, .26)):
            rows.append([(-w, y, zb), (-w, y, z - .03), (-w + .006, y, z - .010), (-w + .022, y, z), (w - .022, y, z), (w - .006, y, z - .010), (w, y, z - .03), (w, y, zb)])
        v, f = loft(rows, closed=False)
        self.solid(C, v, f, "dash", 45, toward=(0, 0, 1))
        self.solid(C, rows[-1], [tuple(range(8))], "dash", 30, toward=(0, -1, 0))
        lever, knob = self.gear_lever(C, np.array([0, .205, .515]))
        self.moving.update(lever)
        self.points["gear_knob"] = Matrix.Translation(knob)
        # Handbrake.
        h = [np.array(q) for q in ((.035, -.12, .515), (.035, -.02, .545), (.035, .07, .572), (.035, .10, .580))]
        self.closed(C, [superellipse(q, (1, 0, 0), (0, .3, 1), a, a, 2.4, 12) for q, a in zip(h, (.010, .013, .0145, .012))], "leather", 60)
        v, f = tube([(.035, .10, .580), (.035, .112, .5836)], .0065, 10)
        add_solid(C, v, f, "chrome", 40)
        # Cup holders.
        for y in (.095, .015):
            v, f = lathe([(-.045, 0), (-.045, .033), (.001, .036), (.003, .039), (.0, .041)], 28, "z")
            self.solid(C, np.array(v) + (-.040, y, .5095), f, "accent" if y < 0 else "trim", 40, toward=(0, 0, 1))

    @classmethod
    def gear_lever(cls, C, g):
        """Lever standing on the console at g. Its collar joins C; returns the parts that move, posed at the pivot under
        it, and the knob's centre. CarVisual.tsx bends the boot between the two and draws the gate."""
        cls.closed(C, [superellipse(g + (0, 0, h), (1, 0, 0), (0, 1, 0), a, a * 1.12, 2.6, 24) for h, a in ((-.01, .052), (.004, .054), (.008, .050))], "accent", 30)
        lever, gaiter, o = Mesh(), Mesh(), np.array([0, 0, .03])
        boot = [superellipse(o + (0, -.014 * t, .006 + .085 * t), (1, 0, 0), (0, 1, 0), .046 * (1 - t) ** 1.25 + .012 + .0022 * math.cos(t * 26), (.046 * (1 - t) ** 1.25 + .012) * 1.1, 2.4, 20) for t in np.linspace(0, 1, 13)]
        cls.closed(gaiter, boot, "leather", 60)
        v, f = tube([o + (0, -.012, .085), o + (0, -.020, .135)], .0065, 10)
        add_solid(lever, v, f, "chrome", 60)
        knob = [superellipse(o + (0, -.021 - .004 * t, .125 + .058 * t), (1, 0, 0), (0, 1, 0), a, a * 1.1, 2.3, 20) for t, a in ((0, .011), (.1, .015), (.35, .0205), (.65, .0235), (.88, .0205), (.97, .015), (1, .012))]
        cls.closed(lever, knob, "leather", 70)
        top = o + (0, -.0252, .1834)
        v, f = lathe([(.0002, .0122), (.0010, .0130), (.0, .0142), (-.004, .0145)], 20, "z")
        cls.solid(lever, np.array(v) + top, f, "accent", 40, toward=(0, 0, 1))
        disc = np.array(superellipse((0, 0, .0003), (1, 0, 0), (0, 1, 0), .0124, .0124, 2, 20))
        lever.add(disc + top, [(0, 0, 1)] * 20, [tuple(range(20))], "gate", disc[:, :2] / .0248 + .5)
        at = Matrix.Translation(g - o)
        return {"gear_lever": (lever, at), "gear_boot": (gaiter, at)}, g + (0, -.0236, .1627)

    @classmethod
    def pedals(cls, C, shift=(0, 0, 0)):
        """Throttle, brake and clutch, each hanging from its pivot, and a rest for the left foot in C. Returns the parts
        that move and, for the driver's soles, the middle of each face with -y out of it."""
        moving, faces = {}, {}
        for name, x, w, h, z in (("throttle", -.275, .042, .115, .325), ("brake", -.375, .062, .055, .36), ("clutch", -.475, .055, .055, .36)):
            pivot = np.array([x, .72, z + .28])
            P = Mesh()
            m = Matrix.Translation(np.array([x, .70, z]) - pivot) @ Matrix.Rotation(-.55, 4, "X")
            v, f = rounded_box((w, .012, h), .005, 2, m)
            add_solid(P, v, f, "rubber", 40)
            for i in range(-2, 3):
                v, f = rounded_box((w * .8, .004, h * .07), .0012, 1, m @ Matrix.Translation((0, -.007, i * h * .17)))
                add_solid(P, v, f, "chrome", 40)
            v, f = tube([(0, -.01, -.27), (0, .02, -.16), (0, 0, 0)], .007, 8)
            add_solid(P, v, f, "trim", 60)
            at = Matrix.Translation(pivot + shift)
            moving["pedal_" + name] = P, at
            faces[f"pedal_{name}_face"] = at @ m @ Matrix.Translation((0, -.009, 0))
        v, f = rounded_box((.075, .02, .24), .008, 2, Matrix.Translation(np.array([-.60, .72, .36]) + shift) @ Matrix.Rotation(-.75, 4, "X"))
        add_solid(C, v, f, "rubber", 40)
        return moving, faces

    def cushion(self, centre, along, up, length, width, thick, bolster, taper, count=30, rows=13):
        """Padded slab: rounded ends, raised side bolsters, lighter centre panel."""
        centre, along, up = np.array(centre, float), unit(along), unit(up)
        right = np.array([1.0, 0, 0])
        rings = []
        fine = np.linspace(0, 2 * math.pi, 721)
        outline = np.stack([np.sign(np.cos(fine)) * np.abs(np.cos(fine)) ** .5, np.sign(np.sin(fine)) * np.abs(np.sin(fine)) ** .62], 1)
        reach = np.r_[0, np.cumsum(np.linalg.norm(np.diff(outline * (width / 2, thick), axis=0), axis=1))]
        # Even steps, tightened where the outline turns.
        bend = np.r_[0, np.cumsum(np.abs(np.diff(np.unwrap(np.arctan2(*np.gradient(outline * (width / 2, thick), axis=0).T)))))]
        pace = reach / reach[-1] + 1.2 * bend / bend[-1]
        section = np.stack([np.interp(np.linspace(0, pace[-1], count, endpoint=False), pace, outline[:, i]) for i in (0, 1)], 1)
        for s in np.linspace(0, 1, rows):
            t = .5 - .5 * math.cos(math.pi * s)
            e = 2 * t - 1
            k = (1 - abs(e) ** 7) ** .5 if abs(e) < 1 else 0
            w = width / 2 * (1 - taper * t) * (.86 + .14 * k)
            ring = []
            for x, z in section:
                sa = z
                h = thick * (.5 if sa > 0 else .45) * (.35 + .65 * k)
                lift = bolster * smooth((abs(x) - .55) / .35) * (1 - .3 * t) * (sa > 0)
                groove = -.006 * math.exp(-(((abs(x) - .56) / .05) ** 2)) * (sa > 0)
                ring.append(centre + along * (t - .5) * length + right * x * w + up * (z * h + (lift + groove) * abs(z) ** .5 * k))
            rings.append(ring)
        v, f = loft(rings)
        if not self.outward(v, f):
            f = [tuple(reversed(q)) for q in f]
        v = np.array(v)
        # Split faces by material but shade them together.
        both = Mesh()
        add_solid(both, v, f, "fabric", 75)
        local = lambda p: ((p - centre) @ right / (width / 2), (p - centre) @ up)
        verts = np.vstack(both.v)
        for i, q in enumerate(both.f):
            m = verts[list(q)].mean(0)
            x, h = local(m)
            t = (m - centre) @ along / length + .5
            if h > 0 and abs(x) < .56 * (1 - taper * t) and .06 < t < .94:
                both.m[i] = "fabric_light"
        self.cabin.merge(both)

    def seat(self, x):
        C = self.cabin
        self.cushion((x, -.17, .385), (0, -1, -.14), (0, -.14, 1), .50, .50, .15, .040, .06)
        lean = unit((0, -.36, 1))
        up = unit((0, 1, .36))
        self.cushion((x, -.505, .685), lean, up, .60, .50, .13, .045, .16)
        self.cushion(np.array((x, -.505, .685)) + lean * .425, lean, up, .17, .25, .095, .0, .06, 24, 10)
        for sx in (-.05, .05):
            p = np.array((x + sx, -.505, .685))
            v, f = tube([p + lean * .28, p + lean * .37], .006, 8)
            add_solid(C, v, f, "chrome", 60)
        v, f = rounded_box((.42, .42, .10), .02, 2, Matrix.Translation((x, -.20, .295)))
        add_solid(C, v, f, "trim", 40)
        # Belt buckle beside the seat.
        s = -1 if x > 0 else 1
        v, f = rounded_box((.022, .03, .085), .006, 2, Matrix.Translation((x + s * .262, -.36, .50)))
        add_solid(C, v, f, "trim", 40)

    def bench(self):
        self.cushion((0, -.87, .40), (0, -1, -.10), (0, -.1, 1), .48, 1.26, .15, .0, 0, 36)
        lean, up = unit((0, -.42, 1)), unit((0, 1, .42))
        self.cushion((0, -1.20, .70), lean, up, .60, 1.24, .13, .0, .04, 36)
        for x in (-.34, .34):
            self.cushion(np.array((x, -1.20, .70)) + lean * .385, lean, up, .13, .24, .08, .0, .06, 24, 9)

    def doors_inside(self, doors=(("door_f", .70, -.10), ("door_r", -.26, -.88)), up=0.0):
        """Door cards hang from the inner side of the lower body surface. `up` shifts everything on them."""
        L, C = self.lower, self.half_cabin
        us, vs = ticks(L.nu, {-1: 1}), ticks(L.nv, {-1: 1})
        for name, y0, y1 in doors:
            high = L.T[-1] - .012
            a, b = L.points([("side", y0 + .11, .6)])[0][0], L.points([("side", y1 - .055, .6)])[0][0]
            t = lambda z: L.points([("side", (y0 + y1) / 2, z + up)])[0][1]
            card = round_corners([(a, t(.285)), (b, t(.285)), (b, high), (a, high)], .02, .07)
            insert = round_corners([(a + .10, t(.70)), (b - .06, t(.70)), (b - .06, t(.865)), (a + .10, t(.865))], .05, .07)
            pocket = round_corners([(a + .06, t(.31)), (b - .10, t(.31)), (b - .16, t(.47)), (a + .06, t(.47))], .04, .07)
            offs = .062
            skin(C, L, region(L, [card], [grow(insert, .002), grow(pocket, .002)], us, vs), "dash", offset=-offs, flip=True, depth=.02, edge=.003)
            skin(C, L, region(L, [insert], [], us, vs), "fabric_light", offset=-offs + .002, flip=True, depth=.01, edge=.003)
            skin(C, L, region(L, [pocket], [], us, vs), "trim", offset=-offs + .03, flip=True, flange=False)
            lip = grow(pocket, 0)
            p, n = L.at(np.array([q for q in lip if q[1] > t(.44)]))
            order = np.argsort(p[:, 1])
            v, f = tube((p - n * (offs + .006))[order], .008, 8)
            add_solid(C, v, f, "dash", 60)
            # Armrest with grab recess, latch and switches.
            span = y0 - y1
            rings = []
            for k in np.linspace(0, 1, 12):
                y = y0 - span * (.10 + .80 * k)
                x = L.sample(*L.look("side", y, .66 + up))[0][0] - offs
                w = .062 * (1 - .75 * abs(2 * k - 1) ** 6)
                rings.append(superellipse((x - w * .42, y, .672 + up + .012 * k), (1, 0, 0), (0, 0, 1), w, .023, 3.2, 14))
            self.closed(C, rings, "leather", 60)
            y = y0 - span * .24
            x = L.sample(*L.look("side", y, .66 + up))[0][0] - offs
            v, f = rounded_box((.052, .13 if name == "door_f" else .07, .010), .003, 2, Matrix.Translation((x - .028, y, .697 + up)))
            add_solid(C, v, f, "trim_gloss", 40)
            for i in range(2 if name == "door_f" else 1):
                v, f = rounded_box((.016, .028, .008), .002, 2, Matrix.Translation((x - .028, y + .028 - i * .045, .704 + up)))
                add_solid(C, v, f, "trim", 40)
            v, f = rounded_box((.010, .095, .020), .004, 2, Matrix.Translation((x - .014, y0 - span * .12, .80 + up)))
            add_solid(C, v, f, "chrome", 40)
            yy = y0 - .02
            x = L.sample(*L.look("side", yy, .40 + up))[0][0] - offs
            v, f = lathe([(.004, 0), (.003, .066), (-.004, .072), (.002, .078)], 24, "x")
            self.solid(C, np.array(v) * (-1, 1, 1) + (x - .004, yy, .40 + up), f, "trim", 40, toward=(-1, 0, 0))

    def rear_mirror(self, at, stalk, top):
        """Interior mirror turned to the driver; its stalk leaves through `stalk` for the windscreen at height `top`."""
        C = self.cabin
        m = Matrix.Translation(at) @ Matrix.Rotation(.33, 4, "Z") @ Matrix.Rotation(-.12, 4, "X")
        A = np.array(m)
        put = lambda pts: np.asarray(pts, float) @ A[:3, :3].T + A[:3, 3]
        rings = [put(superellipse((0, d, 0), (1, 0, 0), (0, 0, 1), a, b, 3.6, 32)) for d, a, b in ((0, .118, .034), (.004, .122, .037), (.018, .120, .035), (.032, .095, .024), (.036, .05, .01))]
        self.closed(C, rings, "trim", 50, caps=(False, True))
        face = put(superellipse((0, .001, 0), (1, 0, 0), (0, 0, 1), .1175, .0335, 3.6, 32))
        C.add(face, [A[:3, :3] @ (0, -1, 0)] * 32, [tuple(range(32))], "mirror")
        glass = self.house.sample(*self.house.look("front", .001, top))[0]
        v, f = tube([np.array(at) + (0, .027, .007), stalk, glass * (0, 1, 1) + (0, -.012, 0)], [.008, .008, .018], 10)
        add_solid(C, v, f, "trim", 60)

    def roof_fittings(self):
        C = self.cabin
        self.rear_mirror((0, .235, 1.305), (0, .285, 1.335), 1.345)
        for sx in (-1, 1):
            p = self.roof.sample(*self.roof.look("top", .34, .02))[0]
            v, f = rounded_box((.32, .15, .016), .007, 2, Matrix.Translation((sx * .33, .035, p[2] - .048)) @ Matrix.Rotation(-.17, 4, "X"))
            add_solid(C, v, f, "headliner", 40)
            for y in (-.02, -.75):
                q = self.roof.sample(*self.roof.look("top", .53, y))[0]
                x = sx * (q[0] - .012)
                v, f = tube([(x, y + .09, q[2] - .040), (x - sx * .02, y + .075, q[2] - .062), (x - sx * .022, y, q[2] - .068), (x - sx * .02, y - .075, q[2] - .062), (x, y - .09, q[2] - .040)], .0075, 8)
                if y < -.1 or sx > 0:
                    add_solid(C, v, f, "headliner", 60)
        z = self.roof.sample(*self.roof.look("top", .01, .02))[0][2]
        v, f = rounded_box((.15, .10, .022), .008, 2, Matrix.Translation((0, -.02, z - .030)))
        add_solid(C, v, f, "headliner", 40)
        v, f = rounded_box((.055, .032, .008), .003, 2, Matrix.Translation((0, -.02, z - .043)))
        add_solid(C, v, f, "lens_dull", 40)

    def tub(self):
        """Floor, bulkhead, parcel shelf and the dark walls behind the doors."""
        C, H = self.cabin, self.half_cabin
        rows = []
        for y, z, x in ((.98, .72, .80), (.93, .52, .80), (.86, .36, .82), (.74, .275, .845), (.60, .262, .845), (-.55, .262, .845), (-.62, .32, .845), (-.86, .325, .82), (-.861, .325, .49), (-1.12, .33, .49), (-1.30, .50, .49), (-1.52, .80, .49)):
            rows.append([(-x, y, z + .16), (-x, y, z), (0, y, z), (x, y, z), (x, y, z + .16)])
        v, f = loft(rows, closed=False)
        self.solid(C, v, f, "carpet", 30, toward=(0, 0, 1))
        for x in (-.37, .37):
            v, f = rounded_box((.40, .56, .012), .005, 1, Matrix.Translation((x, .40, .268)))
            add_solid(C, v, f, "rubber", 40)
        v = [(-.735, -1.36, .955), (.735, -1.36, .955), (.60, -1.74, .955), (-.60, -1.74, .955)]
        C.add(v, [(0, 0, 1)] * 4, [(0, 1, 2, 3)][::1], "carpet")
        C.add(v, [(0, 0, 1)] * 4, [(3, 2, 1, 0)], "carpet")
        L = self.lower
        reg = region(L, [round_corners(L.points([("uv", 9.2, 2.0), ("uv", 21.5, 2.0), ("uv", 21.5, 9.9), ("uv", 9.2, 9.9)]), 0)], [], ticks(L.nu, {-1: 1}), ticks(L.nv, {-1: 1}))
        skin(H, L, reg, "trim", offset=-.034, flange=False, flip=True)
        # Belts on the B pillars.
        for sx in (-1, 1):
            p, n = self.house.sample(*self.house.look("side", -.20, 1.17))
            a = p * (sx, 1, 1) + (-sx * .045, 0, 0)
            pts = [a, a + (sx * .02, -.012, -.25), a + (sx * .035, -.02, -.50), a + (sx * .03, -.03, -.80)]
            verts = []
            for q in pts:
                verts.append([q + (0, .022, 0), q + (0, -.022, 0)])
            v, f = loft(verts, closed=False)
            self.solid(C, v, f, "fabric", 40, toward=(-sx, 0, 0))
            v, f = rounded_box((.02, .05, .03), .006, 2, Matrix.Translation(a))
            add_solid(C, v, f, "trim", 40)


def three_dials(mesh, at):
    """Speed, revs and boost side by side."""
    return {
        "speed": Car.dial(mesh, at, (-.104, -.003), .042, "speed"),
        "rpm": Car.dial(mesh, at, (0, 0), .052, "rpm"),
        "boost": Car.dial(mesh, at, (.100, -.003), .038, "boost"),
    }


def column(mesh, hub):
    """Steering column behind the wheel posed by `hub`, with its two stalks."""
    H = np.array(hub)
    put = lambda pts: np.asarray(pts, float) @ H[:3, :3].T + H[:3, 3]
    Car.closed(mesh, [put(superellipse((0, d, -.008), (1, 0, 0), (0, 0, 1), a, b, 3, 20)) for d, a, b in ((.028, .040, .042), (.034, .048, .050), (.10, .052, .055), (.27, .06, .06))], "trim")
    for sx in (-1, 1):
        v, f = tube(put([(sx * .04, .055, .012), (sx * .10, .050, .020), (sx * .152, .041, .026), (sx * .181, .037, .028)]), [.007, .0065, .0075, .0085], 10)
        add_solid(mesh, v, f, "trim", 60)


def horn_sign(mesh, at, size):
    """Trumpet pressed into the pad, facing -y."""
    p = np.array([(-.0075, -.0022), (-.0035, -.0022), (.0055, -.0068), (.0055, .0068), (-.0035, .0022), (-.0075, .0022)]) * size
    mesh.add(np.c_[p[:, 0], np.zeros(6), p[:, 1]] + at, [(0, -1, 0)] * 6, [(0, 1, 4, 5), (1, 2, 3, 4)], "lens_dull")


def groove(mesh, a, b, t0, t1):
    """Dark parting line on a pad, between two of its rings."""
    a, b = np.array(a), np.array(b)
    n = len(a)
    v = np.vstack([a + (b - a) * t for t in (t0, t1)]) - (0, .0004, 0)
    f = [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)]
    Car.solid(mesh, v, f, "shell", 60, toward=(0, -1, 0))


def rim_seam(mesh, radius, radial, axial, count=150):
    """Seam along the inside of a leather rim, where the driver sees it, closed with slanted stitches. The three
    functions give the rim's radius and the half axes of its tube at each angle from the top."""

    def place(t):
        out, along = np.array([math.sin(t), 0, math.cos(t)]), np.array([math.cos(t), 0, -math.sin(t)])
        n = unit(-out * .77 + np.array([0, -.64, 0]))
        return out * (radius(t) - .80 * radial(t)) - np.array([0, .66 * axial(t), 0]), along, n, np.cross(along, n)

    def quad(corners, n, mat):
        a, b, c = corners[:3]
        mesh.add(corners, [n] * 4, [(0, 1, 2, 3) if np.cross(b - a, c - a) @ n > 0 else (3, 2, 1, 0)], mat)

    for i in range(56):
        (p, _, n, s), (q, _, m, r) = place(2 * math.pi * i / 56), place(2 * math.pi * (i + 1) / 56)
        lift = .0003
        quad([p - s * .0011 + n * lift, q - r * .0011 + m * lift, q + r * .0011 + m * lift, p + s * .0011 + n * lift], unit(n + m), "shell")
    for i in range(count):
        p, along, n, s = place(2 * math.pi * (i + .5) / count)
        a, b = p + n * .0007 - along * .0023 - s * .0017, p + n * .0007 + along * .0023 + s * .0017
        w = unit(np.cross(b - a, n)) * .0006
        quad([a - w, b - w, b + w, a + w], n, "stitch")


def sport_wheel(W):
    """Three drilled spokes and a round pad, modelled about the hub with -Y towards the driver."""
    R = .180
    grip = lambda t: 1 + .20 * math.exp(-(((abs(t if t < math.pi else 2 * math.pi - t) - 1.2) / .20) ** 2))
    rows = []
    for i in range(56):
        t = 2 * math.pi * i / 56
        c, s = math.sin(t), math.cos(t)
        rows.append(superellipse((c * R, 0, s * R), (c, 0, s), (0, 1, 0), .0150 * grip(t), .0170 * grip(t), 2.2, 12))
    rows.append(rows[0])
    Car.closed(W, rows, "leather", 80, caps=(False, False))
    rim_seam(W, lambda t: R, lambda t: .0150 * grip(t), lambda t: .0170 * grip(t))
    rings = [superellipse((0, d, -.004), (1, 0, 0), (0, 0, 1), a, a, 2, 32) for d, a in ((.026, .044), (.010, .052), (-.008, .054), (-.017, .048), (-.020, .036), (-.0205, .010))]
    Car.closed(W, rings, "cabin", 60)
    groove(W, rings[3], rings[4], .25, .42)
    for a0 in (math.radians(98), math.radians(262), math.radians(180)):
        c, s = math.sin(a0), math.cos(a0)
        across = np.array([-s, 0, c])
        rings = []
        for t in np.linspace(0, 1, 7):
            r = .040 + (R - .045) * t
            rings.append(superellipse((c * r, .012 - .009 * t, s * r), across, (0, 1, 0), .020 * (1.15 - .45 * math.sin(t * math.pi)), .006, 3, 14))
        Car.closed(W, rings, "accent", 60)
        for t, hole in ((.34, .0062), (.52, .0054), (.68, .0046)):
            r = .040 + (R - .045) * t
            Car.solid(W, superellipse((c * r, .012 - .009 * t - .0064, s * r), (1, 0, 0), (0, 0, 1), hole, hole, 2, 14), [tuple(range(14))], "shell", 40, toward=(0, -1, 0))


# ---------------------------------------------------------------- wheels


TREAD_REPEAT = 36


def tread_normals(size=256):
    """Tileable normal map: slanted lateral sipes; one tile is one tread pitch by 6 cm of width."""
    y, x = np.mgrid[0:size, 0:size] / size
    d = np.zeros((size, size))
    for shift, slope, w in ((0, .5, .09), (.5, .5, .045)):
        t = (x + slope * np.abs(y - .5) + shift) % 1
        d = np.maximum(d, np.clip(1 - (np.abs(t - .5) - w) / .03, 0, 1))
    gy, gx = np.gradient(-np.pad(d, 2, mode="wrap"))
    gx, gy = gx[2:-2, 2:-2] * 9, gy[2:-2, 2:-2] * 9
    n = np.stack([-gx, -gy, np.ones_like(gx)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    rgba = np.ones((size, size, 4), np.float32)
    rgba[..., :3] = n * .5 + .5
    im = bpy.data.images.new("tread_normal", size, size)
    im.colorspace_settings.name = "Non-Color"
    im.pixels.foreach_set(rgba.ravel())
    im.pack()
    return im


def tyre(W):
    """Tyre and barrel of a right-hand wheel about its hub, outside towards +X."""
    half = [(.100, .238), (.1025, .256), (.1014, .276), (.0972, .291), (.0915, .3005), (.0850, .3065), (.0770, .3105), (.0600, .3138), (.0560, .3142), (.0545, .3075), (.0475, .3075), (.0460, .3146), (.0190, .3150), (.0175, .3080), (.0105, .3080), (.0090, .3150)]
    bead = [(.080, .2235), (.090, .2265), (.096, .231), (.0965, .2335), (.0985, .2345)]
    prof = bead + half
    prof = [(-a, r) for a, r in [(.090, .2265), (.100, .245), (.1012, .276), (.0955, .294), (.0790, .3110)]] + [(-.030, .3150)] + [(a, r) for a, r in reversed(prof)]
    seg = 52
    v, f = lathe(prof, seg)
    if not Car.outward(v, f):
        f = [tuple(reversed(q)) for q in f]
    along = np.r_[0, np.cumsum(np.linalg.norm(np.diff(np.array(prof), axis=0), axis=1))]
    m, uv = len(prof), []
    for q in f:
        i = {k // m for k in q}
        wrap = 0 in i and seg - 1 in i
        # The side walls take one flat texel of the tread map.
        tread = max(abs(v[k][0]) for k in q) < .0882 and min(math.hypot(v[k][1], v[k][2]) for k in q) > .3
        uv.append([((k // m + (seg if wrap and k // m == 0 else 0)) / seg * TREAD_REPEAT, along[k % m] / .06) if tread else (0, .25) for k in q])
    add_solid(W, v, f, "rubber", 60, uv)

    # Barrel and lips.
    lip = [(.0880, .2290), (.0935, .2262), (.0955, .2215), (.0935, .2150), (.0850, .2105), (.0600, .2040), (.0, .1990), (-.0880, .1990), (-.0900, .2255)]
    v, f = lathe(lip, 42)
    v = np.array(v)
    inward = []
    for q in f:
        n = np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]])
        inward.append(q if n @ (unit(v[q[0]] * (0, 1, 1)) - (1, 0, 0)) < 0 else tuple(reversed(q)))
    bright = [q for q in inward if min(v[k][0] for k in q) > .058]
    dark = [q for q in inward if min(v[k][0] for k in q) <= .058]
    add_solid(W, v, bright, "rim", 50)
    add_solid(W, v, dark, "rim_dark", 50)


def wheel():
    W = Mesh()
    tyre(W)

    # Five twin spokes: they leave the hub as one and open towards the rim.
    for k in range(5):
        base = 2 * math.pi * k / 5
        for sign in (-1, 1):
            rings, faces_front = [], None
            for t in np.linspace(0, 1, 8):
                r = .030 + .1735 * t
                ang = base + sign * (.10 + .205 * smooth(t * 1.05) * 1.0)
                d = np.array([0, math.cos(ang), math.sin(ang)])
                side = np.array([0, -math.sin(ang), math.cos(ang)])
                x = .058 + .013 * t**2.2 - .012 * math.sin(math.pi * min(1, t * 1.1))
                w = .0165 - .0075 * math.sin(math.pi * min(t * .9 + .1, 1)) + .002 * t
                deep = .034 - .010 * t
                c = d * r
                ring = [(x, w * .72), (x - .0025, w * .93), (x - .010, w * 1.05), (x - deep, w * .9), (x - deep, -w * .9), (x - .010, -w * 1.05), (x - .0025, -w * .93), (x, -w * .72)]
                rings.append([c + np.array([a, 0, 0]) + side * b for a, b in ring])
            v, f = loft(rings)
            if not Car.outward(v, f):
                f = [tuple(reversed(q)) for q in f]
            v = np.array(v)
            add_solid(W, v, f, "rim", 48)
    hub(W)
    return W


def hub(W):
    """Nave with its cap, five bolts, valve and the brake disc."""

    def spin(profile, seg, mat, angle=35):
        v, f = lathe(profile, seg)
        add_solid(W, v, f if Car.outward(v, f) else [tuple(reversed(q)) for q in f], mat, angle)

    spin([(.024, .046), (.046, .050), (.055, .047), (.0575, .040), (.0575, .030), (.055, .0285), (.055, 0)], 40, "rim")
    spin([(.053, .0275), (.0590, .0270), (.0610, .0240), (.0615, 0)], 32, "trim_gloss")
    Car.badge(W, np.array([.0616, 0, 0]), np.array([0, 1.0, 0]), np.array([0, 0, 1.0]), np.array([1.0, 0, 0]), .0135, 20)
    for k in range(5):
        a = 2 * math.pi * (k + .5) / 5
        v, f = lathe([(.040, .0078), (.0600, .0078), (.0620, .0062), (.0620, 0)], 6)
        v = np.array(v) + (0, .0385 * math.cos(a), .0385 * math.sin(a))
        add_solid(W, v, f if Car.outward(v, f) else [tuple(reversed(q)) for q in f], "chrome", 30)
    # Valve.
    v, f = tube([(.070, .196, 0), (.082, .186, 0)], .003, 6)
    add_solid(W, v, f, "rubber", 60)
    # Brake disc turns with the wheel.
    spin([(-.020, .060), (-.020, .1290), (-.0185, .1305), (.0005, .1305), (.002, .1290), (.002, .0780), (.0045, .0745), (.020, .0720), (.022, .0690), (.022, 0)], 40, "disc", 30)


def caliper():
    """Right-hand caliper about the hub, clamped over the trailing side of the disc."""
    W = Mesh()
    rows = []
    for a in np.radians(np.linspace(152, 214, 12)):
        d = np.array([0, math.cos(a), math.sin(a)])
        e = 1 - .10 * abs((math.degrees(a) - 183) / 31) ** 4
        ring = [(.016, .092), (.026, .096), (.028, .108), (.028, .134 * e), (.020, .146 * e), (-.032, .146 * e), (-.042, .134 * e), (-.042, .096), (-.030, .090), (-.026, .092), (-.026, .134 * e), (.008, .134 * e), (.008, .092)]
        rows.append([np.array([x, 0, 0]) + d * r for x, r in ring])
    v, f = loft(rows)
    add_solid(W, v, f if Car.outward(v, f) else [tuple(reversed(q)) for q in f], "caliper", 35)
    # Hub carrier and damper strut.
    q, g = tube([(-.03, 0, 0), (-.12, 0, 0)], [.045, .035], 12)
    add_solid(W, q, g, "trim", 40)
    q, g = tube([(-.13, 0, -.02), (-.16, -.01, .30)], .024, 10)
    add_solid(W, q, g, "trim", 40)
    return W


# ---------------------------------------------------------------- helpers that need fonts or splines


def spline(points, count):
    """Centripetal Catmull-Rom through the points, resampled at even arc length."""
    P = np.asarray(points, float)
    P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]])
    out = []
    for i in range(1, len(P) - 2):
        p0, p1, p2, p3 = P[i - 1 : i + 3]
        t0 = 0.0
        t1 = t0 + np.linalg.norm(p1 - p0) ** .5
        t2 = t1 + np.linalg.norm(p2 - p1) ** .5
        t3 = t2 + np.linalg.norm(p3 - p2) ** .5
        for t in np.linspace(t1, t2, 16, endpoint=False):
            a1 = (t1 - t) / (t1 - t0) * p0 + (t - t0) / (t1 - t0) * p1
            a2 = (t2 - t) / (t2 - t1) * p1 + (t - t1) / (t2 - t1) * p2
            a3 = (t3 - t) / (t3 - t2) * p2 + (t - t2) / (t3 - t2) * p3
            b1 = (t2 - t) / (t2 - t0) * a1 + (t - t0) / (t2 - t0) * a2
            b2 = (t3 - t) / (t3 - t1) * a2 + (t - t1) / (t3 - t1) * a3
            out.append((t2 - t) / (t2 - t1) * b1 + (t - t1) / (t2 - t1) * b2)
    out.append(P[-2])
    out = np.array(out)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(out, axis=0), axis=1))]
    w = np.linspace(0, s[-1], count)
    return np.stack([np.interp(w, s, out[:, k]) for k in range(out.shape[1])], 1)


_fonts = {}


def text_mesh(string, font, size, resolution=2, extrude=0.0, bold=False):
    """Centred text as (vertices, faces): 2D when flat, with a height column when extruded. size = capital height."""
    if font not in _fonts:
        _fonts[font] = bpy.data.fonts.load(os.path.join(FONTS, font))
    cu = bpy.data.curves.new("text", "FONT")
    cu.body, cu.font, cu.resolution_u = string, _fonts[font], resolution
    cu.align_x, cu.align_y = "CENTER", "CENTER"
    cu.size = size / .72
    cu.extrude = extrude
    if bold:
        cu.offset = size * .008
    ob = bpy.data.objects.new("text", cu)
    bpy.context.scene.collection.objects.link(ob)
    me = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    v = np.array([tuple(p.co) for p in me.vertices])
    f = [tuple(p.vertices) for p in me.polygons]
    bpy.data.objects.remove(ob)
    v[:, :2] -= (v[:, :2].min(0) + v[:, :2].max(0)) / 2
    if not extrude:
        z = np.cross(v[f[0][1]] - v[f[0][0]], v[f[0][2]] - v[f[0][0]])[2]
        return v[:, :2], f if z > 0 else [tuple(reversed(q)) for q in f]
    return v, f


# Driver geometry in the Blender frame; the wheel hub, dial plane and eye point are used by CarVisual.tsx.
EYE = (-.37, -.24, 1.17)
SEAT = (-.37, -.22, .50)
WHEEL_HUB = (-.37, .195, .885)
STEER_TILT = math.radians(24)
GAUGE = (-.37, .412, .926)
GAUGE_TILT = math.radians(18)
DIAL_X, DIAL_R = .076, .047


# ---------------------------------------------------------------- traffic and parked models


ATLAS = (2048, 1024)
WHEEL_MAP = 512
PLATES = ("KTL 4472", "BNV 0915", "DRS 7306", "FHM 2281", "GLP 5540", "HZC 8163", "JWT 3097", "LXB 6624", "MVK 1758", "PDN 9402", "RGF 0337", "TSC 5819")
HIDDEN = {"plate", "ink", "letters"}
SEE_THROUGH = {"glass", "glass_inside", "lens_clear", "lens_red"}
# (front lamps, rear lamps, indicators); a brake lamp is a full-strength rear lamp.
LAMP = {"lamp_head": (1, 0, 0), "lamp_beam": (1, 0, 0), "lamp_tail": (0, .5, 0), "lamp_brake": (0, 1, 0), "lamp_amber": (0, 0, 1)}


class Target:
    """The detailed mesh as a ray target that answers with material and shading normal."""

    def __init__(self, meshes, half=True, skip=frozenset()):
        whole = Mesh()
        for m in meshes:
            whole.merge(m)
        self.v, self.n = np.vstack(whole.v), np.vstack(whole.n)
        tris, mats = [], []
        for f, m in zip(whole.f, whole.m):
            if m in HIDDEN or m in skip or (half and max(self.v[i][0] for i in f) < -.03):
                continue
            for i in range(1, len(f) - 1):
                tris.append((f[0], f[i], f[i + 1]))
                mats.append(m)
        self.tris, self.mats = np.array(tris), mats
        a, b, c = (self.v[self.tris[:, i]] for i in range(3))
        self.face = unit(np.cross(b - a, c - a))
        self.bvh = BVHTree.FromPolygons(self.v.tolist(), tris)

    def shade(self, index, point):
        i = self.tris[index]
        a, b, c = self.v[i]
        e, f, d = b - a, c - a, point - a
        ee, ef, ff, de, df = e @ e, e @ f, f @ f, d @ e, d @ f
        k = ee * ff - ef * ef
        if k < 1e-20:
            return self.face[index]
        v, w = (ff * de - ef * df) / k, (ee * df - ef * de) / k
        return unit(self.n[i[0]] * (1 - v - w) + self.n[i[1]] * v + self.n[i[2]] * w)


def bake(target, P, N, T, B, look, colours, start=.034, reach=.16):
    """Shoots each texel at the detailed mesh. Returns colour, normal, (paint, roughness, metalness) and lamp maps."""
    count = len(P)
    colour, normal = np.zeros((count, 3)), np.tile([0, 0, 1.0], (count, 1))
    orm, lamps = np.tile([0, .9, 0.0], (count, 1)), np.zeros((count, 3))
    ray, face, mats, shade = target.bvh.ray_cast, target.face, target.mats, target.shade
    origin = P - look * start
    for i in range(count):
        o, d = Vector(origin[i]), Vector(look[i])
        left, tint, pane, first = start + reach, None, None, True
        for _ in range(24):
            loc, _, k, dist = ray(o, d, left)
            if loc is None:
                break
            left -= dist + 2e-4
            o = loc + d * 2e-4
            if face[k] @ look[i] > 0:
                continue
            m = mats[k]
            if m in SEE_THROUGH:
                if pane is None:
                    pane = m
                    if m == "glass":
                        left = 1.1
                if m == "lens_red":
                    tint = (.55, .02, .02)
                continue
            c, rough, metal = colours[m]
            paint = m == "paint"
            colour[i] = (1, 1, 1) if paint else c
            if pane == "glass":
                colour[i] = colour[i] * .3 if not paint else (.02, .02, .02)
                paint = False
            elif pane is not None:
                if tint:
                    colour[i] = np.minimum(colour[i] * 1.6 + .05, 1) * tint
                lamps[i] = LAMP.get(m, (0, 0, 0))
            else:
                n = shade(k, np.array(loc))
                normal[i] = n @ T[i], n @ B[i], max(n @ N[i], .15)
                if m == "lamp_amber":
                    lamps[i] = (0, 0, 1)
            # Near-black parts count as painted: tinting them shows nothing, and shut lines blur to dark instead of white.
            orm[i] = (1, .17, 0) if paint else (float(colour[i].max() < .05), .05 if pane else rough, 0 if pane else metal)
            break
        if pane == "glass" and orm[i][1] == .9:
            colour[i], orm[i] = (.012, .015, .016), (1, .05, 0)
    return colour, unit(normal), orm, lamps


def occlusion(target, P, N, rays=20, reach=.9, lift=.03):
    """Share of the sky each point sees past the target and the road."""
    rng = np.random.default_rng(3)
    u, w = rng.random(rays), rng.random(rays) * 2 * math.pi
    base = np.stack([np.sqrt(u) * np.cos(w), np.sqrt(u) * np.sin(w), np.sqrt(1 - u)], 1)
    out = np.ones(len(P))
    ray = target.bvh.ray_cast
    for i in range(len(P)):
        n = N[i]
        t = unit(np.cross(n, (0, 0, 1) if abs(n[2]) < .9 else (0, 1, 0)))
        dirs = base[:, :1] * t + base[:, 1:2] * np.cross(n, t) + base[:, 2:] * n
        o = Vector(P[i] + n * lift)
        open_ = 0.0
        for d in dirs:
            if ray(o, Vector(d), reach)[0] is not None:
                continue
            # The road under the car hides the rest of the lower half.
            down = P[i][2] / -d[2] if d[2] < -1e-3 else 9
            open_ += 1 if down > 2.5 else .25 + .3 * down
        out[i] = min(1, open_ / rays)
    return out


def flat_material(name, images):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nodes, links = m.node_tree.nodes, m.node_tree.links
    b = nodes["Principled BSDF"]

    def texture(key):
        n = nodes.new("ShaderNodeTexImage")
        n.image = images[key]
        return n

    links.new(texture("colour").outputs[0], b.inputs["Base Color"])
    split = nodes.new("ShaderNodeSeparateColor")
    links.new(texture("orm").outputs[0], split.inputs[0])
    links.new(split.outputs["Green"], b.inputs["Roughness"])
    links.new(split.outputs["Blue"], b.inputs["Metallic"])
    bump = nodes.new("ShaderNodeNormalMap")
    links.new(texture("normal").outputs[0], bump.inputs["Color"])
    links.new(bump.outputs[0], b.inputs["Normal"])
    if "lamps" in images:
        links.new(texture("lamps").outputs[0], b.inputs["Emission Color"])
        b.inputs["Emission Strength"].default_value = 1
    m.use_backface_culling = True
    return m


def image(name, data, colour=False):
    h, w = data.shape[:2]
    im = bpy.data.images.new(name, w, h)
    im.colorspace_settings.name = "sRGB" if colour else "Non-Color"
    rgba = np.ones((h, w, 4), np.float32)
    # Pixels are stored encoded; colours arrive linear.
    rgba[..., :3] = np.where(data <= .0031308, data * 12.92, 1.055 * np.maximum(data, 1e-9) ** (1 / 2.4) - .055) if colour else data
    im.pixels.foreach_set(rgba.ravel())
    im.pack()
    return im


def warp(style):
    """Space deformation that turns the shared body into the traffic silhouettes. Wheels only move, never stretch."""

    def longer(y, by):
        return y + by * (smooth((y + .80) / 1.6) - .5)

    def family(p):
        x, y, z = p.T
        up = smooth((z - .72) / .55)
        return np.stack([x * (1 + .05 * up), longer(y, .08) - .05 * smooth((-1.62 - y) / .3) - .12 * up * smooth((-.7 - y) / .8), z + .15 * up + .035 * smooth((z - 1.2) / .15) * smooth((-.5 - y) / 1.0)], 1)

    def van(p):
        x, y, z = p.T
        up, high = smooth((z - .90) / .45), smooth((z - 1.15) / .2)
        back = smooth((-.35 - y) / 1.0)
        wide = 1 + up * (.10 + .15 * smooth((.35 - y) / .7)) + .035 * smooth((z - .86) / .06) * smooth((-.1 - y) / .5) * smooth((y + 1.62) / .2) * (np.abs(x) < .81)
        upright = (.84 * np.clip(z - 1.0, 0, .40) + .05 * smooth((z - .97) / .05)) * back
        return np.stack([x * wide, longer(y, .10) - upright, z + .36 * up + .085 * high * back + .03 * high * smooth((y + .1) / .3)], 1)

    return {"compact": lambda p: p.copy(), "family": family, "van": van}[style]


def light_models(M):
    """Traffic and parked bodies: coarse meshes on the same surfaces, dressed with maps baked from the detailed cars."""
    colours = {}
    for name, m in M.items():
        b = m.node_tree.nodes["Principled BSDF"].inputs
        colours[name] = (np.array(b["Base Color"].default_value[:3]), b["Roughness"].default_value, b["Metallic"].default_value)
    W, H = ATLAS
    pad = 3
    report = []

    for style in ("compact", "family", "van"):
        car = Car(style, light=True)
        car.panels()
        car.front()
        car.back()
        car.sides()
        cabin = Mesh()
        for x in (-.37, .37):
            v, f = rounded_box((.46, .16, .62), .05, 2, Matrix.Translation((x, -.52, .78)))
            add_solid(cabin, v, f, "fabric", 40)
            v, f = rounded_box((.25, .09, .16), .03, 2, Matrix.Translation((x, -.66, 1.17)))
            add_solid(cabin, v, f, "fabric", 40)
        v, f = rounded_box((1.4, .5, .12), .05, 2, Matrix.Translation((0, .70, .91)))
        add_solid(cabin, v, f, "dash", 40)
        target = Target([car.body, car.glass, car.head, car.tail, car.brake, car.reverse, cabin])

        charts = {"lower": car.lower, "house": car.house, "hood": car.hood, "roof": car.roof}
        hood_end = car.hood.points([("top", .05, .80)])[0][0]
        size = {k: (hood_end if k == "hood" else p.S[-1], p.T[-1]) for k, p in charts.items()}
        rows = size["lower"][1] + size["house"][1] + max(size["hood"][1], size["roof"][1])
        scale = min((W - 2 * pad) / size["lower"][0], (H - 6 * pad) / rows)
        at, y = {}, pad
        for row in (("lower",), ("house",), ("hood", "roof")):
            x = pad
            for k in row:
                at[k] = (x, y)
                x += int(size[k][0] * scale) + 2 * pad
            y += int(max(size[k][1] for k in row) * scale) + 2 * pad
        maps = {"colour": np.zeros((H, W, 3)), "normal": np.tile([.5, .5, 1.0], (H, W, 1)), "orm": np.tile([0, .8, 0.0], (H, W, 1)), "lamps": np.zeros((H, W, 3))}

        for k, patch in charts.items():
            x0, y0 = at[k]
            w, h = int(size[k][0] * scale), int(size[k][1] * scale)
            px, py = np.meshgrid(np.arange(-pad, w + pad), np.arange(-pad, h + pad))
            # Staying 2 mm inside keeps rays off the seam between the two mirrored halves.
            st = np.stack([np.clip((px.ravel() + .5) / scale, .002, size[k][0] - .002), np.clip((py.ravel() + .5) / scale, .002, size[k][1] - .002)], 1)
            P, N = patch.at(st)
            N = unit(N)
            e = .004
            hi, lo = np.minimum(st[:, 0] + e, patch.S[-1]), np.maximum(st[:, 0] - e, 0)
            T = patch.at(np.stack([hi, st[:, 1]], 1))[0] - patch.at(np.stack([lo, st[:, 1]], 1))[0]
            hi, lo = np.minimum(st[:, 1] + e, patch.T[-1]), np.maximum(st[:, 1] - e, 0)
            up = patch.at(np.stack([st[:, 0], hi], 1))[0] - patch.at(np.stack([st[:, 0], lo], 1))[0]
            T = unit(T - N * (T * N).sum(1, keepdims=True))
            B = np.cross(N, T)
            B *= np.sign((B * up).sum(1, keepdims=True))
            # Two staggered samples per texel keep the shut lines from breaking up.
            slide = [(T * a + B * b) * .25 / scale for a, b in ((1, 1), (-1, -1))]
            (c, n, orm, lamps), second = (bake(target, P + d, N, T, B, -N, colours) for d in slide)
            c, orm, lamps = (c + second[0]) / 2, (orm + second[2]) / 2, (lamps + second[3]) / 2
            n = unit(n + second[1])
            if k == "house":
                # Wiper arms are thinner than a texel: colour without relief.
                n[:] = (0, 0, 1)
            coarse = np.arange(0, len(st), 1).reshape(px.shape)[::6, ::6]
            ao = occlusion(target, P[coarse.ravel()], N[coarse.ravel()]).reshape(coarse.shape)
            gx, gy = np.arange(px.shape[1]) / 6, np.arange(px.shape[0]) / 6
            ix, iy = np.minimum(gx.astype(int), ao.shape[1] - 1), np.minimum(gy.astype(int), ao.shape[0] - 1)
            jx, jy = np.minimum(ix + 1, ao.shape[1] - 1), np.minimum(iy + 1, ao.shape[0] - 1)
            fx, fy = (gx - ix)[None], (gy - iy)[:, None]
            ao = (ao[np.ix_(iy, ix)] * (1 - fx) + ao[np.ix_(iy, jx)] * fx) * (1 - fy) + (ao[np.ix_(jy, ix)] * (1 - fx) + ao[np.ix_(jy, jx)] * fx) * fy
            box = np.s_[y0 - pad : y0 + h + pad, x0 - pad : x0 + w + pad]
            shape = (*px.shape, 3)
            maps["colour"][box] = c.reshape(shape) * (.25 + .75 * np.clip(ao * 1.15, 0, 1))[..., None]
            maps["normal"][box] = n.reshape(shape) * .5 + .5
            maps["orm"][box], maps["lamps"][box] = orm.reshape(shape), lamps.reshape(shape)

        # Free corner of the atlas: plain swatches, then twelve number plates.
        sx = at["roof"][0] + int(size["roof"][0] * scale) + 3 * pad
        sy = at["roof"][1]
        swatch = {}
        for i, name in enumerate(("shell", "paint", "trim", "mirror", "lamp_amber")):
            box = np.s_[sy : sy + 24, sx + i * 28 : sx + i * 28 + 24]
            c, rough, metal = colours[name]
            maps["colour"][box] = 1 if name == "paint" else c
            maps["orm"][box] = (1, .17, 0) if name == "paint" else (float(max(c) < .05), rough, metal)
            maps["lamps"][box] = LAMP.get(name, (0, 0, 0))
            swatch[name] = ((sx + i * 28 + 12) / W, (sy + 12) / H)
        pw, ph = 256, 54
        plate_at = (sx, sy + 30)
        for i, number in enumerate(PLATES):
            v2, f = text_mesh(number, "DejaVuSansMono.woff2", .098, 3)
            v2 = v2 * (.9, 1)
            flat = BVHTree.FromPolygons([(*p, 0) for p in v2], f)
            cx, cy = plate_at[0] + (i % 2) * (pw + 4), plate_at[1] + (i // 2) * (ph + 4)
            for r in range(ph):
                for q in range(pw):
                    ink = sum(flat.ray_cast(((q + a) / pw * .52 - .26, (r + b) / ph * .112 - .056, 1), (0, 0, -1), 2)[0] is not None for a in (.25, .75) for b in (.25, .75)) / 4
                    edge = min(q, pw - 1 - q, r, ph - 1 - r) in (2, 3)
                    maps["colour"][cy + r, cx + q] = .62 * (1 - max(ink, edge * .9)) + .01
            maps["orm"][cy : cy + ph, cx : cx + pw] = (0, .4, 0)

        images = {k: image(f"{style}_{k}", v if k != "lamps" else v[::2, ::2], k == "colour") for k, v in maps.items()}
        M[f"{style}_body"] = flat_material(f"{style}_body", images)

        for far in (False, True):
            mesh, mirror, mirror_at = light_body(car, at, size, scale, swatch, plate_at, (pw, ph), far)
            bend = warp(style)
            for i, (v, n) in enumerate(zip(mesh.v, mesh.n)):
                moved = bend(v)
                j = np.stack([(bend(v + e) - moved) / 1e-4 for e in np.eye(3) * 1e-4], 2)
                mesh.n[i] = unit(np.einsum("nij,nj->ni", np.linalg.inv(j).transpose(0, 2, 1), n))
                mesh.v[i] = moved
            # Mirrors ride along without being stretched.
            fixed = Mesh()
            fixed.merge(mirror, Matrix.Translation((bend(mirror_at[None]) - mirror_at)[0]))
            mesh.merge_both(fixed)
            for i, m in enumerate(mesh.m):
                mesh.m[i] = f"{style}_body"
            ob = mesh.build(f"{style}_far" if far else style, M)
            ob["plate"] = [plate_at[0] / W, plate_at[1] / H, (pw + 4) / W, (ph + 4) / H]
            hub = bend(np.array([[0, AXLE, WHEEL_R], [0, -AXLE, WHEEL_R]]))
            ob["axles"] = [float(hub[0, 1]), float(hub[1, 1])]
            v = np.vstack(mesh.v)
            report.append((ob.name, mesh.triangles(), v.max(0) - v.min(0)))
    report.append(("wheel", light_wheel(M, colours), None))
    return report


def light_body(car, at, size, scale, swatch, plate_at, plate_size, far):
    """Returns the body, the right-hand door mirror and the mirror's centre."""
    W, H = ATLAS
    half, whole, mirror = Mesh(), Mesh(), Mesh()
    s = car.s

    def lay(k, patch, ins, outs, us, vs):
        st, tris = region(patch, ins, outs, us, vs)
        p, n = patch.at(st)
        a = p[tris]
        if (np.cross(a[:, 1] - a[:, 0], a[:, 2] - a[:, 0]) * n[tris[:, 0]]).sum() < 0:
            tris = tris[:, ::-1]
        n[np.abs(p[:, 0]) < 1e-5, 0] = 0
        x0, y0 = at[k]
        half.add(p, n, tris, "body", np.stack([(st[:, 0] * scale + x0) / W, (st[:, 1] * scale + y0) / H], 1))

    def plain(verts, faces, name, angle=50, mesh=half):
        verts = np.asarray(verts, float)
        add_solid(mesh, verts, faces, "body", angle, [[swatch[name]] * len(f) for f in faces])

    L, G, D, R = car.lower, car.house, car.hood, car.roof
    arch = [round_corners(s[k][:: 4 if far else 1], 0, .4 if far else .1) for k in ("arch_f", "arch_r")]
    if far:
        lay("lower", L, [], arch, np.array([0, 2, 3.5, 4.5, 6, 10, 16, 21, 22.5, 24, 26, 28.0]), np.array([0, 1, 4, 7, 9, 10.0]))
        lay("house", G, [], [], np.array([0, 2.5, 4, 5, 10, 14, 16, 18, 20.0]), np.array([0, 3, 6.0]))
    else:
        lay("lower", L, [], arch, ticks(L.nu, {-1: 1, 1: 2, 2: 3, 3: 4, 4: 3, 5: 2, 21: 3, 22: 4, 23: 3, 24: 2}), np.array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10]))
        lay("house", G, [], [], ticks(G.nu, {-1: 1, 2: 2, 3: 3, 4: 3, 14: 2, 15: 3, 16: 3}), np.array([0, 1, 2, 3, 4, 5, 6.0]))
    front = np.array([(-1, -1), (size["hood"][0], -1), (size["hood"][0], 3), (-1, 3)], float)
    lay("hood", D, [front], [], np.array([0, 1, 3, 6.0]) if far else np.array([0, .25, .5, 1, 2, 3, 4, 5, 6.0]), np.array([0, 2, 4.0]) if far else np.array([0, 1, 2, 3, 3.3, 3.6, 3.8, 4]))
    lay("roof", R, [], [], np.array([0, 2, 6, 10, 12.0]) if far else np.array([0, .25, .5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 11.5, 11.75, 12]), np.array([0, 2, 3.4, 4]) if far else np.array([0, 1, 2, 3, 3.3, 3.6, 3.8, 4]))

    # Waist seal, so no daylight shows between the two surfaces.
    rows = []
    for u in np.linspace(9.6, 28, 8 if far else 22):
        p, _ = L.sample(np.float64(u), np.float64(L.nv))
        gu = np.interp(-p[1], -G.P[:, 0, 1], G.gu) if u < 23 else 16.3 + (u - 23.2) * (3.7 / 4.8)
        col, _ = G.sample(np.full(40, np.clip(gu, 0, 20)), np.linspace(0, 2.4, 40))
        rows.append([p, col[int(np.argmin(np.abs(col[:, 2] - (p[2] + .012))))] * (.985, 1, 1)])
    v, f = loft(rows, closed=False)
    up = np.array(v)
    if np.cross(up[f[0][1]] - up[f[0][0]], up[f[0][2]] - up[f[0][0]])[2] < 0:
        f = [tuple(reversed(q)) for q in f]
    plain(v, f, "trim" if car.style == "compact" else "paint")

    # Dark arches and floor.
    for hub in (AXLE, -AXLE):
        rows = []
        for t in np.radians(np.linspace(-20, 200, 6 if far else 16)):
            y, z = hub + ARCH_R * 1.004 * math.cos(t), WHEEL_R + ARCH_R * 1.004 * math.sin(t)
            x = L.sample(*L.look("side", y, max(z, .20)))[0][0]
            rows.append([(x, y, z), (.50, y, z)])
        v, f = loft(rows, closed=False)
        v = np.array(v)
        f = [q if np.cross(v[q[1]] - v[q[0]], v[q[2]] - v[q[0]]) @ (v[q[0]] * (0, 1, 1) - (0, hub, WHEEL_R)) < 0 else tuple(reversed(q)) for q in f]
        plain(v, f, "shell")
        wall = [r[1] for r in rows]
        g = tuple(range(len(wall)))
        w = np.array(wall)
        plain(wall, [g if np.cross(w[1] - w[0], w[2] - w[0])[0] > 0 else g[::-1]], "shell")
    row = L.P[:, 0]
    order = np.argsort(row[:, 1])
    v = []
    for y in (-1.80, -AXLE - .385, -AXLE - .384, -AXLE + .384, -AXLE + .385, AXLE - .385, AXLE - .384, AXLE + .384, AXLE + .385, 1.90):
        x = np.interp(y, row[order, 1], row[order, 0])
        v.extend([(0, y, .20), (min(x, .5) if min(abs(y - AXLE), abs(y + AXLE)) < .3845 else x, y, .20)])
    plain(v, [(i, i + 2, i + 3, i + 1) for i in range(0, len(v) - 2, 2)], "shell")

    c = np.array([.925, .665, 1.035])
    if not far:
        rings = [superellipse(c + (-.012 * t, -.045 + .115 * t, -.006 * t), (1, 0, 0), (0, 0, 1), .094 * k, .066 * k, 2.8, 14) for t, k in ((0, 1), (.4, .95), (.7, .77), (.9, .47), (1, .15))]
        v, f = loft(rings)
        f = f if car.outward(v, f) else [tuple(reversed(q)) for q in f]
        back = [q for q in f if len(q) > 4 and all(i < 14 for i in q)]
        plain(v, [q for q in f if q not in back], "paint", 70, mirror)
        plain(v, back, "mirror", 50, mirror)
        v, f = tube([(.77, .640, .985), (.89, .665, 1.0)], [.035, .02], 5)
        plain(v, f, "trim", 50, mirror)
        v, f = rounded_box((.05, .01, .012), .002, 1, Matrix.Translation(c + (.045, .054, .012)) @ Matrix.Rotation(-.55, 4, "Z"))
        plain(v, f, "lamp_amber", 50, mirror)
    else:
        for y in (AXLE, -AXLE):
            ring = [(HUB_X + WHEEL_W / 2 - .008, y + WHEEL_R * math.cos(t), WHEEL_R + WHEEL_R * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 10, endpoint=False)]
            rim = [(HUB_X + WHEEL_W / 2 - .004, y + .2 * math.cos(t), WHEEL_R + .2 * math.sin(t)) for t in np.linspace(0, 2 * math.pi, 8, endpoint=False)]
            plain(ring, [tuple(range(10))], "shell")
            plain(rim, [tuple(range(8))], "mirror")
            v, f = loft([ring, [(a - .2, b, c) for a, b, c in ring]], caps=(False, False))
            plain(v, f if car.outward(v, f) else [tuple(reversed(q)) for q in f], "shell")
    whole.merge_both(half)

    # Plates keep their own unmirrored quads; the instance picks the number.
    (px, py), (pw, ph) = plate_at, plate_size
    for facing, z in ((1, .548), (-1, None)):
        if z is None:
            a, b = (L.sample(np.float64(27.99), np.float64(q))[0] for q in (5.2, 7.1))
            z, tilt = .5 * (a[2] + b[2]) - .012, math.atan2(b[1] - a[1], b[2] - a[2])
        else:
            tilt = 0.0
        p = L.sample(*L.look("front" if facing > 0 else "rear", .12, z))[0]
        n = np.array([0, facing * math.cos(tilt), math.sin(tilt)])
        ex = np.array([-facing, 0, 0.0])
        ez = np.cross(n, ex)
        c = np.array([0, p[1], z]) + n * .012
        quad = [c + ex * a * .26 + ez * b * .056 for a, b in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
        whole.add(quad, [n] * 4, [(0, 1, 2, 3)], "body", np.array([(px, py), (px + pw, py), (px + pw, py + ph), (px, py + ph)]) / (W, H))
    return whole, mirror, c


def light_wheel(M, colours):
    detailed = wheel()
    target = Target([detailed], half=False)
    n = WHEEL_MAP
    span = WHEEL_R * 1.02
    b, a = np.meshgrid((np.arange(n) + .5) / n * 2 - 1, (np.arange(n) + .5) / n * 2 - 1, indexing="ij")
    P = np.stack([np.full(n * n, .11), a.ravel() * span, b.ravel() * span], 1)
    ones = np.ones((n * n, 1))
    N, T, B = ones * (1, 0, 0), ones * (0, 1, 0), ones * (0, 0, 1.0)
    c, nm, orm, _ = bake(target, P, N, T, B, -N, colours, .03, .24)
    images = {"colour": image("wheel_colour", c.reshape(n, n, 3), True), "normal": image("wheel_normal", nm.reshape(n, n, 3) * .5 + .5), "orm": image("wheel_orm", orm.reshape(n, n, 3))}
    M["wheel_light"] = flat_material("wheel_light", images)
    prof = [(.061, 0), (.057, .045), (.050, .11), (.066, .19), (.090, .214), (.0955, .2235), (.1025, .256), (.0972, .291), (.085, .3065), (.06, .3140), (-.085, .3065), (-.100, .25)]
    seg = 22
    v, f = lathe(prof, seg)
    v = np.array(v)
    if not Car.outward(v, f):
        f = [tuple(reversed(q)) for q in f]

    def face_uv(p):
        r = math.hypot(p[1], p[2])
        k = min(1, .288 / r) if r > 1e-9 and (r > .3 or p[0] < 0) else 1
        return (p[1] * k / span + 1) / 2, (p[2] * k / span + 1) / 2

    mesh = Mesh()
    add_solid(mesh, v, f, "wheel_light", 60, [[face_uv(v[i]) for i in q] for q in f])
    mesh.build("wheel", M)
    return mesh.triangles()


def export(name, **options):
    """`name` is relative to public/models; an absolute path goes where it says."""
    bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, name), export_format="GLB", export_apply=True, export_yup=True, **options)


def shadow_caster(car, windows):
    """Coarse shell just under the skin with open windows and plain wheels: all the car draws into the shadow maps."""
    half, whole = Mesh(), Mesh()
    L, G, D, R = car.lower, car.house, car.hood, car.roof
    arches = [round_corners(car.s[k][::4], 0, .4) for k in ("arch_f", "arch_r")]
    for patch, holes, steps in ((L, arches, (1, 2)), (D, [], (2, 2)), (G, [car.s[k] for k in windows], (1, 2)), (R, [], (2, 2))):
        us, vs = np.arange(0, patch.nu + .1, steps[0]), np.arange(0, patch.nv + .1, steps[1])
        skin(half, patch, region(patch, [], holes, us, vs), "shell", offset=-.012, flange=False)
    row = L.P[:, 0]
    order = np.argsort(row[:, 1])
    v = []
    for y in (row[:, 1].min() + .1, -AXLE - .385, -AXLE - .384, -AXLE + .384, -AXLE + .385, AXLE - .385, AXLE - .384, AXLE + .384, AXLE + .385, row[:, 1].max() - .1):
        x = np.interp(y, row[order, 1], row[order, 0])
        v.extend([(0, y, .20), (min(x, .5) if min(abs(y - AXLE), abs(y + AXLE)) < .3845 else x, y, .20)])
    add_solid(half, v, [(i, i + 2, i + 3, i + 1) for i in range(0, len(v) - 2, 2)], "shell")
    for y in (AXLE, -AXLE):
        v, f = lathe([(-WHEEL_W / 2, 0), (-WHEEL_W / 2, WHEEL_R - .01), (WHEEL_W / 2 - .01, WHEEL_R - .01), (WHEEL_W / 2 - .01, 0)], 16)
        add_solid(half, np.array(v) + (HUB_X, y, WHEEL_R), f, "shell")
    whole.merge_both(half)
    return whole


def sky(part, target, matrix=None):
    """Share of the sky at each vertex of a part, posed by matrix, past the target."""
    v, n = np.vstack(part.v), np.vstack(part.n)
    if matrix is not None:
        a = np.array(matrix)
        v, n = v @ a[:3, :3].T + a[:3, 3], n @ a[:3, :3].T
    return occlusion(target, v, n, 32, 2.5, .003)


def mark(points):
    """Leaves an empty with each name at its pose."""
    for name, matrix in points.items():
        ob = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(ob)
        ob.matrix_world = matrix


def assemble(car, M, right_wheel, right_caliper, windows, filename):
    """Models the car, works out its ambient shade and exports it."""
    for step in (car.panels, car.front, car.back, car.sides, car.underside, car.inside):
        b, c = car.body.triangles(), car.glass.triangles()
        step()
        print(f"  {step.__name__:12s} body +{car.body.triangles() - b} glass +{car.glass.triangles() - c}")
    objects = []

    # What each vertex sees of the sky: past the whole car for fixed parts, past the wheel alone for wheels.
    fixed = [car.body, car.cabin, car.head, car.tail, car.brake, car.reverse]
    around = Target(fixed, half=False, skip=SEE_THROUGH)

    def put(part, name, matrix=None, target=None, at=None):
        ob = part.build(name, M, sky(part, target or around, at or matrix))
        if matrix is not None:
            ob.matrix_world = matrix
        objects.append((name, part.triangles()))
        return ob

    put(car.body, "body")
    put(car.glass, "glass")
    put(car.cabin, "interior")
    put(car.head, "light_head")
    put(car.tail, "light_tail")
    put(car.brake, "light_brake")
    put(car.reverse, "light_reverse")
    put(car.steering, "steering_wheel", Matrix.Translation(WHEEL_HUB) @ Matrix.Rotation(-STEER_TILT, 4, "X"))
    for key, (mesh, matrix) in car.needles.items():
        put(mesh, f"needle_{key}", matrix)
    for name, (mesh, matrix) in car.moving.items():
        put(mesh, name, matrix)
    mark(car.points)
    turn = Matrix.Rotation(math.pi, 4, "Z")
    hub = Matrix.Translation((0, 0, WHEEL_R))
    for part, name in ((right_wheel, "wheel"), (right_caliper, "caliper")):
        # The left wheel is the right one turned about the vertical; the caliper is mirrored to stay behind the axle.
        left = Mesh()
        left.merge(part, turn if name == "wheel" else Matrix.Scale(-1, 4, (1, 0, 0)))
        data = {}
        for corner, x, y in (("FL", -1, 1), ("FR", 1, 1), ("RL", -1, -1), ("RR", 1, -1)):
            at = Matrix.Translation((x * HUB_X, y * AXLE, WHEEL_R))
            if x in data:
                ob = bpy.data.objects.new(f"{name}_{corner}", data[x])
                bpy.context.scene.collection.objects.link(ob)
                ob.matrix_world = at
                objects.append((ob.name, part.triangles()))
            else:
                side = Mesh()
                side.merge(left if x < 0 else part, hub)
                data[x] = put(left if x < 0 else part, f"{name}_{corner}", at, Target([side], half=False), hub).data
    caster = shadow_caster(car, windows)
    caster.build("shadow", M)
    objects.append(("shadow", caster.triangles()))
    for name, tris in objects:
        print(f"{name:16s} {tris}")
    print("total", sum(t for _, t in objects))
    export(filename, export_vertex_color="ACTIVE")


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    assemble(Car(), make_materials(), wheel(), caliper(), ("screen_in", "rear_in", "pane_f", "pane_r", "pane_q"), "car.glb")
    if "--detailed-only" in sys.argv:
        return

    bpy.ops.wm.read_factory_settings(use_empty=True)
    _fonts.clear()
    for name, tris, size in light_models(make_materials()):
        print(f"{name:16s} {tris}", "" if size is None else "x".join(f"{k:.2f}" for k in size))
    export("car-parked.glb", export_image_format="WEBP", export_image_quality=88, export_extras=True)


if __name__ == "__main__":
    main()
