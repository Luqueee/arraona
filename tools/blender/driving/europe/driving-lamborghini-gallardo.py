"""Convert Artem P's Lamborghini Gallardo 2010 (CC BY 4.0).

Source: https://sketchfab.com/3d-models/lamborghini-gallardo-2010-ff0eb2242d0e42eb8b7034b4db639e56
The author credits third-party brake meshes and tyre texture with unverified licenses;
these are excluded, along with all original image textures. The body and rim remain.
Source GLB: https://huggingface.co/datasets/allenai/objaverse/resolve/main/glbs/000-074/ff0eb2242d0e42eb8b7034b4db639e56.glb
Download to /tmp/italia2-gallardo.glb, then:
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/blender/driving/europe/driving-lamborghini-gallardo.py
"""
from pathlib import Path
import bpy
import bmesh
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/lamborghini-gallardo-lp560'
OUT.mkdir(parents=True, exist_ok=True)
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.import_scene.gltf(filepath='/tmp/italia2-gallardo.glb')
ctx = bpy.context
ctx.view_layer.update()
graph = ctx.evaluated_depsgraph_get()
source = [o for o in ctx.scene.objects if o.type == 'MESH']
for m in bpy.data.materials:
    if m.name in ('paint', 'glass'): m.name = 'donor_' + m.name
 
def mat(name, rgb, rough=.5, metal=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = (*rgb,1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*rgb,1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    return m
paint = mat('paint', (.83,.25,.015), .25,.35)
black = mat('gallardo_black', (.012,.014,.017), .75)
rubber = mat('gallardo_tyre', (.012,.013,.014), .88)
metal = mat('gallardo_metal', (.25,.27,.3), .3,.75)
pane = mat('glass', (.16,.2,.24), .18,.1)
red = mat('lamp_tail', (.65,.012,.008), .25)
light = mat('lamp_head', (.85,.9,1), .2)

def material(name):
    n = name.lower().removeprefix('donor_')
    if n == 'paint': return paint
    if n == 'tire': return rubber
    if n in ('glass_red','light_glow_back'): return red
    if n in ('emission_1','glass_trans','glass_lens'): return light
    if n in ('glass','glass_engine'): return pane
    if any(v in n for v in ('chrome','rim','metal')): return metal
    return black

def make(name, data=None):
    o = bpy.data.objects.new(name, data)
    ctx.scene.collection.objects.link(o)
    return o

def merge(items, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in items: o.select_set(True)
    ctx.view_layer.objects.active = items[0]
    bpy.ops.object.join()
    items[0].name = name
    return items[0]

def reduce(o, target):
    tris = sum(len(p.vertices)-2 for p in o.data.polygons)
    if tris <= target: return
    bpy.ops.object.select_all(action='DESELECT')
    o.select_set(True)
    ctx.view_layer.objects.active = o
    mod = o.modifiers.new('LOD', 'DECIMATE')
    mod.ratio = target / tris
    bpy.ops.object.modifier_apply(modifier=mod.name)

def clone(o, name): return make(name, o.data.copy())

# Source front y=-1.683, rear y=2.2025; a single scale preserves round wheels.
s = 2.56 / 3.8855
body_matrix = Matrix.Diagonal((-s,-s,s,1)) @ Matrix.Translation((0,-.25975,0))
wheel_matrix = Matrix.Diagonal((-s,-s,s,1)) @ Matrix.Translation((1.1944,1.683,-.491))
wheel_objects = {'tire_l.002_tire_0','rim_l.002_Rim_0','bolts.001_Chrome_0','axis.002_Chrome_exhaust_inner_0','wheel_bull_logo.002_bull_logo_0'}
wheel_prefixes = ('tire_l','rim_l','bolts','axis','wheel_bull_logo','brake_disk','caliper')
body, windows, wheel, interior = [], [], [], []
steering_mesh = None
for o in source:
    rolling = o.name in wheel_objects
    if o.name.startswith(wheel_prefixes) and not rolling: continue
    mesh = bpy.data.meshes.new_from_object(o.evaluated_get(graph), preserve_all_data_layers=True, depsgraph=graph)
    if o.name == 'interior_interior_0':
        # The author's wheel is a set of disconnected islands inside the cabin mesh.
        # Select whole islands, not a spatial cut through neighbouring dashboard faces.
        bm = bmesh.new()
        bm.from_mesh(mesh)
        seen = set()
        steering_vertices = set()
        for vertex in bm.verts:
            if vertex in seen: continue
            group = set()
            pending = [vertex]
            seen.add(vertex)
            while pending:
                current = pending.pop()
                group.add(current)
                for edge in current.link_edges:
                    neighbour = edge.other_vert(current)
                    if neighbour not in seen:
                        seen.add(neighbour)
                        pending.append(neighbour)
            coords = [o.matrix_world @ v.co for v in group]
            if len(group) >= 20 and all(.23 < p.x < .76 and -1.0 < p.y < -.72 and .80 < p.z < 1.29 for p in coords):
                steering_vertices.update(group)
        if not steering_vertices:
            raise RuntimeError('Original steering wheel islands not found')
        wheel_bm = bm.copy()
        wheel_bm.verts.ensure_lookup_table()
        bm.verts.ensure_lookup_table()
        selected = {v.index for v in steering_vertices}
        bmesh.ops.delete(wheel_bm, geom=[v for v in wheel_bm.verts if v.index not in selected], context='VERTS')
        steering_mesh = bpy.data.meshes.new('steering_wheel_mesh')
        wheel_bm.to_mesh(steering_mesh)
        wheel_bm.free()
        bmesh.ops.delete(bm, geom=list(steering_vertices), context='VERTS')
        bm.to_mesh(mesh)
        bm.free()
        steering_mesh.transform(body_matrix @ o.matrix_world)
    mesh.transform((wheel_matrix if rolling else body_matrix) @ o.matrix_world)
    for i, m in enumerate(mesh.materials):
        if m: mesh.materials[i] = metal if o.name.startswith('rim_l') else material(m.name)
    if not mesh.uv_layers: mesh.uv_layers.new()
    obj = make('part', mesh)
    if rolling: wheel.append(obj)
    elif o.name.startswith('interior_'): interior.append(obj)
    elif o.name in ('f_window_glass_0','b_window_glass_0','s_fender_window_glass_0','s_door_window_glass_0','b_fender_window_glass_0'): windows.append(obj)
    else: body.append(obj)
for o in list(bpy.data.objects):
    if not o.name.startswith('part'): bpy.data.objects.remove(o, do_unlink=True)
car = merge(body, 'body')
merge(interior, 'interior')
windows = merge(windows, 'glass')
wheel = merge(wheel, 'wheel_FR')
reduce(wheel, 14000)
# Rotate around the original wheel centre, with no offset baked into its mesh.
steering_pivot = body_matrix @ Vector((.492, -.86, 1.044))
steering_mesh.transform(Matrix.Translation(-steering_pivot))
for i, m in enumerate(steering_mesh.materials):
    if m: steering_mesh.materials[i] = material(m.name)
if not steering_mesh.uv_layers: steering_mesh.uv_layers.new()
make('steering_wheel', steering_mesh).location = steering_pivot
for axle, y in [('F',1.28),('R',-1.28)]:
    for side, x in [('R',.809),('L',-.809)]:
        name = 'wheel_'+axle+side
        (wheel if name == 'wheel_FR' else make(name)).location = (x,y,.3235)
far = merge([clone(car,'body_lod'),clone(windows,'glass_lod')], 'distant')
reduce(far,9000)
shadow = clone(far,'shadow')
shadow.data.materials.clear()
shadow.data.materials.append(black)
reduce(shadow,1600)
far_wheel = clone(wheel,'distant_wheel')
reduce(far_wheel,5000)
for name, pos in {'driver_eye':(-.37,-.31,1.02), 'driver_hip':(-.37,-.36,.3), 'bonnet_eye':(0,.8,.93), 'lamp':(.65,1.94,.52), 'exhaust_0':(-.57,-1.98,.25), 'exhaust_1':(.57,-1.98,.25)}.items():
    make(name).location = pos
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)
for o in ctx.scene.objects:
    if o.name in ('distant','distant_wheel','shadow') or o.name.startswith('wheel_'): o.hide_render = True
for y in (1.28,-1.28):
    for x in (.809,-.809):
        o = clone(wheel,'thumbnail_wheel')
        o.location = (x,y,.3235)
cam_data = bpy.data.cameras.new('thumbnail_camera')
cam = make('thumbnail_camera',cam_data)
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
ctx.scene.render.filepath = '/tmp/italia2-gallardo-side.png'
bpy.ops.render.render(write_still=True)
