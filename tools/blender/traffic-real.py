"""Bake the instanced street fleet after driving-ae86.py, using the same licensed Zenki.
Blender -b --factory-startup --disable-autoexec -P tools/blender/traffic-real.py
"""
from pathlib import Path
import math
import bpy
from mathutils import Matrix

models = Path(__file__).resolve().parents[2] / 'public/models'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(models / 'car.glb'))
body = bpy.data.objects['distant']
wheel = bpy.data.objects['distant_wheel']
for ob in list(bpy.context.scene.objects):
    if ob not in (body, wheel):
        bpy.data.objects.remove(ob, do_unlink=True)
body.name = 'compact'
wheel.name = 'wheel'
wheel.location = (0, 0, 0)
# Leave the wheel radius and the vertical clearance alone. Fit the fleet collider longitudinally.
lo = min(v.co.y for v in body.data.vertices)
hi = max(v.co.y for v in body.data.vertices)
scale = 4.05 / (hi - lo)
centre = (hi + lo) / 2
body.data.transform(Matrix.Diagonal((1, scale, 1, 1)) @ Matrix.Translation((0, -centre, 0)))
axles = [(y - centre) * scale for y in (1.28, -1.28)]
body['axles'] = axles


def simplify(obj, count):
    bpy.context.view_layer.objects.active = obj
    mod = obj.modifiers.new('Traffic budget', 'DECIMATE')
    mod.ratio = min(1, count / len(obj.data.polygons))
    bpy.ops.object.modifier_apply(modifier=mod.name)


def duplicate(obj):
    clone = obj.copy()
    clone.data = obj.data.copy()
    bpy.context.collection.objects.link(clone)
    return clone


# The fleet shader uses one tiny palette for the entire draw. White denotes the
# instance paint; separate swatches identify the glass, reflectors and lights.
swatches = [(.012, .013, .015), (1, 1, 1), (.029, .054, .081), (.55, .013, .004),
            (.92, .23, .008), (.48, .46, .40), (.36, .37, .38), (.03, .031, .035)]
slots = {'paint': 1, 'zenki_distant_glass': 2, 'lamp_brake': 3, 'lamp_tail': 3,
         'zenki_amber': 4, 'lamp_beam': 5, 'lens_clear': 5, 'lens_diffuser': 5, 'zenki_alloy': 6,
         'mirror': 6, 'zenki_plate': 6, 'lamp_reverse': 6, 'zenki_lower': 7}
image = bpy.data.images.new('Zenki palette', width=8, height=1)
image.pixels = [value for rgb in swatches for value in (*rgb, 1)]
image.pack()
material = bpy.data.materials.new('Zenki traffic')
material.use_nodes = True
bsdf = material.node_tree.nodes.get('Principled BSDF')
bsdf.inputs['Roughness'].default_value = .35
bsdf.inputs['Metallic'].default_value = .32
tex = material.node_tree.nodes.new('ShaderNodeTexImage')
tex.image = image
tex.interpolation = 'Closest'
material.node_tree.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])


def atlas(obj):
    mesh = obj.data
    uv = mesh.uv_layers.active.data
    for face in mesh.polygons:
        slot = slots.get(mesh.materials[face.material_index].name, 0)
        for i in face.loop_indices:
            uv[i].uv = ((slot + .5) / 8, .5)
    mesh.materials.clear()
    mesh.materials.append(material)


simplify(body, 6000)
# Keep the separate tyre and rim budgets of the driving model.
far = duplicate(body)
far.name = 'compact_far'
simplify(far, 1140)
# At a distance all four tyres are part of the one body instance.
parts = [far]
for x in (-.76, .76):
    for y in axles:
        part = duplicate(wheel)
        # Only the tyre silhouette is needed in the far batch.
        bpy.ops.object.select_all(action='DESELECT')
        part.select_set(True)
        bpy.context.view_layer.objects.active = part
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='DESELECT')
        part.active_material_index = part.data.materials.find('zenki_alloy')
        bpy.ops.object.material_slot_select()
        bpy.ops.mesh.delete(type='FACE')
        bpy.ops.object.mode_set(mode='OBJECT')
        simplify(part, 72)
        if x < 0:
            part.data.transform(Matrix.Rotation(math.pi, 4, 'Z'))
        part.data.transform(Matrix.Translation((x, y, .315)))
        parts.append(part)
bpy.ops.object.select_all(action='DESELECT')
for obj in parts:
    obj.select_set(True)
bpy.context.view_layer.objects.active = far
bpy.ops.object.join()
for obj in (body, far, wheel):
    atlas(obj)
# Wreckage reuses its index buffer across all fleet slots; preserve identical topology.
for name in ('family', 'van'):
    for original, suffix in ((body, ''), (far, '_far')):
        clone = original.copy()
        bpy.context.collection.objects.link(clone)
        clone.name = name + suffix
bpy.ops.export_scene.gltf(filepath=str(models / 'car-parked.glb'), export_format='GLB', export_extras=True)
