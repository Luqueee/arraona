"""Convert BlenderKit BMW M8 Competition by Seatla Morake (CC0 1.0).
Source https://www.blenderkit.com/asset-gallery-detail/b5914359-c013-413d-a50f-1ac808dedd3f/
Run Blender with --factory-startup --disable-autoexec -P tools/blender/driving/europe/driving-bmw-m8.py.
Download the source GLB to data/cache/bmw-m8-source.glb first.
"""
from pathlib import Path
import bpy
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/bmw-m8-competition'
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath=str(ROOT / 'data/cache/bmw-m8-source.glb'))
source = [o for o in bpy.context.scene.objects if o.type == 'MESH']
graph = bpy.context.evaluated_depsgraph_get()

def material(name, color, roughness=.4, metallic=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = roughness
    p.inputs['Metallic'].default_value = metallic
    return m
paint = material('paint', (.08,.16,.28), .25, .48)
black = material('bmw_dark', (.018,.021,.025), .5, .15)
metal = material('bmw_metal', (.28,.3,.32), .28, .8)
white = material('bmw_headlight', (.8,.86,.92), .22)
red = material('bmw_tail', (.5,.015,.02), .3)
pane = material('glass', (.075,.095,.12), .17, .15)

def make(name, mesh=None):
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    return o

def merge(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]

def reduce(o, count):
    mod = o.modifiers.new('Simplify', 'DECIMATE')
    mod.ratio = min(1, count / max(1, len(o.data.polygons)))
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.modifier_apply(modifier=mod.name)

# Source front is -Y. Transform the axle midpoint to the game's origin.
body_transform = Matrix.Diagonal((-1, -2.827/2.83, 1, 1)) @ Matrix.Translation((.015, -.115, 0))
wheel_transform = Matrix.Diagonal((-1, -1, 1, 1)) @ Matrix.Translation((.84, 1.30, -.38))
body, glass, wheel = [], [], []
paint_names = {'Plane','Plane.001','Plane.014','Plane.015','Plane.020','Plane.021','Plane.022','Plane.023','Plane.031','Plane.032','Plane.033','Plane.035','Plane.036','Plane.039','Plane.040','Plane.060'}
glass_names = {'Plane.034','Plane.037','Plane.041','Plane.042'}
for o in source:
    if o.name.startswith('Sports wheel'):
        if o.name != 'Sports wheel.002': continue
        group = wheel
        transform = wheel_transform
        mat = black
    else:
        # Dense decorative grille layers have a solid underlying mesh.
        if o.name in {'Plane.071','Text'}: continue
        group = glass if o.name in glass_names else body
        transform = body_transform
        mat = pane if group is glass else paint if o.name in paint_names else white if o.name in {'Plane.009','Plane.056'} else red if o.name in {'Plane.027','Plane.028','Plane.029','Plane.030'} else metal if o.name.startswith('Circle') else black
    mesh = bpy.data.meshes.new_from_object(o.evaluated_get(graph), depsgraph=graph)
    mesh.transform(transform @ o.matrix_world)
    if group is not wheel:
        mesh.materials.clear()
        mesh.materials.append(mat)
        for p in mesh.polygons: p.material_index = 0
    group.append(make('part', mesh))
for o in source: bpy.data.objects.remove(o, do_unlink=True)
car = merge(body, 'body')
windows = merge(glass, 'glass')
wheel_obj = merge(wheel, 'wheel_FR')
reduce(car, 80000)
reduce(wheel_obj, 12000)
for axle, y in [('F', 2.827/2), ('R', -2.827/2)]:
    for side, x in [('R', .84), ('L', -.84)]:
        name = 'wheel_' + axle + side
        (wheel_obj if name == 'wheel_FR' else make(name)).location = (x,y,.38)

def copy(obj, name): return make(name, obj.data.copy())
far = merge([copy(car,'far_body'),copy(windows,'far_glass')], 'distant')
reduce(far, 9000)
shadow = copy(far,'shadow')
reduce(shadow, 1500)
far_wheel = copy(wheel_obj, 'distant_wheel')
reduce(far_wheel, 1500)
# Existing game cabin supplies instruments, steering wheel and animated controls.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in bpy.context.selected_objects:
    if not obj.parent: obj.location.y -= .10
for name, pos in {'driver_eye':(-.37,-.35,1.14),'driver_hip':(-.37,-.50,.38),'bonnet_eye':(0,.82,1.08),'lamp':(.7,1.95,.7),'exhaust_0':(-.7,-2.35,.28),'exhaust_1':(.7,-2.35,.28)}.items():
    make(name).location = pos
for obj in bpy.context.scene.objects:
    if obj.type == 'MESH' and not obj.data.uv_layers: obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)
