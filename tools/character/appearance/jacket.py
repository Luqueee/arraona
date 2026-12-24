"""Nuria's mustard jacket, cut from MakeHuman's body-suit helper and draped with a cloth simulation."""
import heapq

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

from appearance import meshes as M

HEM = 0.868
COLLAR = 0.038
FRONT, BACK, SLEEVE_L, SLEEVE_R, NECK = range(5)


def _cut(bm, point, normal):
    """Remove everything on the positive side of a plane."""
    bmesh.ops.bisect_plane(
        bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=point, plane_no=normal, clear_outer=True, dist=1e-4
    )


def push_out(verts, tree, gap):
    """Keep every vertex at least `gap` outside a closed surface."""
    out = verts.copy()
    for i, v in enumerate(verts):
        hit, n, _, dist = tree.find_nearest(Vector(v))
        # Open surfaces (the waistband) have no meaningful inside further away.
        if dist < 0.04 and (Vector(v) - hit).dot(n) < gap[i]:
            out[i] = np.array(hit + n * gap[i])
    return out


def build(human, bones, under):
    """`under` is a list of objects the cloth must stay outside of. Returns (low, high)."""
    part = human.group("helper-tights")
    part = part.keep_faces(part.centres()[:, 2] > HEM - 0.04)
    ob = M.to_object("jacket", part, bones)
    wrist = {s: human.joint(f"joint-{s}-hand") for s in "lr"}
    elbow = {s: human.joint(f"joint-{s}-elbow") for s in "lr"}
    shoulder = {s: human.joint(f"joint-{s}-shoulder") for s in "lr"}
    neck, head = human.joint("joint-neck"), human.joint("joint-head")

    bm = M.edit(ob)
    _cut(bm, (0, 0, HEM), (0, 0, -1))
    for s in "lr":
        axis = wrist[s] - elbow[s]
        axis /= np.linalg.norm(axis)
        _cut_sleeve(bm, wrist[s] + axis * 0.004, axis)
    # Neckline, lower at the front.
    up = np.array([0, 0.34, 1.0])
    up /= np.linalg.norm(up)
    base = np.array([0, neck[1] + 0.035, neck[2] - 0.006])
    _cut(bm, base, up)
    M.commit(bm, ob)

    # Fabric bridges hollows of the body: smooth, then offset outside the original surface.
    v, e = M.coords(ob), M.edges(ob)
    loops = boundary_loops(ob)
    lock = np.unique(np.concatenate(loops))
    sleeve = sleeve_mask(v, shoulder, elbow)
    n = M.normals(ob)
    smooth = M.smooth_field(v, e, 14, 0.5, lock)
    out = np.einsum("ij,ij->i", smooth - v, n)
    v = v + n * np.maximum(out, 0)[:, None]
    ease = np.where(sleeve, 0.012, 0.017)
    ease = M.smooth_field(ease, e, 6)
    v = v + n * ease[:, None]
    M.set_coords(ob, v)

    sub = ob.modifiers.new("s", "SUBSURF")
    sub.levels = 1
    M.apply_modifiers(ob)
    _collar(ob, head - neck, neck)
    _regions(ob, shoulder, elbow, wrist, neck)
    _unwrap(ob)

    trees = [_tree(o) for o in under]
    high = _drape(ob, under, trees, wrist)
    return ob, high


def _tree(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    return BVHTree.FromObject(ob, dg)


def _cut_sleeve(bm, point, axis):
    side = np.sign(point[0])
    geom = [v for v in bm.verts if v.co.x * side > 0.2]
    keep = set(geom)
    geom += [e for e in bm.edges if all(v in keep for v in e.verts)]
    geom += [f for f in bm.faces if all(v in keep for v in f.verts)]
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=point, plane_no=axis, clear_outer=True, dist=1e-4)


def boundary_loops(ob):
    bm = M.edit(ob)
    edges = {e for e in bm.edges if e.is_boundary}
    loops = []
    while edges:
        e = edges.pop()
        loop, v = [e.verts[0].index], e.verts[1]
        while v.index != loop[0]:
            loop.append(v.index)
            nxt = next(x for x in v.link_edges if x in edges)
            edges.remove(nxt)
            v = nxt.other_vert(v)
        loops.append(np.array(loop))
    bm.free()
    return loops


def sleeve_mask(v, shoulder, elbow):
    mask = np.zeros(len(v), bool)
    for s in "lr":
        mask |= on_arm(v, shoulder[s], elbow[s])
    return mask


def on_arm(v, shoulder, elbow):
    o, n = armhole(shoulder, elbow)
    axis = (elbow - shoulder) / np.linalg.norm(elbow - shoulder)
    rel = v - shoulder
    radius = np.linalg.norm(rel - np.outer(rel @ axis, axis), axis=1)
    return ((v - o) @ n > 0) & ((radius < 0.1) | (np.abs(v[:, 0]) > 0.29)) & (rel @ axis > -0.03)


def armhole(shoulder, elbow):
    """Plane of the armhole seam."""
    arm = elbow - shoulder
    n = arm / np.linalg.norm(arm) * 0.45 + np.array([np.sign(shoulder[0]), 0, 0]) * 0.55
    n /= np.linalg.norm(n)
    return shoulder + n * 0.004, n


def _collar(ob, axis, neck):
    """Stand collar: outer wall, rolled edge and a lining that drops back inside."""
    axis = axis / np.linalg.norm(axis)
    v = M.coords(ob)
    loop = max(boundary_loops(ob), key=lambda l: v[l][:, 2].mean())
    bm = M.edit(ob)
    ring = [bm.verts[i] for i in loop]
    centre = np.mean([tuple(x.co) for x in ring], 0)
    deform = bm.verts.layers.deform.verify()
    lean = axis * 0.8 + np.array([0, 0, 0.2])
    # (height along the neck, radial change)
    profile = [(0.010, -0.004), (0.024, -0.007), (0.032, -0.007), (COLLAR, -0.006), (COLLAR + 0.0022, -0.0085),
               (COLLAR - 0.001, -0.0105), (0.026, -0.0115), (0.012, -0.010)]
    for h, dr in profile:
        new = []
        for i, idx in enumerate(loop):
            p = v[idx]
            radial = p - centre
            radial -= axis * (radial @ axis)
            radial /= np.linalg.norm(radial)
            # The collar tapers from the wide neckline towards the neck.
            taper = 0.012 * min(h, COLLAR) / COLLAR
            nv = bm.verts.new(p + lean * h + radial * (dr - taper))
            for g, w in ring[i][deform].items():
                nv[deform][g] = w
            new.append(nv)
        for i in range(len(loop)):
            j = (i + 1) % len(loop)
            bm.faces.new((ring[i], ring[j], new[j], new[i])).smooth = True
        ring = new
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    M.commit(bm, ob)


def _regions(ob, shoulder, elbow, wrist, neck):
    v = M.coords(ob)
    c = np.array([v[list(p.vertices)].mean(0) for p in ob.data.polygons])
    region = np.where(c[:, 1] > side_line(c[:, 2]), FRONT, BACK)
    for s, r in (("l", SLEEVE_L), ("r", SLEEVE_R)):
        region[on_arm(c, shoulder[s], elbow[s])] = r
    ob.data.attributes.new("region", "INT", "FACE").data.foreach_set("value", region.astype(np.int32))

def side_line(z):
    """y of the side seam at each height."""
    return np.interp(z, [0.85, 0.95, 1.08, 1.25, 1.33, 1.42, 1.47], [0.012, 0.018, 0.03, 0.03, 0.022, 0.01, 0.012])


def _unwrap(ob):
    me = ob.data
    region = np.empty(len(me.polygons), np.int32)
    me.attributes["region"].data.foreach_get("value", region)
    v = M.coords(ob)
    centre = np.array([v[list(p.vertices)].mean(0) for p in me.polygons])
    collar = np.arange(len(region)) >= len(region) - _collar_faces(ob)
    region[collar] = NECK
    me.attributes["region"].data.foreach_set("value", region)
    bm = M.edit(ob)
    for e in bm.edges:
        f = e.link_faces
        if len(f) != 2:
            continue
        a, b = f[0].index, f[1].index
        cut = region[a] != region[b]
        if not cut and region[a] == NECK:
            cut = centre[a][0] * centre[b][0] < 0 and centre[a][1] < 0.01 and abs(centre[a][0] - centre[b][0]) > 1e-4
        e.seam = bool(cut)
    for r in (SLEEVE_L, SLEEVE_R):
        for e in _underarm(bm, region, r):
            e.seam = True
    M.commit(bm, ob)
    M.activate(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.unwrap(method="ANGLE_BASED", margin=0.01)
    bpy.ops.object.mode_set(mode="OBJECT")
    upright_islands(ob, region)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.average_islands_scale()
    bpy.ops.uv.pack_islands(rotate=False, margin=0.006)
    bpy.ops.object.mode_set(mode="OBJECT")


def _underarm(bm, region, r):
    """Edges of the sleeve seam: the cheapest path from armpit to cuff that prefers the underside."""
    faces = [f for f in bm.faces if region[f.index] == r]
    edges = {e for f in faces for e in f.edges}
    armhole_v = {v for e in edges if e.seam for v in e.verts}
    cuff_v = {v for e in edges if e.is_boundary for v in e.verts}
    start, goal = (min(vs, key=lambda v: v.co.z) for vs in (armhole_v, cuff_v))
    cost, back, heap = {start: 0.0}, {}, [(0.0, start.index, start)]
    # Any armhole vertex may start the seam; the lowest one is the cheapest.
    for v in armhole_v:
        cost[v] = 4 * (v.co.z - start.co.z)
        heapq.heappush(heap, (cost[v], v.index, v))
    while heap:
        d, _, v = heapq.heappop(heap)
        if v is goal:
            break
        if d > cost[v]:
            continue
        for e in v.link_edges:
            w = e.other_vert(v)
            if e not in edges or (w in cuff_v and w is not goal):
                continue
            step = d + e.calc_length() * (1.3 + 0.5 * (e.verts[0].normal.z + e.verts[1].normal.z))
            if step < cost.get(w, 1e9):
                cost[w], back[w] = step, (e, v)
                heapq.heappush(heap, (step, w.index, w))
    path, v = [], goal
    while v in back:
        e, v = back[v]
        path.append(e)
    return path


def _collar_faces(ob):
    # Eight profile rings around the neckline; the rolled inner edge is the only remaining loop up there.
    v = M.coords(ob)
    loop = max(boundary_loops(ob), key=lambda l: v[l][:, 2].mean())
    return 8 * len(loop)


def upright_islands(ob, region):
    """Rotate every island so that +v follows +z on the garment."""
    me = ob.data
    uv = np.empty(len(me.loops) * 2, np.float32)
    layer = me.uv_layers.active
    layer.data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2)
    li = np.empty(len(me.loops), np.int32)
    me.loops.foreach_get("vertex_index", li)
    z = M.coords(ob)[li, 2]
    owner = np.concatenate([np.full(len(p.vertices), region[p.index]) for p in me.polygons])
    for r in np.unique(owner):
        m = owner == r
        p = uv[m] - uv[m].mean(0)
        g = np.linalg.lstsq(p, z[m] - z[m].mean(), rcond=None)[0]
        a = np.arctan2(g[0], g[1])
        rot = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
        uv[m] = p @ rot.T
    layer.data.foreach_set("uv", uv.ravel())


def _drape(low, under, trees, wrist):
    """Wrinkles: a denser copy with slightly oversized fabric settles over the body."""
    low.data.attributes.new("rest", "FLOAT_VECTOR", "POINT").data.foreach_set("vector", M.coords(low).astype(np.float32).ravel())
    high = M.copy(low, "jacket_high")
    n = len(low.data.vertices)
    sub = high.modifiers.new("s", "SUBSURF")
    sub.levels = 1
    M.apply_modifiers(high)
    v = M.coords(high)
    region = np.empty(len(high.data.polygons), np.int32)
    high.data.attributes["region"].data.foreach_get("value", region)
    pin = np.zeros(len(v))
    for p, r in zip(high.data.polygons, region):
        if r == NECK:
            pin[list(p.vertices)] = 1
    pin[v[:, 2] < HEM + 0.018] = 1
    for s in "lr":
        near = np.linalg.norm(v - wrist[s], axis=1) < 0.05
        axis = np.sign(wrist[s][0])
        along = (wrist[s][0] - v[:, 0]) * axis
        pin[near | ((along < 0.03) & (np.sign(v[:, 0]) == axis) & (np.abs(v[:, 0]) > 0.3))] = 1
    edge = M.edges(high)
    pin = np.clip(M.smooth_field(pin, edge, 3) * 1.0, 0, 1)
    g = high.vertex_groups.new(name="pin")
    for i in np.nonzero(pin > 0.01)[0]:
        g.add([int(i)], float(pin[i]), "REPLACE")
    rng = np.random.default_rng(29)
    noise = M.smooth_field(rng.normal(size=len(v)), edge, 10)
    noise = noise / np.abs(noise).max()
    M.set_coords(high, v + M.normals(high) * (noise * 0.0025 * (1 - pin))[:, None])

    colliders = []
    for o in under:
        c = M.copy(o, o.name + "_collide")
        c.modifiers.new("c", "COLLISION")
        c.collision.thickness_outer = 0.004
        c.collision.cloth_friction = 12
        colliders.append(c)
    cloth = high.modifiers.new("cloth", "CLOTH")
    s = cloth.settings
    s.quality = 5
    s.mass = 0.18
    s.tension_stiffness = s.compression_stiffness = 22
    s.shear_stiffness = 9
    s.bending_stiffness = 0.35
    s.air_damping = 2.5
    s.vertex_group_mass = "pin"
    s.pin_stiffness = 1.0
    s.shrink_min = -0.04
    cloth.collision_settings.use_collision = True
    cloth.collision_settings.distance_min = 0.003
    cloth.collision_settings.use_self_collision = False
    scene = bpy.context.scene
    scene.frame_start, scene.frame_end = 1, 50
    cloth.point_cache.frame_start, cloth.point_cache.frame_end = 1, 50
    for f in range(1, 51):
        scene.frame_set(f)
        if f % 10 == 0:
            print("drape", f, flush=True)
    M.apply_modifiers(high)
    scene.frame_set(1)
    for c in colliders:
        bpy.data.objects.remove(c)
    v = M.coords(high)
    v = M.smooth_field(v, M.edges(high), 1, 0.35)
    gap = np.full(len(v), 0.0045)
    for t in trees:
        v = push_out(v, t, gap)
    M.set_coords(high, v)
    # Subdivision keeps the original vertices first.
    M.set_coords(low, v[:n])
    return high


def slim_sleeves(objects, human):
    """Narrows the sleeves to what an arm needs, keeping their folds: the cloth settles on a relaxed arm and stays wide."""
    skin = human.group("body").verts
    for s in "lr":
        shoulder, elbow, wrist = (human.joint(f"joint-{s}-{j}") for j in ("shoulder", "elbow", "hand"))
        side = np.sign(shoulder[0])
        upper, lower = np.linalg.norm(elbow - shoulder), np.linalg.norm(wrist - elbow)

        def along(v):
            """Position down the arm (1 at the elbow, 2 at the wrist), foot on its axis and distance to it."""
            best, place, foot = np.full(len(v), 9.0), np.zeros(len(v)), np.zeros_like(v)
            for start, end, length, base in ((shoulder, elbow, upper, 0), (elbow, wrist, lower, 1)):
                d = (end - start) / length
                t = (v - start) @ d / length
                t = np.clip(t, 0 if base else -0.2, 1.3 if base else 1)
                p = start + np.outer(t * length, d)
                r = np.linalg.norm(v - p, axis=1)
                mine = r < best
                best, place = np.where(mine, r, best), np.where(mine, base + t, place)
                foot[mine] = p[mine]
            return place, foot, best

        steps = np.arange(0.4, 2.31, 0.1)

        def profile(v):
            place, _, r = along(v)
            ok = (np.sign(v[:, 0]) == side) & (np.abs(v[:, 0]) > 0.2) & (r < 0.11)
            return np.array([np.median(r[ok & (np.abs(place - k) < 0.07)]) if (ok & (np.abs(place - k) < 0.07)).sum() > 5 else np.nan for k in steps])

        arm = profile(skin)
        arm = np.interp(steps, steps[~np.isnan(arm)], arm[~np.isnan(arm)])
        # Beyond the wrist the hand widens again; the cuff does not.
        arm[steps > 2.0] = arm[np.argmin(np.abs(steps - 2.0))]
        ease = np.interp(steps, [0.4, 1.0, 1.5, 1.9, 2.1], [0.014, 0.012, 0.0095, 0.0075, 0.0068])
        for ob in objects:
            v = M.coords(ob)
            place, foot, r = along(v)
            cloth = profile(v)
            cloth = np.interp(steps, steps[~np.isnan(cloth)], cloth[~np.isnan(cloth)])
            factor = np.minimum((arm + ease) / cloth, 1)
            k = np.interp(place, steps, factor)
            # Nothing changes at the armhole.
            blend = np.clip((place - 0.45) / 0.4, 0, 1)
            k = 1 + (k - 1) * blend * blend * (3 - 2 * blend)
            ok = (np.sign(v[:, 0]) == side) & (np.abs(v[:, 0]) > 0.2) & (r < 0.13) & (place > 0.45)
            v[ok] = (foot + (v - foot) * k[:, None])[ok]
            M.set_coords(ob, v)
        print(f"  sleeve {s}: factor {factor.min():.2f} to {factor.max():.2f}, cuff radius {(arm + ease)[-3] * 1000:.0f} mm", flush=True)
