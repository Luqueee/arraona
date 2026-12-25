"""Turns a car model from the player's own mods folder into a GLB that CarVisual.tsx can drive.

Run: Blender --background --factory-startup --disable-autoexec SOURCE.blend --python tools/blender/mod-car.py -- mods/CAR/convert.json

Always with --disable-autoexec: the source file comes from a stranger. Everything about one car is in its convert.json,
whose points are in the converted frame: metres, X right, Y forward, Z up, origin on the ground midway between the axles.

  output       GLB to write, beside convert.json.
  scale        Metres per unit of the source.
  forward      Where the nose points in the source: "+Y", "-Y", "+X" or "-X".
  wheels       The four wheel objects; brakes, the four brake objects. Corners are told by position.
  caliper      Source material of the brake objects that does not turn with the wheel.
  mirrored     Objects flipped left to right, for a car with the wheel on the other side.
  plates       Objects replaced by a number plate of ours, with `number` on it.
  parts        Source material to one of ours (see make_materials in car.py).
  exceptions   [{material, object?, box: [[x, y, z], [x, y, z]], as, faces?}]: loose pieces whose centre lies in the box,
               taken with |x|, get another material. With faces, each face is judged on its own.
  materials    Changes to our materials: {name: {color, rough, metal}}.
  steering     A point inside the steering wheel, which is a loose piece of its own.
               It gives way to a wheel of ours in the same place.
  gauges       [x, z] on the dashboard, seen from the driver, for three dials of ours. The rest of the cabin's
               furniture is placed likewise and may be left out: radio, controls and vents (a list) at [x, z]; glovebox
               between two corners; footwell, for a cabin whose firewall leaves no room for the feet: the corners
               [y, z] of a box round the lower `edge` of that board, where it moves `to`, the `floor` height and `half`
               the width; pedals, the middle of the brake pedal's face, [x, y, z]; trim_lines through lists of points; console, [y of the gear lever, y of its back
               end]; doors, [y of the front end, y of the back end, z of the window sill].
  The mouths of the pieces that become "exhaust" are found and marked for the flames.
  eye, hip, bonnet, lamp   Optional; the driver sits by the steering wheel unless told otherwise.
  mod          The entry for mods/catalog.json, without its size, which is measured here. `mass` goes in here too. Values
               already in catalog.json stay; delete one there to take it from here again. Keep engine.json beside the model.
"""
import json
import math
import os
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import car as base
from car import Mesh, Target, add_solid, rounded_box, sky, smooth, unit

# From the steering wheel's centre to the hips, and from there to the eyes: the posture of the seated character.
HIPS = np.array([0, -.415, -.385])
EYES = np.array([0, -.02, .67])
TURN = {"+Y": 0, "-Y": math.pi, "+X": math.pi / 2, "-X": -math.pi / 2}


class Soup:
    """Triangles of one source object: corner positions, normals and source vertices, with a material name each."""

    def __init__(self, name, p, n, ids, mats):
        self.name, self.p, self.n, self.ids, self.mats = name, p, n, ids, mats

    def __len__(self):
        return len(self.p)

    def pick(self, keep):
        return Soup(self.name, self.p[keep], self.n[keep], self.ids[keep], self.mats[keep])

    def flipped(self):
        p, n = self.p[:, ::-1] * (-1, 1, 1), self.n[:, ::-1] * (-1, 1, 1)
        return Soup(self.name, p, n, self.ids[:, ::-1], self.mats)

    def reversed(self, offset=0.0):
        n = -self.n[:, ::-1]
        return Soup(self.name, self.p[:, ::-1] + n * offset, n, self.ids[:, ::-1], self.mats)

    def pieces(self):
        """Index of the loose piece each triangle belongs to; materials part them too."""
        parent = {}

        def find(a):
            parent.setdefault(a, a)
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        keys = [[(m, int(i)) for i in tri] for tri, m in zip(self.ids, self.mats)]
        for a, b, c in keys:
            parent[find(b)] = find(a)
            parent[find(c)] = find(a)
        roots = {}
        return np.array([roots.setdefault(find(k[0]), len(roots)) for k in keys])


def read(turn, scale):
    """Every mesh of the open file with its modifiers applied."""
    graph = bpy.context.evaluated_depsgraph_get()
    out = {}
    for ob in bpy.data.objects:
        if ob.type != "MESH":
            continue
        ev = ob.evaluated_get(graph)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        count = len(me.loop_triangles)
        loops, verts, slots = np.empty(count * 3, int), np.empty(count * 3, int), np.empty(count, int)
        me.loop_triangles.foreach_get("loops", loops)
        me.loop_triangles.foreach_get("vertices", verts)
        me.loop_triangles.foreach_get("material_index", slots)
        co, no = np.empty(len(me.vertices) * 3), np.empty(len(me.loops) * 3)
        me.vertices.foreach_get("co", co)
        me.corner_normals.foreach_get("vector", no)
        a = np.array(Matrix.Rotation(turn, 4, "Z") @ Matrix.Scale(scale, 4) @ ob.matrix_world)
        p = (co.reshape(-1, 3)[verts] @ a[:3, :3].T + a[:3, 3]).reshape(-1, 3, 3)
        n = unit(no.reshape(-1, 3)[loops] @ np.linalg.inv(a[:3, :3])).reshape(-1, 3, 3)
        ids = verts.reshape(-1, 3)
        if np.linalg.det(a[:3, :3]) < 0:
            p, n, ids = p[:, ::-1], n[:, ::-1], ids[:, ::-1]
        names = np.array([m.name if m else "" for m in me.materials] or [""], dtype=object)
        keep = np.linalg.norm(np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0]), axis=1) > 1e-10
        out[ob.name] = Soup(ob.name, p, n, ids, names[slots]).pick(keep)
        ev.to_mesh_clear()
    return out


def bare_backs(soups, eye):
    """Marks the triangles whose back shows, from outside or to the driver: the game draws front sides only."""
    p = np.vstack([s.p for s in soups])
    tree = BVHTree.FromPolygons(p.reshape(-1, 3).tolist(), np.arange(len(p) * 3).reshape(-1, 3).tolist())
    front = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
    front /= np.maximum(np.linalg.norm(front, axis=1, keepdims=True), 1e-12)
    centre = p.mean(1)
    k = np.arange(48) + .5
    z, turn = 1 - 2 * k / 48, k * math.pi * (3 - math.sqrt(5))
    around = np.stack([np.cos(turn) * np.sqrt(1 - z * z), np.sin(turn) * np.sqrt(1 - z * z), z], 1)
    around = around[around[:, 2] > -.1]
    shows = np.zeros(len(p), bool)
    for i, (c, n) in enumerate(zip(centre, front)):
        ways = [(d, 100) for d in around[around @ n < -.15]]
        if eye is not None:
            to_eye = np.array(eye) - c
            far = np.linalg.norm(to_eye)
            if to_eye @ n < -.05 * far:
                ways.insert(0, (to_eye / far, far))
        shows[i] = any(tree.ray_cast((c + d * .001).tolist(), d.tolist(), far)[0] is None for d, far in ways)
    return np.split(shows, np.cumsum([len(s) for s in soups])[:-1])


def box_uv(soup):
    """Metres across the plane each face lies closest to; the paint's flakes run along them."""
    facing = np.cross(soup.p[:, 1] - soup.p[:, 0], soup.p[:, 2] - soup.p[:, 0])
    axis = np.abs(facing).argmax(1)
    return np.stack([soup.p[np.arange(len(soup))[:, None], np.arange(3), np.array(k)[axis][:, None]] for k in ((1, 0, 0), (2, 2, 1))], -1)


def tread_uv(soup, radius, width):
    """Wraps the tread map round a tyre about the origin; its walls take one flat texel."""
    r = np.hypot(soup.p[..., 1], soup.p[..., 2])
    tread = (r.min(1) > .93 * radius) & (np.abs(soup.p[..., 0]).max(1) < .46 * width)
    angle = np.arctan2(soup.p[..., 2], soup.p[..., 1]) / (2 * math.pi)
    angle += (angle[:, :1] - angle > .5).astype(float) - (angle - angle[:, :1] > .5)
    uv = np.stack([angle * base.TREAD_REPEAT, soup.p[..., 0] / .06], -1)
    uv[~tread] = 0, .25
    return uv


def pour(mesh, soup, uv=None):
    """Adds a soup to a mesh, sharing the corners that agree."""
    if not len(soup):
        return
    uv = box_uv(soup) if uv is None else uv
    p, n, t = soup.p.reshape(-1, 3), soup.n.reshape(-1, 3), uv.reshape(-1, 2)
    _, first, back = np.unique(np.c_[np.round(p, 5), np.round(n, 3), np.round(t, 4)], axis=0, return_index=True, return_inverse=True)
    faces = back.reshape(-1, 3)
    for mat in sorted(set(soup.mats)):
        f = faces[soup.mats == mat]
        used, local = np.unique(f, return_inverse=True)
        at = first[used]
        mesh.add(p[at], n[at], local.reshape(-1, 3).tolist(), mat, t[at])


def steering_frame(soup):
    """Hub of a steering wheel, posed as car.py does: X right, -Y at the driver."""
    p = soup.p.reshape(-1, 3)
    _, _, axes = np.linalg.svd(p - p.mean(0), full_matrices=False)
    axis = axes[2] * (1 if axes[2][1] < 0 else -1)
    tilt = math.atan2(axis[2], -axis[1])
    turn = np.array(Matrix.Rotation(-tilt, 3, "X"))
    local = p @ turn
    hub = turn @ ((local.min(0) + local.max(0)) / 2)
    return Matrix.Translation(hub) @ Matrix.Rotation(-tilt, 4, "X")


class Dashboard:
    """The cabin as the driver sees it, to hang instruments on."""

    def __init__(self, soup, eye):
        self.tree = BVHTree.FromPolygons(soup.p.reshape(-1, 3).tolist(), np.arange(len(soup) * 3).reshape(-1, 3).tolist())
        self.eye = eye

    def at(self, x, z, off):
        """Frame lying on the dashboard at that point, `off` metres clear of it."""
        points = []
        for dx, dz in ((0, 0), (.03, 0), (0, .02)):
            hit = self.tree.ray_cast(Vector((x + dx, self.eye[1] + .1, z + dz)), Vector((0, 1, 0)))[0]
            if hit is None:
                raise SystemExit(f"no dashboard at x {x}, z {z}")
            points.append(np.array(hit))
        c, right, up = points[0], unit(points[1] - points[0]), points[2] - points[0]
        out = unit(np.cross(right, up))
        out *= -np.sign(out[1])
        # car.py draws its instruments in the xz plane facing -y.
        up = np.cross(-out, right)
        m = np.eye(4)
        m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = right, -out, up if up[2] > 0 else -up, c + out * off
        return Matrix(m.tolist())

    def hit(self, origin, direction):
        at = self.tree.ray_cast(Vector(origin), Vector(direction))[0]
        return None if at is None else np.array(at)

    def seam(self, mesh, path, mat="shell", r=.0016):
        """Line drawn on the dashboard through the given (x, z), as the driver sees them."""
        pts = []
        for (x0, z0), (x1, z1) in zip(path, path[1:]):
            for t in np.linspace(0, 1, 9)[pts != []:]:
                at = self.hit((x0 + (x1 - x0) * t, self.eye[1] + .1, z0 + (z1 - z0) * t), (0, 1, 0))
                pts.append(at - (0, .001, 0))
        v, f = base.tube(pts, r, 4)
        add_solid(mesh, v, f, mat, 60)

    def controls(self, mesh, x, z):
        """Three rotary knobs with a row of keys above them."""
        for i in (-1, 0, 1):
            at = self.at(x + i * .052, z, 0)
            K = np.array(at)
            v, f = base.lathe([(.012, .021), (-.003, .021), (-.005, .0175), (-.021, .0160), (-.0225, .0135), (-.0215, 0)], 24, "y")
            base.Car.solid(mesh, np.array(v) @ K[:3, :3].T + K[:3, 3], f, "trim_gloss", 35, toward=K[:3, :3] @ (0, -1, 0))
            v, f = rounded_box((.0022, .002, .009), .0006, 1, at @ Matrix.Translation((0, -.0228, .008)))
            add_solid(mesh, v, f, "gauge_ink", 40)
        for i in range(5):
            v, f = rounded_box((.028, .012, .012), .003, 2, self.at(x + (i - 2) * .032, z + .036, .001))
            add_solid(mesh, v, f, "lamp_red_dash" if i == 2 else "trim", 40)

    def console(self, mesh, y, back):
        """Gear lever and padded lid on the tunnel between the seats. Returns what gear_lever() does."""
        top = lambda x, y: self.hit((x, y, self.eye[2] - .2), (0, 0, -1))
        g = top(0, y)
        v, f = rounded_box((.150, .200, .008), .004, 2, Matrix.Translation(g + (0, -.02, .001)))
        add_solid(mesh, v, f, "trim_gloss", 40)
        lever, knob = base.Car.gear_lever(mesh, g + (0, 0, .004))
        long = y - .19 - back
        middle = top(0, y - .19 - long / 2)
        v, f = rounded_box((.170, long, .045), .016, 3, Matrix.Translation(middle + (0, 0, .018)))
        add_solid(mesh, v, f, "leather", 50)
        for sx in (-1, 1):
            for i in range(int(long / .008)):
                at = middle + (sx * .064, -long / 2 + .02 + i * .0078, .0409)
                if at[1] < middle[1] + long / 2 - .02:
                    mesh.add([at + d for d in ((-.0006, -.0022, 0), (.0006, -.0022, 0), (.0006, .0022, 0), (-.0006, .0022, 0))], [(0, 0, 1)] * 4, [(0, 1, 2, 3)], "stitch")
        return lever, knob

    def door_card(self, mesh, side, y0, y1, sill):
        """Padded insert, armrest, handle, switches, pocket and speaker on the flat inside of a door, front to back."""
        # From just inside the door, past the seat.
        flat = self.hit((side * .5, y0 - .05, sill - .05), (side, 0, 0))[0] * side
        wall = lambda y, z: self.hit((side * (flat - .06), y, z), (side, 0, 0))[0] * side
        put = lambda pts: [(side * x, y, z) for x, y, z in pts]

        def pad(y0, y1, z0, z1, thick, mat):
            rows = []
            for u in np.linspace(0, 1, 13):
                y = y0 + (y1 - y0) * u
                row = []
                for w in np.linspace(0, 1, 9):
                    z = z0 + (z1 - z0) * w
                    edge = min(u, 1 - u) * abs(y1 - y0), min(w, 1 - w) * abs(z1 - z0)
                    row.append((wall(y, z) + .002 - (thick + .002) * smooth(min(edge) / .022 + .0), y, z))
                rows.append(put(row))
            v, f = base.loft(rows, closed=False)
            base.Car.solid(mesh, v, f, mat, 70, toward=(-side, 0, 0))

        long = y0 - y1
        pad(y0 - .06, y1 + .05, sill - .20, sill - .055, .012, "fabric_light")
        arm = []
        for k in np.linspace(0, 1, 14):
            y = y0 - long * (.14 + .72 * k)
            w = .062 * (1 - .75 * abs(2 * k - 1) ** 6)
            arm.append(put(base.superellipse((wall(y, sill - .24) - w * .42, y, sill - .235 + .012 * k), (1, 0, 0), (0, 0, 1), w, .024, 3.2, 14)))
        base.Car.closed(mesh, arm, "leather", 60)
        y = y0 - long * .27
        x = wall(y, sill - .24) - .030
        v, f = rounded_box((.046, .12, .010), .003, 2, Matrix.Translation((side * x, y, sill - .211)))
        add_solid(mesh, v, f, "trim_gloss", 40)
        for i in range(2):
            v, f = rounded_box((.016, .028, .008), .002, 2, Matrix.Translation((side * x, y + .026 - i * .045, sill - .204)))
            add_solid(mesh, v, f, "trim", 40)
        # Latch in its cup.
        y = y0 - long * .15
        x = wall(y, sill - .10)
        v, f = rounded_box((.014, .125, .042), .006, 2, Matrix.Translation((side * (x - .010), y, sill - .10)))
        add_solid(mesh, v, f, "trim_gloss", 40)
        v, f = rounded_box((.012, .085, .018), .004, 2, Matrix.Translation((side * (x - .020), y - .008, sill - .10)))
        add_solid(mesh, v, f, "chrome", 40)
        pad(y0 - .30, y1 + .06, sill - .50, sill - .36, .020, "trim")
        y = y0 - .15
        x = wall(y, sill - .42)
        v, f = base.lathe([(.004, 0), (.003, .066), (-.004, .072), (.002, .078)], 24, "x")
        base.Car.solid(mesh, np.array(v) * (-side, 1, 1) + (side * (x - .006), y, sill - .42), f, "trim", 40, toward=(-side, 0, 0))


def shadow_caster(soup, hubs, radius, width):
    """Welded, thinned copy of the closed bodywork just under its surface, on plain wheels."""
    me = bpy.data.meshes.new("caster")
    p = soup.p.reshape(-1, 3)
    _, first, back = np.unique(np.round(p, 4), axis=0, return_index=True, return_inverse=True)
    faces = [tuple(f) for f in back.reshape(-1, 3).tolist() if len(set(f)) == 3]
    n = np.zeros((len(first), 3))
    np.add.at(n, back.ravel(), soup.n.reshape(-1, 3))
    me.from_pydata((p[first] - unit(n) * .012).tolist(), [], faces)
    me.validate()
    ob = bpy.data.objects.new("caster", me)
    bpy.context.scene.collection.objects.link(ob)
    thin = ob.modifiers.new("thin", "DECIMATE")
    thin.ratio = min(1, 2600 / max(len(faces), 1))
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    mesh = Mesh()
    add_solid(mesh, [tuple(v.co) for v in ev.vertices], [tuple(f.vertices) for f in ev.polygons], "shell")
    bpy.data.objects.remove(ob)
    for hub in hubs:
        v, f = base.lathe([(-width / 2, 0), (-width / 2, radius - .01), (width / 2 - .01, radius - .01), (width / 2 - .01, 0)], 16)
        add_solid(mesh, np.array(v) + hub, f, "shell")
    return mesh


def portrait(path, size):
    """Side view for the menu: nose to the left, soft light, nothing behind."""
    scene = bpy.context.scene
    bpy.data.objects["shadow"].hide_render = True
    scene.render.engine = "BLENDER_EEVEE"
    scene.eevee.taa_render_samples = 64
    scene.eevee.use_raytracing = True
    scene.render.film_transparent = True
    scene.view_settings.view_transform = "AgX"
    scene.world = world = bpy.data.worlds.new("studio")
    world.use_nodes = True
    light = world.node_tree.nodes.new("ShaderNodeTexEnvironment")
    light.image = bpy.data.images.load(os.path.join(bpy.utils.resource_path("LOCAL"), "datafiles", "studiolights", "world", "studio.exr"))
    world.node_tree.links.new(light.outputs[0], world.node_tree.nodes["Background"].inputs[0])
    world.node_tree.nodes["Background"].inputs[1].default_value = 1.6
    # A large panel on the camera's side, high up, fills the flank evenly.
    panel = bpy.data.objects.new("panel", bpy.data.lights.new("panel", "AREA"))
    panel.data.shape, panel.data.size, panel.data.size_y, panel.data.energy = "RECTANGLE", 3, 7, 900
    panel.location, panel.rotation_euler = (-6, 0, 4), (0, math.radians(-58), 0)
    scene.collection.objects.link(panel)
    wide, tall = size["length"] * 1.03, size["height"] * 1.06
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = wide
    points = np.vstack([np.array([tuple(ob.matrix_world @ Vector(c)) for c in ob.bound_box]) for ob in scene.objects if ob.type == "MESH"])
    camera.location = (-12, (points[:, 1].min() + points[:, 1].max()) / 2, tall / 2 - .02)
    camera.rotation_euler = (math.pi / 2, 0, -math.pi / 2)
    scene.render.resolution_x, scene.render.resolution_y = 1200, round(1200 * tall / wide)
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.quality = 90
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    path = os.path.abspath(sys.argv[sys.argv.index("--") + 1])
    with open(path) as file:
        spec = json.load(file)
    folder = os.path.dirname(path)
    soups = read(TURN[spec["forward"]], spec["scale"])

    # Put the origin on the ground midway between the axles.
    wheels = [soups.pop(name) for name in spec["wheels"]]
    low, high = (np.array([f(w.p.reshape(-1, 3), axis=0) for w in wheels]) for f in (np.min, np.max))
    centres = (low + high) / 2
    shift = np.array([centres[:, 0].mean(), centres[:, 1].mean(), low[:, 2].min()])
    for soup in (*soups.values(), *wheels):
        soup.p -= shift
    centres -= shift
    corner = {("F" if c[1] > 0 else "R") + ("R" if c[0] > 0 else "L"): i for i, c in enumerate(centres)}
    tyre = high - low
    radius = float(tyre[:, 2].mean() / 2)
    # The rubber alone tells the hub's x: rims and caps stand out of it.
    rubber = [w.pick(np.array([spec["parts"].get(m) == "rubber" for m in w.mats])).p for w in wheels]
    width = float(np.mean([np.ptp(r[..., 0]) for r in rubber]))
    for i, r in enumerate(rubber):
        centres[i] = (r[..., 0].min() + r[..., 0].max()) / 2, centres[i][1], radius
    brakes = [soups.pop(name) for name in spec.get("brakes", [])]
    plates = [soups.pop(name) for name in spec.get("plates", [])]
    for name in spec.get("mirrored", []):
        soups[name] = soups[name].flipped()

    # The steering wheel is told by a point inside it.
    steering = None
    if "steering" in spec:
        best = (1e9, None, None)
        for name, soup in soups.items():
            piece = soup.pieces()
            for k in range(piece.max() + 1):
                p = soup.p[piece == k].reshape(-1, 3)
                span = np.ptp(p, axis=0)
                if .25 < span[0] < .5 and span[2] < .5:
                    d = np.linalg.norm((p.min(0) + p.max(0)) / 2 - spec["steering"])
                    if d < best[0]:
                        best = (d, name, piece == k)
        if best[0] > .15:
            raise SystemExit("no steering wheel there")
        _, name, mask = best
        steering, soups[name] = soups[name].pick(mask), soups[name].pick(~mask)
        # The column goes with the wheel: whatever small piece stands right behind it.
        hub = np.array(steering_frame(steering))
        for soup_name, soup in soups.items():
            piece = soup.pieces()
            for k in range(piece.max() + 1):
                p = soup.p[piece == k].reshape(-1, 3)
                away = (p.min(0) + p.max(0)) / 2 - hub[:3, 3]
                if np.ptp(p, axis=0).max() < .25 and np.linalg.norm(away) < .22 and away @ hub[:3, 1] > 0:
                    soups[soup_name], piece = soup.pick(piece != k), None
                    break

    # Our materials instead of the source's.
    def dress(soup):
        mats, piece = soup.mats.copy(), None
        for m in set(soup.mats):
            if m not in spec["parts"]:
                raise SystemExit(f"{soup.name}: no part for material {m!r}")
            mats[soup.mats == m] = spec["parts"][m]
        centre = soup.p.mean(1) if len(soup) else np.zeros((0, 3))
        for rule in spec.get("exceptions", []):
            if rule.get("object", soup.name) != soup.name or rule["material"] not in soup.mats:
                continue
            c = centre
            if not rule.get("faces"):
                piece = soup.pieces() if piece is None else piece
                spans = [soup.p[piece == k].reshape(-1, 3) for k in range(piece.max() + 1)]
                c = np.array([(q.min(0) + q.max(0)) / 2 for q in spans])[piece]
            a, b = np.array(rule["box"], float)
            q = c * np.sign(np.where(c[:, :1] == 0, 1, c[:, :1])) ** np.array([1, 0, 0])
            mats[((q >= a) & (q <= b)).all(1) & (soup.mats == rule["material"])] = rule["as"]
        return Soup(soup.name, soup.p, soup.n, soup.ids, mats)

    fixed, glass, shell = [], [], []
    for soup in soups.values():
        dressed = dress(soup)
        clear = np.isin(dressed.mats, list(base.SEE_THROUGH))
        fixed.append(dressed.pick(~clear))
        glass.append(dressed.pick(clear))
        shell.append(dressed.pick(np.isin(dressed.mats, ["paint", "trim", "trim_gloss", "headliner"])))

    if "footwell" in spec:
        well = spec["footwell"]
        low, high = np.array(well["edge"])
        for soup in fixed:
            foot = ((soup.p[..., 1:] > low) & (soup.p[..., 1:] < high)).all(2)
            foot &= ((soup.p[..., 2].max(1) > high[1]) & (soup.mats == "dash"))[:, None]
            soup.p[foot] = np.c_[soup.p[foot][:, :1], np.tile(well["to"], (foot.sum(), 1))]
            bent = foot.any(1)
            n = unit(np.cross(soup.p[bent, 1] - soup.p[bent, 0], soup.p[bent, 2] - soup.p[bent, 0]))
            soup.n[bent] = np.repeat(n[:, None], 3, 1)

    # The dark band printed on the glass is for outside only.
    fixed += [soup.pick(back & (soup.mats != "trim_gloss")).reversed() for soup, back in zip(fixed, bare_backs(fixed, spec.get("eye"))) if back.any()]

    # Every tailpipe is a loose piece: its mouth is the rearmost ring, and it is dark inside.
    outlets = []
    for soup in fixed:
        pipes = soup.mats == "exhaust"
        if not pipes.any():
            continue
        piece = soup.pieces()
        for k in sorted(set(piece[pipes])):
            p = soup.p[piece == k].reshape(-1, 3)
            ring = p[p[:, 1] < p[:, 1].min() + .012]
            mouth = (ring.min(0) + ring.max(0)) / 2
            across = (soup.p.mean(1) - mouth) * (1, 0, 1)
            inner = (soup.n.mean(1) * across).sum(1) < 0
            near = np.linalg.norm(across, axis=1) < np.ptp(ring[:, 0]) / 2
            behind_lip = soup.p[..., 1].mean(1) > mouth[1] + .004
            soup.mats[(piece == k) & inner & near & behind_lip] = "shell"
            outlets.append(tuple(float(q) for q in mouth))
    # A silencer is a piece of its own too, but its back end is no outlet.
    outlets = [at for at in outlets if at[1] < min(o[1] for o in outlets) + .1]

    whole = np.vstack([s.p.reshape(-1, 3) for s in fixed])
    painted = np.vstack([s.p[s.mats == "paint"].reshape(-1, 3) for s in fixed])
    tall = float(painted[:, 2].max())
    below = painted[painted[:, 2] < .6 * tall]
    size = {
        "length": float(np.ptp(whole[:, 1])), "width": float(np.ptp(below[:, 0])), "height": tall,
        "wheelbase": float(centres[corner["FL"]][1] - centres[corner["RL"]][1]),
        "track": float(centres[corner["FR"]][0] - centres[corner["FL"]][0]),
        "wheelRadius": radius, "wheelWidth": width,
    }

    # The numbers' places, read before the source file closes: centre and the direction the plate faces.
    faces = []
    for soup in plates:
        c = soup.p.reshape(-1, 3)
        n = np.cross(soup.p[:, 1] - soup.p[:, 0], soup.p[:, 2] - soup.p[:, 0])
        ahead = np.sign(c[:, 1].mean())
        n = unit((n[n[:, 1] * ahead > 0]).sum(0) * (0, 1, 1))
        middle = (c.min(0) + c.max(0)) / 2 * (0, 1, 1)
        faces.append((middle, n))

    bpy.ops.wm.read_factory_settings(use_empty=True)
    base._fonts.clear()
    M = base.make_materials()
    M["reflector"] = base.material("reflector", (.55, .56, .58), .12, 1.0)
    for name, change in spec.get("materials", {}).items():
        b = M[name].node_tree.nodes["Principled BSDF"].inputs
        if "color" in change:
            b["Base Color"].default_value = (*change["color"], 1)
        if "rough" in change:
            b["Roughness"].default_value = change["rough"]
        if "metal" in change:
            b["Metallic"].default_value = change["metal"]

    body, panes, needles = Mesh(), Mesh(), {}
    for soup in fixed:
        pour(body, soup)
    for soup in glass:
        pour(panes, soup)
        inner = soup.pick(soup.mats == "glass").reversed(.004)
        inner.mats[:] = "glass_inside"
        pour(panes, inner)
    for c, n in faces:
        base.Car.plate_on(body, c + n * .004, n, spec["number"])

    points = {"driver_eye": spec.get("eye"), "driver_hip": spec.get("hip"), "bonnet_eye": spec.get("bonnet"), "lamp": spec.get("lamp")}
    points.update({f"exhaust_{i}": at for i, at in enumerate(outlets)})
    if steering is not None:
        hub = steering_frame(steering)
        at = np.array(hub)[:3, 3]
        points["driver_hip"] = points["driver_hip"] or tuple(at + HIPS)
        points["driver_eye"] = points["driver_eye"] or tuple(np.array(points["driver_hip"]) + EYES)
        local = Mesh()
        base.sport_wheel(local)
        base.horn_sign(local, (0, -.0211, -.004), 1.5)
        base.column(body, hub)
    dash = Dashboard(Soup("", np.vstack([s.p for s in fixed]), None, None, None), points["driver_eye"])
    if "gauges" in spec:
        needles = base.three_dials(body, dash.at(*spec["gauges"], .016))
        panel = dash.at(*spec["gauges"], .015)
        a = np.array(panel)
        ring = np.array(base.superellipse((0, 0, .002), (1, 0, 0), (0, 0, 1), .165, .064, 2.6, 48)) @ a[:3, :3].T + a[:3, 3]
        body.add(ring, [a[:3, :3] @ (0, -1, 0)] * 48, [tuple(range(48))], "gauge_face")
    if "radio" in spec:
        at = dash.at(*spec["radio"], .004)
        v, f = rounded_box((.180, .016, .075), .005, 2, at)
        add_solid(body, v, f, "trim_gloss", 40)
        a = np.array(at)
        quad = np.array([(-.060, -.0083, -.0306), (.060, -.0083, -.0306), (.060, -.0083, .0306), (-.060, -.0083, .0306)]) @ a[:3, :3].T + a[:3, 3]
        body.add(quad, [a[:3, :3] @ (0, -1, 0)] * 4, [(0, 1, 2, 3)], "screen", [(0, 0), (1, 0), (1, 1), (0, 1)])

    if "footwell" in spec:
        half, floor, (y, z) = well["half"], well["floor"], well["to"]
        rows = [[(-half, q, top), (-half, q, floor), (half, q, floor), (half, q, top)] for q, top in ((low[0] - .5, floor + .05), (low[0] - .15, z + .05), (y + .02, z + .10))]
        v, f = base.loft(rows, closed=False)
        base.Car.solid(body, v, f, "carpet", 30, toward=(0, 0, 1))
        base.Car.solid(body, rows[2], [(0, 1, 2, 3)], "carpet", 30, toward=(0, -1, 0))
    moving = {}
    for x, z in spec.get("vents", []):
        base.Car.round_vent(body, dash.at(x, z, .006), .034)
    if "controls" in spec:
        dash.controls(body, *spec["controls"])
    if "glovebox" in spec:
        (x0, z0), (x1, z1) = spec["glovebox"]
        dash.seam(body, [(x0, z0), (x1, z0), (x1, z1), (x0, z1), (x0, z0)])
        v, f = rounded_box((.085, .012, .020), .005, 2, dash.at((x0 + x1) / 2, z1 - .022, .003))
        add_solid(body, v, f, "trim_gloss", 40)
    for path in spec.get("trim_lines", []):
        dash.seam(body, path, "accent", .003)
    if "console" in spec:
        moving, points["gear_knob"] = dash.console(body, *spec["console"])
    if "pedals" in spec:
        parts, faces = base.Car.pedals(body, np.array(spec["pedals"]) - (-.375, .70, .36))
        moving.update(parts)
        base.mark(faces)
    if "doors" in spec:
        for side in (-1, 1):
            dash.door_card(body, side, *spec["doors"])

    around = Target([body], half=False, skip=base.SEE_THROUGH)
    count = {}

    def put(mesh, name, matrix=None, target=None, at=None):
        ob = mesh.build(name, M, sky(mesh, target or around, at or matrix))
        if matrix is not None:
            ob.matrix_world = matrix
        count[name] = mesh.triangles()
        return ob

    put(body, "body")
    put(panes, "glass")
    if steering is not None:
        put(local, "steering_wheel", hub)
    for key, (mesh, matrix) in needles.items():
        put(mesh, f"needle_{key}", matrix)
    for name, (mesh, matrix) in moving.items():
        put(mesh, name, matrix)

    # Each side keeps its own geometry; front and rear share it, as CarVisual.tsx does.
    raised = Matrix.Translation((0, 0, radius))
    for side in "LR":
        i = corner["F" + side]
        about = Soup("wheel", wheels[i].p - centres[i], wheels[i].n, wheels[i].ids, wheels[i].mats)
        about = dress(about)
        wheel, caliper = Mesh(), Mesh()
        grip = about.mats == "rubber"
        pour(wheel, about.pick(~grip))
        pour(wheel, about.pick(grip), tread_uv(about.pick(grip), radius, width))
        near = [b for b in brakes if np.linalg.norm(b.p.reshape(-1, 3).mean(0) - centres[i]) < .5]
        for soup in near:
            soup = Soup("brake", soup.p - centres[i], soup.n, soup.ids, soup.mats)
            still = soup.mats == spec.get("caliper")
            pour(wheel, dress(soup.pick(~still)))
            pour(caliper, dress(soup.pick(still)))
        for mesh, name in ((wheel, "wheel"), (caliper, "caliper")):
            if not mesh.count:
                continue
            posed = Mesh()
            posed.merge(mesh, raised)
            shared = put(mesh, f"{name}_F{side}", Matrix.Translation(centres[i]), Target([posed], half=False), raised).data
            ob = bpy.data.objects.new(f"{name}_R{side}", shared)
            bpy.context.scene.collection.objects.link(ob)
            ob.matrix_world = Matrix.Translation(centres[corner["R" + side]])

    closed = Soup("", *(np.concatenate([getattr(s, k) for s in shell]) for k in ("p", "n", "ids", "mats")))
    caster = shadow_caster(closed, centres, radius, width)
    caster.build("shadow", M)
    count["shadow"] = caster.triangles()

    base.mark({name: Matrix.Translation(at) for name, at in points.items() if at is not None})

    for name, tris in count.items():
        print(f"{name:16s} {tris}")
    print("total", sum(count.values()))
    print("size", {k: round(v, 3) for k, v in size.items()})
    print("points", {k: [round(float(q), 3) for q in v] for k, v in points.items() if v is not None})
    base.export(os.path.join(folder, spec["output"]), export_vertex_color="ACTIVE")

    portrait(os.path.join(folder, "side.webp"), size)

    listing = os.path.join(os.path.dirname(folder), "catalog.json")
    cars = []
    if os.path.exists(listing):
        with open(listing) as file:
            cars = json.load(file)
    fresh = dict(spec["mod"])
    if "dynamics" in fresh:
        fresh["dynamics"].pop("engine", None)
    mass = fresh.pop("mass")
    entry = next((c for c in cars if c["id"] == fresh["id"]), None)
    if entry is None:
        entry = {}
        cars.append(entry)
    # What is already in the list may have been tuned by hand; only what was made or measured here is renewed.
    for key, value in fresh.items():
        entry.setdefault(key, value)
    entry["size"] = {"mass": mass, **entry.get("size", {}), **{k: round(v, 3) for k, v in size.items()}}
    at = f"/mods/{os.path.basename(folder)}/"
    entry["model"], entry["picture"] = at + spec["output"], at + "side.webp"
    with open(listing, "w") as file:
        json.dump(cars, file, indent=2, ensure_ascii=False)
        file.write("\n")


main()
