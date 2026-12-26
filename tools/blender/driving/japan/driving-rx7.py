"""Convert danok98's Mazda RX-7 to the unchanged Garbí driving contract.

Source: https://sketchfab.com/3d-models/mazda-rx-7-d9f736f66ee24544bec4326ee9b135b9
Author: danok98; CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
The Objaverse copy is transformed, split into the four original wheels, and
combined with the existing animated driving controls.
"""
import hashlib
import os
import tempfile
import urllib.request

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

def clean():
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)


def bake_world(ob, matrix):
    ob.parent = None
    ob.matrix_world = Matrix.Identity(4)
    ob.data.transform(matrix)
    ob.data.update()


def material(name, color, metallic=0, roughness=.5):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    return mat


def export(path):
    bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", use_selection=True,
                              export_yup=True, export_materials="EXPORT", export_vertex_color="ACTIVE")

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../../.."))
URL = "https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-131/d9f736f66ee24544bec4326ee9b135b9.glb"
SHA256 = "f38c657b17b921af82b698c9f8ac1f5690ea505c8f03d25dcf8753fb30fd75ed"
CABIN = os.path.join(ROOT, "assets/vehicles/interiors/rx7_cabin.glb")
OUTPUT = os.path.join(ROOT, "public/models/garbi.glb")


def join(objects, name):
    bpy.ops.object.select_all(action="DESELECT")
    for ob in objects:
        ob.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    objects[0].name = name
    return objects[0]


def inside_surface(source, name, lining, roof=False):
    """Match the actual apertures. The donor shell is only skinned on the outside."""
    inner = source.copy()
    inner.data = source.data.copy()
    bpy.context.collection.objects.link(inner)
    inner.name = name
    bm = bmesh.new()
    bm.from_mesh(inner.data)
    if roof:
        # Keep the roof, pillars, upper door skins and the surround of the hatch.
        exterior = [f for f in bm.faces if source.data.materials[f.material_index].name != "paint"
                    or max(v.co.z for v in f.verts) < .68 or f.calc_center_median().y > .77]
        bmesh.ops.delete(bm, geom=exterior, context="FACES")
    bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * (.006 if roof else .001)
    for f in bm.faces:
        f.material_index = 0
    bm.to_mesh(inner.data)
    bm.free()
    inner.data.materials.clear()
    inner.data.materials.append(lining)
    inner.data.update()
    return inner


# Half width of the black garnish, and the metric cell each round lamp is drawn in by the shader.
GARNISH, CELL = .33, .14


def split_rear_lamps(lamps):
    """Gloss black garnish in the middle of the wrap-around strip, three round lamps under smoked glass at each end."""
    lamps.data.materials.append(material("rx7_garnish", (.004, .004, .005), .2, .05))
    bm = bmesh.new()
    bm.from_mesh(lamps.data)
    for x in (-GARNISH, GARNISH):
        geometry = [*bm.verts, *bm.edges, *bm.faces]
        bmesh.ops.bisect_plane(bm, geom=geometry, plane_co=(x, 0, 0), plane_no=(1, 0, 0), dist=1e-6)
    bm.to_mesh(lamps.data)
    bm.free()
    # The strip climbs towards its ends; follow its centre line so the lamps stay round.
    mids = []
    for start in range(int((.76 - GARNISH) / .05) + 1):
        low = GARNISH + start * .05
        heights = [v.co.z for v in lamps.data.vertices if low <= abs(v.co.x) < low + .05]
        if heights:
            mids.append((low + .025, (min(heights) + max(heights)) / 2))
    centre = np.polynomial.Polynomial.fit(*zip(*mids), 2)
    uvs = lamps.data.uv_layers.active or lamps.data.uv_layers.new(name="UVMap")
    for face in lamps.data.polygons:
        if abs(face.center.x) < GARNISH:
            face.material_index = 1
        for index in face.loop_indices:
            co = lamps.data.vertices[lamps.data.loops[index].vertex_index].co
            uvs.data[index].uv = ((abs(co.x) - GARNISH) / CELL, (co.z - centre(abs(co.x))) / CELL + .5)


def main():
    clean()
    bpy.ops.import_scene.gltf(filepath=CABIN)
    # Keep the instrument faces, switches and seats aligned to the driver's hands and eye.
    # The stock roof liner sits outside this tuned RX-7's sloping rear hatch.
    cabin = bpy.data.objects["interior"]
    bm = bmesh.new()
    bm.from_mesh(cabin.data)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if cabin.data.materials[f.material_index].name == "headliner"], context="FACES")
    # The old windscreen surround protrudes through the new glass and obscures
    # the bonnet. Drop only the cowl, leaving gauges, vents and controls intact.
    for v in bm.verts:
        if v.co.y > .35 and v.co.z > .815:
            amount = min(1, (v.co.y - .35) / .16)
            # Meet the bottom seal at 83 cm without opening a gap under the wipers.
            v.co.z -= amount * (v.co.z - .815) * .70
    bm.to_mesh(cabin.data)
    bm.free()
    controls = list(bpy.context.scene.objects)
    with tempfile.TemporaryDirectory() as work:
        source = os.path.join(work, "rx7.glb")
        cache = os.path.join(ROOT, "data/cache/rx7-danok98.glb")
        if os.path.exists(cache):
            with open(cache, "rb") as f:
                data = f.read()
        else:
            req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(req) as response:
                data = response.read()
        if hashlib.sha256(data).hexdigest() != SHA256:
            raise ValueError("RX-7 source digest does not match")
        with open(source, "wb") as f:
            f.write(data)
        bpy.ops.import_scene.gltf(filepath=source)
        bpy.context.view_layer.update()
        meshes = [ob for ob in bpy.context.scene.objects if ob.type == "MESH" and ob not in controls]
        # Source is in centimetre-like units, longitudinal axis X, nose at -X.
        # Match the physics wheelbase and wheel track without changing the rig.
        sx, sy, sz = 1.54 / 216.0, 2.58 / 326.6, .00785
        transform = Matrix(((0, sx, 0, -43 * sx),
                            (-sy, 0, 0, -179.5 * sy),
                            (0, 0, sz, .322 - 105.8 * sz),
                            (0, 0, 0, 1)))
        for ob in meshes:
            bake_world(ob, transform @ ob.matrix_world.copy())
        # Align the sill with the old cabin and discard the duplicate static dashboard,
        # seats and suspension springs hidden inside the body.
        for ob in meshes[:]:
            if ob.name.startswith(("Torus.001_", "Cylinder.008_", "Cylinder.021_", "Cylinder.025_", "Cylinder.027_",
                                   "Cylinder.028_", "Cylinder.030_", "Cylinder.032_", "Cylinder.029_", "Cylinder.034_",
                                   "Cylinder.018_", "Circle_Springs", "Cylinder.017_")):
                meshes.remove(ob)
                bpy.data.objects.remove(ob, do_unlink=True)
            elif not ob.name.startswith(("Cylinder.026_", "Cylinder.020_44343")):
                for v in ob.data.vertices:
                    v.co.z += .046
        wheels = next(ob for ob in meshes if ob.name.startswith("Cylinder.026_wheels"))
        bolts = next(ob for ob in meshes if ob.name.startswith("Cylinder.020_44343"))
        meshes.remove(wheels)
        meshes.remove(bolts)
        # The donor's lug nuts are a separate mesh, not bodywork. They must
        # share the wheel's pivot, steering and suspension rather than hang in space.
        wheels = join([wheels, bolts], wheels.name)
        for front in (True, False):
            for right in (True, False):
                ob = wheels.copy()
                ob.data = wheels.data.copy()
                bpy.context.collection.objects.link(ob)
                bm = bmesh.new()
                bm.from_mesh(ob.data)
                drop = [f for f in bm.faces if (f.calc_center_median().y > 0) != front
                        or (f.calc_center_median().x > 0) != right]
                bmesh.ops.delete(bm, geom=drop, context="FACES")
                bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
                bm.to_mesh(ob.data)
                bm.free()
                hub_x, hub_y = (.77 if right else -.77), (1.29 if front else -1.29)
                lo = Vector(tuple(min(v.co[i] for v in ob.data.vertices) for i in range(3)))
                hi = Vector(tuple(max(v.co[i] for v in ob.data.vertices) for i in range(3)))
                centre = (hi + lo) / 2
                extent = hi - lo
                for vertex in ob.data.vertices:
                    vertex.co -= centre
                    vertex.co.x *= .245 / extent.x
                    vertex.co.y *= .644 / extent.y
                    vertex.co.z *= .644 / extent.z
                ob.data.update()
                ob.data.materials.clear()
                ob.data.materials.append(material("rx7_tyre", (.011, .012, .013), 0, .76))
                ob.data.materials.append(material("rx7_alloy", (.52, .53, .54), .86, .23))
                for face in ob.data.polygons:
                    if face.center.y**2 + face.center.z**2 < .245**2:
                        face.material_index = 1
                ob.location = (hub_x, hub_y, .322)
                ob.name = "wheel_" + ("F" if front else "R") + ("R" if right else "L")
                controls.append(ob)
        bpy.data.objects.remove(wheels, do_unlink=True)
        glass = [ob for ob in meshes if "glass" in ob.name.lower()]
        for ob in glass:
            ob.data.materials.clear()
            ob.data.materials.append(material("glass", (.16, .21, .24), .07, .08))
        body = [ob for ob in meshes if ob not in glass]
        # Named materials drive the existing paint and light controls.
        for ob in body:
            for i, mat in enumerate(ob.data.materials):
                name = mat.name.lower()
                if name.startswith(("body.", "body_kit", "spoiler.")):
                    ob.data.materials[i] = material("paint", (.8, .8, .8), .35, .3)
                elif name.startswith(("headlights.",)):
                    ob.data.materials[i] = material("lamp_head", (.9, .88, .8), .1, .3)
                elif name.startswith("rear_headlight"):
                    lamps = ob
                    ob.data.materials[i] = material("lamp_brake", (.09, .003, .003), .1, .08)
                elif name.startswith("rear_lights."):
                    # Bumper reflectors return light but never make their own.
                    ob.data.materials[i] = material("rx7_reflector", (.22, .006, .004), .2, .16)
                elif name.startswith("bacl_lamp"):
                    ob.data.materials[i] = material("lamp_reverse", (.05, .05, .055), .1, .1)
                elif name.startswith("mirror"):
                    ob.data.materials[i] = bpy.data.materials["mirror"]
                elif name.startswith(("muffler", "44343")):
                    ob.data.materials[i] = material("rx7_steel", (.32, .31, .29), .86, .3)
                else:
                    ob.data.materials[i] = material("rx7_trim", (.012, .013, .014), .1, .42)
        split_rear_lamps(lamps)
        panel = join(body, "body")
        glass = join(glass, "glass")
        distant_body = panel.copy()
        distant_body.data = panel.data.copy()
        bpy.context.collection.objects.link(distant_body)
        distant_glass = glass.copy()
        distant_glass.data = glass.data.copy()
        bpy.context.collection.objects.link(distant_glass)
        for i in range(len(distant_glass.data.materials)):
            distant_glass.data.materials[i] = material("rx7_distant_glass", (.055, .075, .085), .1, .4)
        distant = join([distant_body, distant_glass], "distant")
        bpy.context.view_layer.objects.active = distant
        modifier = distant.modifiers.new("Distant simplification", "DECIMATE")
        modifier.ratio = min(1.0, 7000 / sum(len(p.vertices) - 2 for p in distant.data.polygons))
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        wheel_fr = next(ob for ob in controls if ob.name == "wheel_FR")
        distant_wheel = wheel_fr.copy()
        distant_wheel.data = wheel_fr.data.copy()
        bpy.context.collection.objects.link(distant_wheel)
        distant_wheel.name = "distant_wheel"
        bpy.context.view_layer.objects.active = distant_wheel
        modifier = distant_wheel.modifiers.new("Distant wheel simplification", "DECIMATE")
        modifier.ratio = min(1.0, 550 / sum(len(p.vertices) - 2 for p in distant_wheel.data.polygons))
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        # The interior and inward glazing aren't needed in either distant pass.
        roof = inside_surface(panel, "liner", material("rx7_lining", (.042, .043, .048), 0, .78), roof=True)
        pane = inside_surface(glass, "inside_panes", material("glass_inside", (.18, .21, .22), .02, .10))
        join([cabin, roof], "interior")
        join([glass, pane], "glass")
        shadow = panel.copy()
        shadow.data = panel.data.copy()
        bpy.context.collection.objects.link(shadow)
        shadow.name = "shadow"
        bpy.context.view_layer.objects.active = shadow
        modifier = shadow.modifiers.new("Shadow simplification", "DECIMATE")
        modifier.ratio = .12
        bpy.ops.object.modifier_apply(modifier=modifier.name)
        bpy.ops.object.select_all(action="DESELECT")
        for ob in [*controls, panel, glass, shadow, distant, distant_wheel]:
            ob.select_set(True)
        output = os.path.join(work, "garbi.glb")
        export(output)
        os.replace(output, OUTPUT)


if __name__ == "__main__":
    main()
