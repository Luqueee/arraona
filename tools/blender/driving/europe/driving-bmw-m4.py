"""Convert Seatla Morake's BMW M4 Competition Modified (CC0 1.0).
Source: https://www.blenderkit.com/asset-gallery-detail/7bfdea2a-0f40-4f82-80bf-e6e0ac12e8e9/
Run Blender with --factory-startup --disable-autoexec /tmp/circuito-m4.blend -P this script.
The original tyres have unspecified authorship and are excluded. Wheels are from
Seatla Morake's CC0 AMG GT3: https://www.blendkit.com/asset-gallery-detail/a169eb32-117d-4d53-9215-ff39983d9335/
The game's RX-7 cabin provides controls; it is not the original M4 interior.
"""
from pathlib import Path
import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/bmw-m4-modified'
OUT.mkdir(parents=True, exist_ok=True)
ctx = bpy.context
source = [o for o in ctx.scene.objects if o.type == 'MESH']
for o in source:
    for mod in o.modifiers:
        if mod.type == 'SUBSURF':
            mod.levels = min(mod.levels, 1)
graph = ctx.evaluated_depsgraph_get()

def material(name, color, rough=.5, metal=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    return m
paint = material('paint', (.16,.23,.32), .25, .48)
black = material('m4_dark', (.015,.019,.023), .53, .15)
metal = material('m4_metal', (.35,.37,.40), .27, .8)
red = material('lamp_tail', (.65,.012,.02), .25)
white = material('lamp_head', (.88,.92,1), .2)
pane = material('glass', (.075,.10,.13), .17, .15)

def make(name, mesh=None):
    o = bpy.data.objects.new(name, mesh)
    ctx.scene.collection.objects.link(o)
    return o

def merge(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    ctx.view_layer.objects.active = parts[0]
    bpy.ops.object.join()
    parts[0].name = name
    return parts[0]

def reduce(o, count):
    tris = sum(len(p.vertices)-2 for p in o.data.polygons)
    if tris <= count: return
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    ctx.view_layer.objects.active = o
    mod = o.modifiers.new('Simplify', 'DECIMATE')
    mod.ratio = count / tris
    bpy.ops.object.modifier_apply(modifier=mod.name)

# Axles in source coordinates: -1.5385 and +1.3225; source front is -Y.
transform = Matrix.Diagonal((-1, -1, 1, 1)) @ Matrix.Translation((0, .108, .002))
parts, windows = [], []
for o in source:
    if o.name.startswith('mycar-wheel'): continue
    if any(mod.type == 'WIREFRAME' for mod in o.modifiers): continue
    mesh = bpy.data.meshes.new_from_object(o.evaluated_get(graph), depsgraph=graph)
    if not mesh.polygons: continue
    mesh.transform(transform @ o.matrix_world)
    for i, mat in enumerate(mesh.materials):
        n = mat.name.lower()
        mesh.materials[i] = (pane if o.name in {'Plane.044', 'Plane.045', 'Plane.010'} else
                             red if 'tail light' in n or 'inner red' in n else
                             white if 'headlight' in n else
                             pane if 'glass' in n else
                             paint if 'dark body' in n else
                             metal if 'silver metal' in n else black)
    if not mesh.materials: mesh.materials.append(black)
    (windows if o.name in {'Plane.044', 'Plane.045', 'Plane.010'} else parts).append(make('m4_part', mesh))
for o in list(ctx.scene.objects):
    if not o.name.startswith('m4_part'): bpy.data.objects.remove(o, do_unlink=True)
car = merge(parts, 'body')
glass = merge(windows, 'glass')
reduce(car, 110000)
# Import the already converted donor wheel. Its tyre is CC0 and its local axis is X.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'public/race-cars/mercedes-amg-gt3/car.glb'))
imported = list(ctx.selected_objects)
donor = next(o for o in imported if o.name == 'wheel_FR' and o.type == 'MESH')
wheel = make('m4_wheel', donor.data.copy())
for o in imported: bpy.data.objects.remove(o, do_unlink=True)
wheel.name = 'wheel_FR'
# Uniform YZ scaling keeps the wheel circular (source radius .33 -> .378).
wheel.data.transform(Matrix.Translation((.03045, -.0016, -.00195)) @ Matrix.Diagonal((.90, .378/.33, .378/.33, 1)))
for axle, y in [('F', 1.4305), ('R', -1.4305)]:
    for side, x in [('R', .813), ('L', -.813)]:
        name = 'wheel_'+axle+side
        (wheel if name == 'wheel_FR' else make(name)).location = (x,y,.378)

def duplicate(o, name): return make(name, o.data.copy())
far = merge([duplicate(car, 'far_body'), duplicate(glass, 'far_glass')], 'distant')
reduce(far, 9000)
shadow = duplicate(far, 'shadow')
reduce(shadow, 1500)
far_wheel = duplicate(wheel, 'distant_wheel')
reduce(far_wheel, 1500)
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in ctx.selected_objects:
    if not obj.parent: obj.location.y -= .10
for name, pos in {'driver_eye':(-.37,-.35,1.14),'driver_hip':(-.37,-.50,.38),'bonnet_eye':(0,.82,1.08),'lamp':(.7,1.95,.7),'exhaust_0':(-.7,-2.35,.28),'exhaust_1':(.7,-2.35,.28)}.items():
    make(name).location = pos
for o in ctx.scene.objects:
    if o.type == 'MESH':
        o.data.validate()
        if not o.data.uv_layers: o.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)
# Orthographic side view of the same original model for the selector.
for o in ctx.scene.objects:
    if o.name in {'distant','distant_wheel','shadow'}: o.hide_render = True
for axle, y in [('F', 1.4305), ('R', -1.4305)]:
    w = duplicate(wheel, 'preview_wheel')
    w.location = (.813,y,.378)
ctx.scene.render.engine = 'CYCLES'
ctx.scene.cycles.samples = 24
ctx.scene.render.resolution_x = 900
ctx.scene.render.resolution_y = 500
ctx.scene.render.resolution_percentage = 100
ctx.scene.render.image_settings.file_format = 'PNG'
ctx.scene.render.film_transparent = True
ctx.scene.world = bpy.data.worlds.new('Preview world')
ctx.scene.world.color = (.35,.35,.35)
bpy.ops.object.light_add(type='AREA', location=(4,0,6))
light = ctx.object
light.data.energy = 1200
light.data.shape = 'DISK'
light.data.size = 7
light.rotation_euler = (Vector((0,0,.5))-light.location).to_track_quat('-Z','Y').to_euler()
bpy.ops.object.camera_add(location=(8,0,1.2))
cam = ctx.object
cam.rotation_euler = (Vector((0,0,.65))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.type = 'ORTHO'
cam.data.ortho_scale = 5.7
ctx.scene.camera = cam
ctx.scene.render.filepath = '/tmp/circuito-m4-side.png'
bpy.ops.render.render(write_still=True)
