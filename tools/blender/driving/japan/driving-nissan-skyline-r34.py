"""Convert Lexyc16's CC BY 4.0 Nissan Skyline R34 to an Arraona driving rig.

blender -b --factory-startup --disable-autoexec -P tools/blender/driving/japan/driving-nissan-skyline-r34.py
Source: https://sketchfab.com/3d-models/ff8fb2251dfa4bb9979e7022c5a6666c
Download: Objaverse https://huggingface.co/datasets/allenai/objaverse
"""
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/nissan-skyline-r34'
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath=str(ROOT/'data/cache/japon-r34.glb'))
ctx = bpy.context
ctx.view_layer.update()
source = [o for o in ctx.scene.objects if o.type == 'MESH']
graph = ctx.evaluated_depsgraph_get()
paint = bpy.data.materials['Material.001']
paint.name = 'paint'
pane = bpy.data.materials['Material.006']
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

# Axles at y=-1.73 and .17, wheel centre z=.505 in source coordinates.
body_matrix = Matrix.Translation((0,0,.32)) @ Matrix.Diagonal((-1.35,-1.35,1.35,1)) @ Matrix.Translation((-1.77,.78,-.505))
wheel_matrix = Matrix.Diagonal((-1.35,-1.35,1.35,1)) @ Matrix.Translation((-1.265,1.73,-.505))
wheel_names = {'Object_13','Object_14'}
body, windows, wheel = [], [], []
for obj in source:
    rolling = obj.name in wheel_names
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
    if not mesh.polygons: continue
    mesh.transform(obj.matrix_world)
    if rolling:
        # The source groups all four wheels by material; retain the front right.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.x > 1.77 or v.co.y > -.78], context='VERTS')
        bm.to_mesh(mesh)
        bm.free()
        mesh.transform(wheel_matrix)
    else:
        mesh.transform(body_matrix)
    glass = obj.name == 'Object_6'
    (wheel if rolling else windows if glass else body).append(make('part', mesh))
for obj in list(bpy.data.objects):
    if not obj.name.startswith('part'): bpy.data.objects.remove(obj, do_unlink=True)
car = merge(body, 'body')
glass = merge(windows, 'glass')
wheel = merge(wheel, 'wheel_FR')
reduce(wheel, 12000)
for axle, y in [('F',1.2825),('R',-1.2825)]:
    for side, x in [('R',.682),('L',-.682)]:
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
    if not obj.parent: obj.location.y -= .10
# Discard the donor car's roof and exterior trim, which protrude through the Skyline.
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
for name, pos in {'driver_eye':(-.37,-.50,.95),'driver_hip':(-.37,-.55,.32),'bonnet_eye':(0,.82,.92),'lamp':(.69,1.92,.60),'exhaust_0':(-.65,-2,.22),'exhaust_1':(.65,-2,.22)}.items():
    make(name).location = pos
for obj in ctx.scene.objects:
    if obj.type == 'MESH' and not obj.data.uv_layers: obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)

# A side view rendered from the model itself.
for obj in ctx.scene.objects:
    if obj.name in ('distant','shadow','distant_wheel') or obj.name.startswith('wheel_'):
        obj.hide_render = True
for y in (1.2825,-1.2825):
    for x in (.682,-.682):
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
