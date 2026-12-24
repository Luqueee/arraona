"""Blender -b --factory-startup --disable-autoexec -P tools/blender/driving/japan/driving-ae86.py -- zenki.glb
Toyota AE86 Sprinter Trueno Zenki by Martin Trafas, CC BY 4.0, Sketchfab a5737bf3cc9b4179a6e5ebe173ff70d9.
Source: https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-136/a5737bf3cc9b4179a6e5ebe173ff70d9.glb
The car faces +Y in Blender. Fit its arches to the suspension without rescaling the cockpit rig.
"""
from pathlib import Path
import hashlib
import sys
import bpy
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
SOURCE = Path(sys.argv[sys.argv.index('--') + 1]).resolve()
if hashlib.sha256(SOURCE.read_bytes()).hexdigest() != '35cdd3bf6f094f14ef34a60b37f454931bc50e2a60e5984542c2e0bf862a4e6a':
    raise ValueError('Expected the original Zenki GLB')

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=str(HERE.parents[3] / 'assets/vehicles/interiors/ae86_cabin.glb'))
cabin = set(bpy.context.scene.objects)
bpy.ops.import_scene.gltf(filepath=str(SOURCE))
bpy.context.view_layer.update()
source = {o.name: o for o in bpy.context.scene.objects if o not in cabin and o.type == 'MESH'}


def finish(name, rgb, metal, rough):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb, 1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    return m


paint = finish('paint', (.75, .75, .75), .55, .28)
trim = finish('zenki_trim', (.012, .014, .016), .05, .42)
skirt = finish('zenki_lower', (.023, .025, .028), .32, .29)
alloy = finish('zenki_alloy', (.54, .55, .56), .88, .21)
black = finish('zenki_rubber', (.009, .01, .011), 0, .76)
tyre = finish('zenki_tyre', (.012, .013, .014), 0, .73)
tread = bpy.data.materials['TireMaterial'].node_tree.nodes.get('Principled BSDF').inputs['Normal'].links[0].from_node
texture = tyre.node_tree.nodes.new('ShaderNodeTexImage')
texture.image = tread.inputs['Color'].links[0].from_node.image
normal = tyre.node_tree.nodes.new('ShaderNodeNormalMap')
tyre.node_tree.links.new(texture.outputs['Color'], normal.inputs['Color'])
tyre.node_tree.links.new(normal.outputs['Normal'], tyre.node_tree.nodes.get('Principled BSDF').inputs['Normal'])
window = finish('glass', (.17, .24, .26), .06, .08)
lens = finish('lens_clear', (.77, .84, .88), 0, .08)
beam = finish('lamp_beam', (.62, .60, .51), .63, .18)
red = finish('lamp_brake', (.48, .007, .004), .2, .17)
amber = finish('zenki_amber', (.93, .22, .007), .2, .19)
white = finish('lamp_reverse', (.56, .57, .51), .45, .2)
tail = finish('lamp_tail', (.33, .004, .003), .23, .21)
disc = finish('zenki_steel', (.19, .18, .16), .72, .39)
caliper = finish('zenki_caliper', (.37, .015, .009), .4, .32)
plate = finish('zenki_plate', (.63, .65, .61), .18, .45)


def active(o):
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    bpy.context.view_layer.objects.active = o


def reduce(o, count):
    active(o)
    if len(o.data.polygons) > count:
        mod = o.modifiers.new('Budget', 'DECIMATE')
        mod.ratio = count / len(o.data.polygons)
        mod.use_collapse_triangulate = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    # Average only across shallow creases; the silhouette and folded panel seams stay sharp.
    bpy.ops.object.shade_smooth_by_angle(angle=.64)
    weighted = o.modifiers.new('Panels', 'WEIGHTED_NORMAL')
    weighted.keep_sharp = True
    weighted.weight = 30
    bpy.ops.object.modifier_apply(modifier=weighted.name)
    return o


def piece(key, mat, budget, transform):
    o = source[key + '_0']
    matrix = transform @ o.matrix_world.copy()
    o.parent = None
    o.matrix_world = Matrix.Identity(4)
    o.data.transform(matrix)
    if matrix.determinant() < 0:
        o.data.flip_normals()
    o.data.materials.clear()
    o.data.materials.append(mat)
    if not o.data.uv_layers:
        o.data.uv_layers.new()
    o.data.update()
    return reduce(o, budget)


def combine(name, parts):
    active(parts[0])
    for o in parts:
        o.select_set(True)
    bpy.ops.object.join()
    result = bpy.context.object
    result.name = name
    return result


def copy_part(o):
    duplicate = o.copy()
    duplicate.data = o.data.copy()
    bpy.context.collection.objects.link(duplicate)
    return duplicate


# Source dimensions are centimetres. Reflect the longitudinal axis to keep left-hand controls.
frame = Matrix.Diagonal((.76 / 71.2568, -2.56 / 238.909, .0112, 1)) @ Matrix.Translation((0, 3.086, -.57))
body = [piece('CarBody_' + k, m, n, frame) for k, m, n in [
    ('Primary', paint, 22600), ('Secondary', skirt, 6100), ('Trim1', trim, 12700), ('Trim2', trim, 5800),
    ('TailightFrame', trim, 1300), ('Mirror', bpy.data.materials['mirror'], 350), ('Trueno', alloy, 200),
    ('LicensePlate', plate, 230), ('Shadow', black, 180), ('Reflector', alloy, 1900),
]]
body.extend(piece('Headlights_' + k, m, n, frame) for k, m, n in [
    ('Trim2', trim, 3100), ('Primary', paint, 1800), ('Reflector', beam, 1200),
])
# Rear combination lamps: inset reversing lights, red centre, amber outer indicators.
lights = piece('CarBody_LampCovers', red, 4700, frame)
for m in (amber, white, tail):
    lights.data.materials.append(m)
for f in lights.data.polygons:
    x, y, z = f.center
    if y > 0 or abs(x) > .67:
        f.material_index = 1
    elif abs(x) < .335:
        f.material_index = 2
    elif z < .75:
        f.material_index = 3
body.append(lights)
body = combine('body', body)
glass = combine('glass', [piece('CarBody_Windows', window, 5400, frame),
                          piece('Headlights_LampCovers', lens, 1700, frame)])

# One shared rolling mesh and four pivots. Brakes turn with the steering but never spin with the tyres.
wheel_frame = Matrix.Diagonal((.205 / 25.4, .315 / 31.1465, .315 / 31.1465, 1)) @ Matrix.Translation((-71.2568, 122.5431, -31.7155))
wheel = combine('wheel_FR', [piece('FL_Wheel_' + k, m, n, wheel_frame) for k, m, n in [
    ('TireMaterial', tyre, 3800), ('RimMaterial', alloy, 6100), ('Brake Disc', disc, 850),
]])
# The rolling shader shares one tread sampler; metal faces must not pick up its relief.
uv = wheel.data.uv_layers.active.data
for face in wheel.data.polygons:
    if face.material_index:
        for index in face.loop_indices:
            uv[index].uv = (0, 0)
wheel.location = (.76, 1.28, .315)
extras = []
for side in ('FL', 'RL', 'RR'):
    hub = bpy.data.objects.new('wheel_' + side, None)
    bpy.context.collection.objects.link(hub)
    hub.location = (.76 if side[1] == 'R' else -.76, 1.28 if side[0] == 'F' else -1.28, .315)
    extras.append(hub)
for side, sign in [('FL', -1), ('FR', 1)]:
    cb = piece(('FR' if sign < 0 else 'FL') + '_Caliper_BrakeCaliper', caliper, 610,
               Matrix.Diagonal((.205 / 25.4, .315 / 31.1465, .315 / 31.1465, 1)) @ Matrix.Translation((-sign * 71.2568, 122.5431, -31.7155)))
    cb.name = 'caliper_' + side
    cb.location = (sign * .76, 1.28, .315)
    extras.append(cb)

# A lightweight opaque silhouette for the shadow pass and distant cameras.
dark = copy_part(glass)
dark.data.materials.clear()
dark.data.materials.append(finish('zenki_distant_glass', (.026, .043, .057), .4, .19))
far = reduce(combine('distant', [copy_part(body), dark]), 7200)
shadow = reduce(copy_part(far), 1550)
shadow.name = 'shadow'
shadow.data.materials.clear()
shadow.data.materials.append(black)
# Decimating an assembled wheel sacrifices the whole tyre before the spokes.
# Give each its own budget and weld UV seams before reducing the distant rim.
def distant_part(mat, count):
    part = copy_part(wheel)
    active(part)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='DESELECT')
    part.active_material_index = part.data.materials.find(mat.name)
    bpy.ops.object.material_slot_select()
    bpy.ops.mesh.select_all(action='INVERT')
    bpy.ops.mesh.delete(type='FACE')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=.0001)
    bpy.ops.object.mode_set(mode='OBJECT')
    return reduce(part, count)


far_wheel = combine('distant_wheel', [distant_part(tyre, 320), distant_part(alloy, 335)])
active(body)
for o in [*cabin, *extras, glass, wheel, shadow, far, far_wheel]:
    o.select_set(True)
bpy.ops.export_scene.gltf(filepath=str(HERE.parents[3] / 'public/models/car.glb'), export_format='GLB', use_selection=True,
                          export_yup=True, export_materials='EXPORT', export_vertex_color='ACTIVE')
