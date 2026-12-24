"""Convert Seatla Morake's CC0 Mazda 787B into an Arraona driving rig.

blender -b --factory-startup --disable-autoexec data/cache/japon-787b.blend -P tools/blender/driving/japan/driving-mazda-787b.py
Source: https://www.blenderkit.com/asset-gallery-detail/adade96d-3171-4f16-b85d-ac9235ad810c/
"""
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/mazda-787b'
ctx = bpy.context
source = [o for o in ctx.scene.objects if o.type == 'MESH']
for obj in source:
    for mod in obj.modifiers:
        if mod.type == 'SUBSURF':
            mod.levels = int(len(obj.data.polygons) < 1500)
graph = ctx.evaluated_depsgraph_get()

def finish(name, color, rough=.5, metal=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    p = mat.node_tree.nodes['Principled BSDF'].inputs
    p['Base Color'].default_value = (*color, 1)
    p['Roughness'].default_value = rough
    p['Metallic'].default_value = metal
    return mat

paint = finish('paint', (.88, .29, .035), .28, .2)
black = finish('787b_black', (.012, .015, .016), .6)
carbon = finish('787b_carbon', (.025, .029, .028), .48, .2)
metal = finish('787b_metal', (.35, .37, .36), .3, .75)
red = finish('787b_rear_lamp', (.6, .015, .01), .25)
pane = finish('glass', (.10, .15, .16), .17, .15)

def material(name):
    if name == 'Car paint with scratch': return paint
    if name == 'Glass': return pane
    if 'rear lights' in name: return red
    if any(s in name for s in ('metal', 'Metal', 'Iron', 'Steel', 'steel', 'Brake')): return metal
    if 'Carbon' in name: return carbon
    return black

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
    for part in parts: part.select_set(True)
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]

def reduce(obj, target):
    activate(obj)
    triangles = sum(len(p.vertices)-2 for p in obj.data.polygons)
    if triangles > target:
        mod = obj.modifiers.new('Distance', 'DECIMATE')
        mod.ratio = target / triangles
        bpy.ops.object.modifier_apply(modifier=mod.name)

def copy(obj, name):
    return make(name, obj.data.copy())

# Source front axle is at y=-1.60, rear at y=1.20. Blender's +Y is forward.
body_matrix = Matrix.Diagonal((-1, -2.66/2.80, 1, 1)) @ Matrix.Translation((0, .20, 0))
wheel_matrix = Matrix.Diagonal((-1, -1, 1, 1)) @ Matrix.Translation((-.835, 1.60, -.325))
body, windows, wheel = [], [], []
front_wheel = {'Circle.012','Circle.013','Circle.014','Circle.015','Circle.016','Circle.017','Circle.018','Circle.019'}
rear_wheel = {'Circle.004','Circle.005','Circle.006','Circle.007','Circle.008','Circle.009'}
for obj in source:
    if obj.name in rear_wheel: continue
    rolling = obj.name in front_wheel
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
    if not mesh.polygons: continue
    mesh.transform(obj.matrix_world)
    if rolling:
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.x < 0], context='VERTS')
        bm.to_mesh(mesh)
        bm.free()
        mesh.transform(wheel_matrix)
    else:
        mesh.transform(body_matrix)
    is_glass = any(m and m.name == 'Glass' for m in mesh.materials)
    for i, mat in enumerate(mesh.materials):
        mesh.materials[i] = material(mat.name) if mat else black
    if not mesh.materials: mesh.materials.append(black)
    (wheel if rolling else windows if is_glass else body).append(make('part', mesh))
for obj in list(bpy.data.objects):
    if not obj.name.startswith('part'): bpy.data.objects.remove(obj, do_unlink=True)
# Decimating the joined, non-manifold donor shell destroys its body panels.
car = merge(body, 'body')
glass = merge(windows, 'glass')
wheel = merge(wheel, 'wheel_FR')
reduce(wheel, 12000)
for axle, y in [('F', 1.33), ('R', -1.33)]:
    for side, x in [('R', .835), ('L', -.835)]:
        name = 'wheel_'+axle+side
        (wheel if name == 'wheel_FR' else make(name)).location = (x, y, .33)
far = merge([copy(car, 'shell_lod'), copy(glass, 'glass_lod')], 'distant')
reduce(far, 9000)
shadow = copy(far, 'shadow')
shadow.data.materials.clear()
shadow.data.materials.append(black)
reduce(shadow, 1600)
far_wheel = copy(wheel, 'distant_wheel')
reduce(far_wheel, 1700)
# Existing game cockpit provides the animated steering wheel, gauges and pedals.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in ctx.selected_objects:
    if not obj.parent:
        # The Group C canopy is ahead of the axle midpoint, unlike the RX-7.
        obj.location.y += .52
        obj.location.z -= .12
        if obj.name != 'interior':
            obj.location.x *= .65
cabin = bpy.data.objects['interior']
bm = bmesh.new()
bm.from_mesh(cabin.data)
bmesh.ops.delete(bm, geom=[f for f in bm.faces if
    cabin.data.materials[f.material_index].name == 'headliner' or
    (cabin.data.materials[f.material_index].name in ('trim', 'carpet', 'dash') and
     (f.calc_center_median().y < -1.05 or f.calc_center_median().y > .65 or
      abs(f.calc_center_median().x) > .73 or f.calc_center_median().z > 1.0))], context='FACES')
for v in bm.verts:
    v.co.x *= .65
    if v.co.z > .8: v.co.z = .8 + .25*(v.co.z-.8)
bm.to_mesh(cabin.data)
bm.free()
for name, pos in {'driver_eye':(-.24,.17,.87),'driver_hip':(-.24,.12,.16),'bonnet_eye':(0,.82,.9),'lamp':(.75,2.0,.4),'exhaust_0':(-.85,-.45,.2),'exhaust_1':(.85,-.45,.2)}.items():
    make(name).location = pos
for obj in ctx.scene.objects:
    if obj.type == 'MESH' and not obj.data.uv_layers:
        obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)

# Render an actual side view of the authored mesh, not a generic silhouette.
for obj in ctx.scene.objects:
    if obj.name in ('distant', 'shadow', 'distant_wheel') or obj.name.startswith('wheel_'):
        obj.hide_render = True
# Duplicate the source front wheel at the four visible axle positions for the thumbnail.
for y in (1.33, -1.33):
    for x in (.835, -.835):
        obj = copy(wheel, 'thumbnail_wheel')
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
cam = make('thumbnail_camera', cam_data)
cam.location = (8,0,1.1)
cam.rotation_euler = (1.5708,0,1.5708)
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 5.6
scene.camera = cam
light_data = bpy.data.lights.new('thumbnail_light', 'AREA')
light_data.energy = 1200
light_data.shape = 'DISK'
light_data.size = 7
light = make('thumbnail_light', light_data)
light.location = (4,0,7)
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = str(OUT/'side.png')
bpy.ops.render.render(write_still=True)
