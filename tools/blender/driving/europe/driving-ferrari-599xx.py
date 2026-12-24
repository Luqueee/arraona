"""Convert Seatla Morake's CC0 Ferrari 599XX Evolution to the driving rig.

blender -b --factory-startup --disable-autoexec data/cache/seatla-ferrari-599xx.blend -P tools/blender/driving/europe/driving-ferrari-599xx.py
Body: https://www.blenderkit.com/asset-gallery-detail/2624e146-d2a2-4b8d-9a8f-af464bdf4be6/
Wheels: https://www.blendkit.com/asset-gallery-detail/a169eb32-117d-4d53-9215-ff39983d9335/
The Ferrari's separately sourced BlenderKit tyres are deliberately excluded.
"""
from pathlib import Path
import base64
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/ferrari-599xx'
OUT.mkdir(parents=True, exist_ok=True)
ctx = bpy.context
source = [o for o in ctx.scene.objects if o.type == 'MESH']
for obj in source:
    for mod in obj.modifiers:
        if mod.type == 'SUBSURF':
            mod.levels = int(len(obj.data.polygons) < 1500 and not any(m.type == 'WIREFRAME' for m in obj.modifiers))
graph = ctx.evaluated_depsgraph_get()

def material(name, color, rough=.5, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF'].inputs
    p['Base Color'].default_value = (*color, 1)
    p['Roughness'].default_value = rough
    p['Metallic'].default_value = metal
    m.diffuse_color = (*color, 1)
    return m

paint = material('paint', (.64,.025,.018), .27, .35)
carbon = material('ferrari_carbon', (.025,.027,.03), .38, .25)
black = material('ferrari_black', (.008,.009,.011), .75)
metal = material('ferrari_metal', (.48,.5,.53), .26, .8)
red = material('lamp_tail', (.65,.012,.008), .25)
light = material('lamp_head', (.9,.94,1), .2)
pane = material('glass', (.09,.13,.16), .17, .15)

def mapped(name):
    if name == 'Carbon Fibre Body': return paint
    if name == 'Brake lights': return red
    if name == 'Headlight Bulbs': return light
    if name in ('Steel', 'Fasteners'): return metal
    if name in ('Jet Black', 'Rubber'): return black
    return carbon

def make(name, mesh=None):
    o = bpy.data.objects.new(name, mesh)
    ctx.scene.collection.objects.link(o)
    return o

def activate(o):
    bpy.ops.object.select_all(action='DESELECT')
    ctx.view_layer.objects.active = o
    o.select_set(True)

def merge(parts, name):
    activate(parts[0])
    for obj in parts: obj.select_set(True)
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]

def reduce(obj, target):
    faces = sum(len(f.vertices)-2 for f in obj.data.polygons)
    if faces <= target: return
    activate(obj)
    mod = obj.modifiers.new('Distance', 'DECIMATE')
    mod.ratio = target / faces
    bpy.ops.object.modifier_apply(modifier=mod.name)

body, windows = [], []
# Donor front is -Y. Reverse both horizontal axes and center the axle midpoint.
transform = Matrix.Diagonal((-1, -1, 1, 1)) @ Matrix.Translation((0,.008,0))
for obj in source:
    if obj.name.startswith('mycar-wheel') or any(m.type == 'WIREFRAME' for m in obj.modifiers):
        continue
    mesh = bpy.data.meshes.new_from_object(obj.evaluated_get(graph), depsgraph=graph)
    if not mesh.polygons: continue
    mesh.transform(transform @ obj.matrix_world)
    is_window = any(m and m.name.strip() == 'Dark Windshield' for m in mesh.materials)
    for i, mat in enumerate(mesh.materials): mesh.materials[i] = pane if is_window else mapped(mat.name if mat else '')
    if not mesh.materials: mesh.materials.append(carbon)
    (windows if is_window else body).append(make('part', mesh))
for obj in list(bpy.data.objects):
    if not obj.name.startswith('part'): bpy.data.objects.remove(obj, do_unlink=True)
car = merge(body, 'body')
reduce(car, 110000)
glass = merge(windows, 'glass')

def copy_mesh(obj, name): return make(name, obj.data.copy())
far = merge([copy_mesh(car, 'shell_lod'), copy_mesh(glass, 'glass_lod')], 'distant')
for i, m in enumerate(far.data.materials):
    if m == pane: far.data.materials[i] = carbon
reduce(far, 9000)
shadow = copy_mesh(far, 'shadow')
shadow.data.materials.clear()
shadow.data.materials.append(black)
reduce(shadow, 1600)

# AMG wheel is another original CC0 Seatla Morake asset. Its mesh is already rigged.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'public/race-cars/mercedes-amg-gt3/car.glb'))
imported = list(ctx.selected_objects)
wheel = next(o for o in imported if o.name.startswith('wheel_FR'))
wheel.name = 'ferrari_wheel_source'
wheel.data.transform(Matrix.Scale(.37/.33, 4))
for obj in imported:
    if obj != wheel: bpy.data.objects.remove(obj, do_unlink=True)
wheel.name = 'wheel_FR'
for axle, y in [('F',1.337), ('R',-1.337)]:
    for side, x in [('R',.82), ('L',-.82)]:
        name = 'wheel_'+axle+side
        (wheel if name == 'wheel_FR' else make(name)).location = (x,y,.37)
far_wheel = copy_mesh(wheel, 'distant_wheel')
reduce(far_wheel, 1700)

# The shared driving cabin supplies the dashboard, instruments and moving controls.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in ctx.selected_objects:
    if not obj.parent: obj.location.y -= .10
for name, pos in {'driver_eye':(-.37,-.5,1.08),'driver_hip':(-.37,-.55,.32),'bonnet_eye':(0,.82,1.03),'lamp':(.69,1.95,.60),'exhaust_0':(-.61,-2.02,.29),'exhaust_1':(.61,-2.02,.29)}.items():
    make(name).location = pos
for obj in ctx.scene.objects:
    if obj.type == 'MESH' and not obj.data.uv_layers: obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)

# Render a true side-view of the exported geometry for the catalogue.
for obj in list(ctx.scene.objects):
    if obj.name in ('distant', 'distant_wheel', 'shadow') or obj.name.startswith(('interior','needle_', 'pedal_', 'steering_', 'gear_')):
        obj.hide_render = True
for axle, y in [('F',1.337), ('R',-1.337)]:
    for side, x in [('R',.82), ('L',-.82)]:
        if axle == 'F' and side == 'R': continue
        o = make('render_wheel', wheel.data)
        o.location = (x,y,.37)
cam_data = bpy.data.cameras.new('catalog_camera')
cam = make('catalog_camera', cam_data)
cam.location = (8,0,1.2)
cam.rotation_euler = (Vector((0,0,.65))-cam.location).to_track_quat('-Z','Y').to_euler()
cam_data.type = 'ORTHO'
cam_data.ortho_scale = 5.2
ctx.scene.camera = cam
ctx.scene.render.engine = 'BLENDER_WORKBENCH'
ctx.scene.display.shading.light = 'STUDIO'
ctx.scene.display.shading.color_type = 'MATERIAL'
ctx.scene.render.film_transparent = True
ctx.scene.render.resolution_x = 900
ctx.scene.render.resolution_y = 350
ctx.scene.render.resolution_percentage = 100
ctx.scene.render.image_settings.file_format = 'PNG'
png = OUT/'side.png'
ctx.scene.render.filepath = str(png)
bpy.ops.render.render(write_still=True)
data = base64.b64encode(png.read_bytes()).decode('ascii')
(OUT/'side.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 900 350"><image width="900" height="350" xlink:href="data:image/png;base64,'+data+'"/></svg>')
png.unlink()
