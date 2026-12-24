"""Convert Lexyc16's CC BY 4.0 Honda NSX to an Arraona driving rig.

blender -b --factory-startup --disable-autoexec -P tools/blender/driving/japan/driving-honda-nsx.py
Source: https://sketchfab.com/3d-models/1cc15628a00a4739a6b6c01128927c8d
Download: Objaverse https://huggingface.co/datasets/allenai/objaverse
"""
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/honda-nsx'
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath=str(ROOT/'data/cache/japon-nsx.glb'))
ctx = bpy.context
ctx.view_layer.update()
source = [o for o in ctx.scene.objects if o.type == 'MESH']
graph = ctx.evaluated_depsgraph_get()
paint = bpy.data.materials['Material.003']
paint.name = 'paint'
pane = bpy.data.materials['Material.004']
pane.name = 'glass'

def make(name, data=None):
    obj = bpy.data.objects.new(name, data)
    ctx.scene.collection.objects.link(obj)
    return obj

def activate(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    ctx.view_layer.objects.active = obj

def merge(parts, name):
    activate(parts[0])
    for obj in parts: obj.select_set(True)
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]

def copy(obj, name):
    return make(name, obj.data.copy())

def reduce(obj, target):
    activate(obj)
    count = sum(len(p.vertices)-2 for p in obj.data.polygons)
    if count > target:
        mod = obj.modifiers.new('Distance', 'DECIMATE')
        mod.ratio = target / count
        bpy.ops.object.modifier_apply(modifier=mod.name)

# Axles: y=-1.75 and y=-.03, wheel centre z=.72 in the source.
# Source -X becomes the game's right side; source -Y becomes the front.
body_matrix = Matrix.Translation((0,0,.33)) @ Matrix.Diagonal((-1.5,-1.5,1.5,1)) @ Matrix.Translation((0,.89,-.72))
wheel_matrix = Matrix.Diagonal((-1.5,-1.5,1.5,1)) @ Matrix.Translation((.53,1.75,-.72))
# The game's wheel shader uses the base colour, not the source's baked tyre map.
tyre = bpy.data.materials['Material.011']
tyre.name = 'nsx_tyre'
rubber = tyre.node_tree.nodes.get('Principled BSDF').inputs
for link in list(rubber['Base Color'].links): tyre.node_tree.links.remove(link)
rubber['Base Color'].default_value = (.013,.014,.015,1)
rubber['Metallic'].default_value = 0
rubber['Roughness'].default_value = .78
wheel_names = {'Object_17','Object_18','Object_19','Object_20','Object_41','Object_42','Object_43','Object_44','Object_46','Object_47','Object_48','Object_49','Object_51','Object_52','Object_53','Object_54'}
front_right = {'Object_51','Object_52','Object_53','Object_54'}
body, windows, wheel = [], [], []
for obj in source:
    if obj.name in wheel_names and obj.name not in front_right: continue
    rolling = obj.name in front_right
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
    if not mesh.polygons: continue
    mesh.transform((wheel_matrix if rolling else body_matrix) @ obj.matrix_world)
    glass = obj.name == 'Object_5'
    (wheel if rolling else windows if glass else body).append(make('part', mesh))
for obj in list(bpy.data.objects):
    if not obj.name.startswith('part'): bpy.data.objects.remove(obj, do_unlink=True)
car = merge(body, 'body')
glass = merge(windows, 'glass')
wheel = merge(wheel, 'wheel_FR')
ctx.view_layer.update()
centre = sum((Vector(v) for v in wheel.bound_box), Vector()) / 8
wheel.data.transform(Matrix.Scale(.66 / wheel.dimensions.z, 4) @ Matrix.Translation(-centre))
reduce(wheel, 12000)
for axle, y in [('F',1.29),('R',-1.29)]:
    for side, x in [('R',.795),('L',-.795)]:
        name = 'wheel_'+axle+side
        (wheel if name == 'wheel_FR' else make(name)).location = (x,y,.33)
far = merge([copy(car,'shell_lod'),copy(glass,'pane_lod')], 'distant')
reduce(far, 9000)
shadow = copy(far,'shadow')
reduce(shadow, 1600)
far_wheel = copy(wheel,'distant_wheel')
reduce(far_wheel, 1700)
# Existing game cockpit supplies the animated controls and instruments.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in ctx.selected_objects:
    if not obj.parent: obj.location.y += .16
# Discard the donor car's roof and exterior trim, which protrude through the NSX.
cabin = bpy.data.objects['interior']
bm = bmesh.new()
bm.from_mesh(cabin.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if
    cabin.data.materials[f.material_index].name == 'headliner' or
    (cabin.data.materials[f.material_index].name in ('trim', 'carpet', 'dash') and
     (f.calc_center_median().y < -1.05 or f.calc_center_median().y > .65 or
      abs(f.calc_center_median().x) > .73 or f.calc_center_median().z > 1.0))], context='FACES')
bm.to_mesh(cabin.data)
bm.free()
for name, pos in {'driver_eye':(-.37,-.24,.98),'driver_hip':(-.37,-.29,.29),'bonnet_eye':(0,.82,.92),'lamp':(.69,1.92,.60),'exhaust_0':(-.65,-2,.22),'exhaust_1':(.65,-2,.22)}.items():
    make(name).location = pos
for obj in ctx.scene.objects:
    if obj.type == 'MESH' and not obj.data.uv_layers: obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)

# A side view rendered from the model itself.
for obj in ctx.scene.objects:
    if obj.name in ('distant','shadow','distant_wheel') or obj.name.startswith('wheel_'):
        obj.hide_render = True
for y in (1.29,-1.29):
    for x in (.795,-.795):
        obj = copy(wheel,'thumbnail_wheel')
        obj.location = (x,y,.33)
        obj.hide_render = False
scene = ctx.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = 16
scene.render.resolution_x = 900
scene.render.resolution_y = 450
scene.render.resolution_percentage = 100
scene.render.film_transparent = True
scene.world = bpy.data.worlds.new('thumbnail_world')
scene.world.color = (.35,.35,.35)
cam_data = bpy.data.cameras.new('thumbnail_camera')
cam = make('thumbnail_camera',cam_data)
cam.location = (8,0,1.1)
cam.rotation_euler = (1.5708,0,1.5708)
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 5.5
scene.camera = cam
light_data = bpy.data.lights.new('thumbnail_light','AREA')
light_data.energy = 1200
light_data.shape = 'DISK'
light_data.size = 7
light = make('thumbnail_light',light_data)
light.location = (4,0,7)
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = str(OUT/'side.png')
bpy.ops.render.render(write_still=True)
