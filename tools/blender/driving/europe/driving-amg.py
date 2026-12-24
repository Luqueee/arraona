"""blender -b --factory-startup --disable-autoexec data/cache/seatla-amg.blend -P tools/blender/driving/europe/driving-amg.py
Source: https://www.blendkit.com/asset-gallery-detail/a169eb32-117d-4d53-9215-ff39983d9335/ (Seatla Morake, CC0).
"""
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/mercedes-amg-gt3/car.glb'
ctx = bpy.context
source = [o for o in ctx.scene.objects if o.type == 'MESH']
# Keep the original symmetry and curvature without subdividing the grille wires.
for o in source:
    for mod in o.modifiers:
        if mod.type == 'SUBSURF':
            mod.levels = int(len(o.data.polygons) < 1500 and not any(m.type == 'WIREFRAME' for m in o.modifiers))
graph = ctx.evaluated_depsgraph_get()


def finish(name, rgb, rough=.5, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    inputs = m.node_tree.nodes['Principled BSDF'].inputs
    inputs['Base Color'].default_value = (*rgb, 1)
    inputs['Roughness'].default_value = rough
    inputs['Metallic'].default_value = metal
    return m


paint = finish('paint', (.72,.72,.72), .23, .42)
carbon = finish('amg_carbon', (.017,.019,.022), .38, .25)
black = finish('amg_black', (.006,.007,.008), .72)
steel = finish('amg_steel', (.48,.49,.5), .24, .83)
alloy = finish('amg_alloy', (.14,.15,.17), .32, .76)
red = finish('lamp_tail', (.56,.009,.012), .25)
light = finish('lamp_head', (.94,.96,1), .16)
window = bpy.data.materials['glass']
window.name = 'donor_glass'
pane = finish('glass', (.15,.19,.22), .14)
rubber = finish('amg_tyre', (.013,.014,.015), .85)
caliper = finish('amg_caliper', (.69,.07,.012), .33, .3)


def material(name):
    if name in ('Body', 'hood', 'hood.001', 'flares', 'Body Panel PArt'): return paint
    if name.startswith('Tail light'): return red
    if name in ('lights','Lights glass'): return light
    if name in ('allblack','rubber','Rough Plastic'): return black
    if name in ('Side wall','Tyre'): return rubber
    if name == 'Clipper': return caliper
    if name == 'Rim': return alloy
    if name in ('silver metal front','White Accents','Steel','Front Emblem silver','Wheel Brake Disk.001','Bolts','Material.001'): return steel
    return carbon


def make(name, data):
    obj = bpy.data.objects.new(name, data)
    ctx.scene.collection.objects.link(obj)
    return obj


def activate(o):
    bpy.ops.object.select_all(action='DESELECT')
    ctx.view_layer.objects.active = o
    o.select_set(True)


def merge(parts, name):
    activate(parts[0])
    for part in parts: part.select_set(True)
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]


def reduce(o, count):
    activate(o)
    mod = o.modifiers.new('Distance', 'DECIMATE')
    mod.ratio = min(1., count / sum(len(f.vertices)-2 for f in o.data.polygons))
    bpy.ops.object.modifier_apply(modifier=mod.name)


# Source front points along -Y. Align the axle midpoint before transforming to +Y.
body_matrix = Matrix.Diagonal((-.69, -2.63/3.62, .72, 1)) @ Matrix.Translation((.13,.12,0))
wheel_matrix = Matrix.Diagonal((-.31/.42,-.66/1.01,.66/1.01,1)) @ Matrix.Translation((1.41,1.93,-.50))
body, windows, wheel = [], [], []
for o in source:
    rolling = 'wheel' in o.name
    if rolling and (o.matrix_world.translation.x > 0 or o.matrix_world.translation.y > 0): continue
    if o.name in ('Plane.016','Plane.032'): continue  # decorative outer lenses; keep the lamp assemblies
    # Sub-pixel wire overlays account for most of the source triangles. Retain
    # the underlying intake panels, slats, emblem and vent covers.
    if any(mod.type == 'WIREFRAME' for mod in o.modifiers): continue
    mesh = bpy.data.meshes.new_from_object(o.evaluated_get(graph), depsgraph=graph)
    if not mesh.polygons: continue
    mesh.transform((wheel_matrix if rolling else body_matrix) @ o.matrix_world)
    glass = o.name in ('Plane.037','Plane.039')
    for i, mat in enumerate(mesh.materials): mesh.materials[i] = pane if glass else material(mat.name)
    if not mesh.materials: mesh.materials.append(carbon)
    (wheel if rolling else windows if glass else body).append(make('part', mesh))
for obj in list(bpy.data.objects):
    if not obj.name.startswith('part'): bpy.data.objects.remove(obj, do_unlink=True)
car = merge(body, 'body')
reduce(car, 112000)
glass = merge(windows, 'glass')
wheel = merge(wheel, 'wheel_FR')
reduce(wheel, 11800)
# The renderer instances the right front mesh on all four suspension anchors.
for axis, y in [('F',1.315),('R',-1.315)]:
    for side, x in [('R',.85),('L',-.85)]:
        name = 'wheel_'+axis+side
        (wheel if name == 'wheel_FR' else make(name,None)).location = (x,y,.33)


def copy_mesh(obj, name):
    return make(name, obj.data.copy())


far = merge([copy_mesh(car,'shell_lod'),copy_mesh(glass,'pane_lod')], 'distant')
for i, m in enumerate(far.data.materials):
    if m == pane: far.data.materials[i] = carbon
reduce(far, 9400)
shadow = copy_mesh(far, 'shadow')
shadow.data.materials.clear()
shadow.data.materials.append(black)
reduce(shadow, 1600)
far_wheel = copy_mesh(wheel, 'distant_wheel')
reduce(far_wheel, 1700)
# Keep the driver controls, animated gauges and pedals in a common coordinate frame.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in ctx.selected_objects:
    if not obj.parent: obj.location.y -= .10
cabin = bpy.data.objects['interior']
bm = bmesh.new()
bm.from_mesh(cabin.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if cabin.data.materials[f.material_index].name == 'headliner'], context='FACES')
for v in bm.verts:
    if v.co.y > .38 and v.co.z > .81: v.co.z = .81 + .26*(v.co.z-.81)
bm.to_mesh(cabin.data)
bm.free()
# Inward-facing lining follows the donor roof, pillars and door skins.
liner = copy_mesh(car,'lining')
bm = bmesh.new()
bm.from_mesh(liner.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if liner.data.materials[f.material_index] != paint or f.calc_center_median().z < .68 or not -1.5 < f.calc_center_median().y < .58], context='FACES')
bmesh.ops.reverse_faces(bm, faces=list(bm.faces))
for face in bm.faces: face.material_index = 0
bm.to_mesh(liner.data)
bm.free()
liner.data.materials.clear()
liner.data.materials.append(carbon)
merge([cabin,liner], 'interior')
for name, pos in {'driver_eye':(-.37,-.50,1.09),'driver_hip':(-.37,-.55,.32),'bonnet_eye':(0,.82,1.04),'lamp':(.69,1.92,.60),'exhaust_0':(-.95,.28,.22),'exhaust_1':(.95,.28,.22)}.items():
    make(name,None).location = pos
# CarRig samples the dashboard atlas on the same vertex layout as the shell.
for obj in ctx.scene.objects:
    if obj.type == 'MESH' and not obj.data.uv_layers:
        obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)
