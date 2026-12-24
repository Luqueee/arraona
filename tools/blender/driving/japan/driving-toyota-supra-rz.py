"""Rig the user-supplied OUTPISTON Supra RZ (CC BY-NC-SA 4.0) for local use only.
https://sketchfab.com/3d-models/1997-toyota-supra-rz-d6ed1376d91e4fd3b8e6fc061065c44f
Place the original GLB at data/cache/supra/source.glb, then run with Blender -b -P.
"""

import hashlib
import json
import math
import runpy
import bpy
from mathutils import Vector, Matrix
from pathlib import Path

root = Path(__file__).resolve().parents[4]
source = root / "data/cache/supra/source.glb"
# The source has numeric names. Only this revision matches the part indices below.
with source.open("rb") as stream:
    if (
        hashlib.file_digest(stream, "sha256").hexdigest()
        != "1df204e7e56793a2bca53c3a2d4ba11f68fd9f57870ed97be900bbe44940e6a1"
    ):
        raise ValueError("Expected the original 1997 Toyota Supra RZ.glb from OUTPISTON")
    stream.seek(12)
    length = int.from_bytes(stream.read(4), "little")
    stream.seek(20)
    doc = json.loads(stream.read(length))
entry = json.loads(Path(__file__).with_name("toyota-supra-rz.json").read_text())
listing = root / "mods/cars.json"
cars = json.loads(listing.read_text()) if listing.exists() else []
out = listing.parent / entry["id"]
out.mkdir(parents=True, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(source))
scene = bpy.context.scene

nodes = doc["nodes"]
objects = [bpy.data.objects[n["name"]] for n in nodes]
materials = {}


def material(name, color, metal=0, rough=0.55):
    if name not in materials:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        p = m.node_tree.nodes.get("Principled BSDF").inputs
        p["Base Color"].default_value = (*color, 1)
        p["Roughness"].default_value = rough
        p["Metallic"].default_value = metal
        materials[name] = m
    return materials[name]


def empty(name, at=(0, 0, 0), tilt=0):
    o = bpy.data.objects.new(name, None)
    scene.collection.objects.link(o)
    o.location = at
    o.rotation_euler.x = -tilt
    return o


def mesh(name, verts, faces, mat, parent):
    data = bpy.data.meshes.new(name)
    data.from_pydata(verts, [], faces)
    data.materials.append(mat)
    data.uv_layers.new()
    ob = bpy.data.objects.new(name, data)
    scene.collection.objects.link(ob)
    ob.parent = parent
    return ob


body = empty("body")
glass = empty("glass")
steer = empty("steering_wheel", (0.375, 0.126, 0.826), 0.32)
lever = empty("gear_lever", (0.012, 0.065, 0.51))
boot = empty("gear_boot", (0.012, 0.065, 0.51))
empty("gear_knob", (0.037, 0.033, 0.622))
empty("driver_eye", (0.375, -0.36, 1.076))
empty("driver_hip", (0.39, -0.385, 0.405))
empty("bonnet_eye", (0, 0.82, 0.955))
empty("lamp", (0.593, 1.98, 0.61))
empty("exhaust_0", (-0.379, -2.27, 0.28))
hubs = [
    empty("wheel_" + key, (x, y, 0.326))
    for key, x, y in [("FR", 0.76, 1.275), ("RR", 0.7625, -1.275), ("RL", -0.7625, -1.275), ("FL", -0.76, 1.275)]
]
paint = material("paint", (0.8, 0.8, 0.8), 0.4, 0.21)
rubber = material("rubber", (0.016,) * 3, 0, 0.83)
rim = material("alloy", (0.57,) * 3, 0.72, 0.24)
window = material("glass", (0.11, 0.14, 0.17), 0.18, 0.08)
lens = material("lens_clear", (0.8,) * 3, 0.3, 0.09)
red = material("lens_red", (0.68, 0.012, 0.008), 0.1, 0.15)
for mat, alpha in [(window, 0.46), (lens, 0.13), (red, 0.64)]:
    mat.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value = alpha
    mat.surface_render_method = "DITHERED"
for name, ids, c, r in [
    ("dash", [3], 0.038, 0.6),
    ("cabin", [11], 0.026, 0.55),
    ("leather", [51], 0.026, 0.49),
    ("fabric", [28], 0.035, 0.85),
]:
    for i in ids:
        material(name, (c,) * 3, 0, r)
shift = Matrix.Translation((-0.01333, 0.045, 0.154)) @ Matrix.Rotation(math.pi, 4, "Z")
bpy.context.view_layer.update()
for i, o in enumerate(objects):
    idx = doc["meshes"][i]["primitives"][0].get("material")
    if i in (23, 55, 65, 136, 149, 109, 113, 153):
        bpy.data.objects.remove(o, do_unlink=True)
        continue
    m = o.active_material
    parent = body
    if i < 9 or i >= 174:
        parent = hubs[i // 3 if i < 9 else 3]
    elif i in (30, 169, 170, 171):
        parent = steer
    elif i in (9, 49, 67, 144):
        parent = lever
    elif i == 115:
        parent = boot
    if idx == 12:
        m = paint
    elif idx == 0:
        m = rubber
    elif idx == 1:
        m = rim
    elif idx == 7:
        m = window
        parent = glass
    elif idx in (10, 15, 19, 21, 26, 47):
        m = lens
        parent = glass
    elif idx == 27 and i == 71:
        m = red
        parent = glass
    elif i == 143:
        m = material("lamp_brake", (0.48, 0.015, 0.006), 0.25, 0.25)
    elif i == 163:
        m = material("lamp_tail", (0.36, 0.008, 0.003), 0.2, 0.25)
    elif i == 137:
        m = material("lamp_reverse", (0.65,) * 3, 0.4, 0.21)
    elif i in (142, 173):
        m = material("lamp_head", (0.68,) * 3, 0.4, 0.19)
    elif idx == 14:
        m = material("mirror", (0.6,) * 3, 0.94, 0.06)
    elif idx in (3, 11, 51, 28):
        m = materials[{3: "dash", 11: "cabin", 51: "leather", 28: "fabric"}[idx]]
    elif idx == 45:
        m = material("instrument", (0.024,) * 3, 0, 0.54)
    elif idx is None:
        m = material("trim", (0.028,) * 3, 0.06, 0.5)
    elif idx in (6, 18, 24, 35, 39):
        m = material("chrome", (0.49,) * 3, 0.8, 0.2)
    elif idx == 33:
        m.name = "fabric_light"
    o.data.materials.clear()
    o.data.materials.append(m)
    if not o.data.uv_layers:
        o.data.uv_layers.new()
    world = shift @ o.matrix_world
    if parent in hubs:
        world.translation += parent.location - Vector(
            (0.77067 if parent.location.x > 0 else -0.77033, 1.279 if parent.location.y > 0 else -1.279, 0.327)
        )
    o.parent = parent
    o.matrix_basis = parent.matrix_world.inverted() @ world
    if world.to_3x3().determinant() < 0:
        o.data.flip_normals()
for kind, x, y, z in [("rpm", 0.379, 0.407, 0.831), ("speed", 0.257, 0.385, 0.811)]:
    at = Vector((x, y, z))
    tilt = 0.32
    rot = Matrix.Rotation(-tilt, 3, "X")
    circle = [(0.053 * math.cos(i * math.pi / 48), 0, 0.053 * math.sin(i * math.pi / 48)) for i in range(96)]
    dial = mesh(kind, circle, [tuple(range(96))], material("gauge_" + kind, (0.025,) * 3), body)
    dial.location = at
    dial.rotation_euler.x = -tilt
    for loop in dial.data.loops:
        a, _, b = circle[loop.vertex_index]
        dial.data.uv_layers.active.data[loop.index].uv = (0.5 + a / 0.106, 0.5 + b / 0.106)
    pivot = empty("needle_" + kind, at + rot @ Vector((0, -0.002, 0)), tilt)
    mesh(
        "pointer",
        [(-0.0015, 0, -0.007), (0.0015, 0, -0.007), (0.0006, 0, 0.046), (-0.0006, 0, 0.046)],
        [(0, 1, 2, 3)],
        material("needle", (0.95, 0.025, 0.003)),
        pivot,
    )
# Low-cost closed hulls for shadows, simplified shell for distant views.
shadow = empty("shadow")
distant = empty("distant")
farwheel = empty("distant_wheel", hubs[0].location)
bpy.context.view_layer.update()
for i, parent, ratio in (
    [(121, shadow, 0.035), (130, shadow, 0.045), (86, shadow, 0.045), (15, shadow, 0.08), (139, shadow, 0.08)]
    + [(i, distant, 0.17) for i in (121, 130, 86, 151, 51, 57, 15, 139, 38, 64, 71, 158, 22, 75, 88)]
    + [(0, farwheel, 0.18), (1, farwheel, 0.1)]
):
    src = objects[i]
    ob = src.copy()
    ob.data = src.data.copy()
    scene.collection.objects.link(ob)
    ob.parent = parent
    if i in (15, 139):
        ob.data.materials[0] = material("smoked", (0.045, 0.064, 0.08), 0.48, 0.16)
    dec = ob.modifiers.new("reduce", "DECIMATE")
    dec.ratio = ratio
    ob.hide_render = True
for h in hubs:
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=12, radius=0.319, depth=0.224, location=h.location, rotation=(0, math.pi / 2, 0)
    )
    ob = bpy.context.object
    ob.parent = shadow
    ob.hide_render = True
    ob.data.materials.append(rubber)
bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(
    filepath=str(out / "car.glb"),
    export_format="GLB",
    export_apply=True,
    export_yup=True,
    export_animations=False,
    export_copyright="1997 Toyota Supra RZ - OUTPISTON - CC BY-NC-SA 4.0 - adapted locally for Arraona",
)
portrait = runpy.run_path(str(root / "tools/blender/mod-car.py"))["portrait"]
portrait(str(out / "side.webp"), entry["size"])
for i, car in enumerate(cars):
    if car["id"] == entry["id"]:
        car.update(entry)
        break
else:
    cars.append(entry)
temp = listing.with_suffix(".json.tmp")
temp.write_text(json.dumps(cars, ensure_ascii=False, indent=2) + "\n")
temp.replace(listing)
