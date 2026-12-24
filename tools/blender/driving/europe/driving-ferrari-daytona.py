"""Seatla Morake's Ferrari Daytona SP3, CC0 1.0.
https://www.blendkit.com/asset-gallery-detail/631a6f95-fb33-4102-8053-14904c8d1b83/
Source: data/cache/ferrari-daytona-source.blend, asset version d26ba661-6530-4047-9bda-6d8843fa234d.
Run: blender -b --factory-startup --disable-autoexec data/cache/ferrari-daytona-source.blend --python-exit-code 1 -P tools/blender/driving/europe/driving-ferrari-daytona.py
Wheels use Seatla's CC0 AMG GT3 rig, not the source's unattributed mycar-wheel parts;
the cockpit is adapted from Arraona's RX-7 cabin.
"""
from pathlib import Path
from math import cos, sin, pi
import bpy, bmesh
from mathutils import Matrix

ROOT = Path(__file__).resolve().parents[4]
OUT = ROOT / 'public/race-cars/ferrari-daytona-sp3'
OUT.mkdir(parents=True, exist_ok=True)
ctx = bpy.context
source = [o for o in ctx.scene.objects if o.type == 'MESH' and not o.name.startswith(('mycar-', '12 cilindri logos'))]
for obj in source:
    for mod in obj.modifiers:
        if mod.type == 'SUBSURF': mod.levels = min(mod.levels, 1)
graph = ctx.evaluated_depsgraph_get()

def mat(name, color, rough=.4, metallic=0):
    m = bpy.data.materials.new(name); m.diffuse_color = (*color, 1); m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF'); p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metallic
    return m
paint = mat('paint', (.48,.014,.012), .28, .3)
black = mat('daytona_black', (.018,.02,.025), .44, .1)
metal = mat('daytona_metal', (.3,.32,.34), .28, .8)
glassmat = mat('glass', (.08,.13,.16), .16, .15)
red = mat('daytona_lamp', (.65,.012,.008), .25)
white = mat('daytona_headlight', (.85,.86,.8), .25)
def make(name, data=None):
    obj = bpy.data.objects.new(name, data); ctx.scene.collection.objects.link(obj); return obj
def activate(o):
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); ctx.view_layer.objects.active = o
def merge(parts, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in parts: o.select_set(True)
    ctx.view_layer.objects.active = parts[0]; bpy.ops.object.join(); parts[0].name = name; return parts[0]
def reduce(obj, target):
    if len(obj.data.polygons) > target:
        activate(obj); m = obj.modifiers.new('decimate','DECIMATE'); m.ratio = target / len(obj.data.polygons); bpy.ops.object.modifier_apply(modifier=m.name)
def copy(obj, name): return make(name, obj.data.copy())
# Source axles y=-1.21/+1.47; reverse X and Y (a rotation, preserving winding).
transform = Matrix.Diagonal((-1,-1,1,1)) @ Matrix.Translation((0,-.13,0))
body, windows = [], []
for obj in source:
    ev = obj.evaluated_get(graph); mesh = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=graph)
    mesh.transform(transform @ obj.matrix_world)
    old = [m.name if m else '' for m in mesh.materials]
    mesh.materials.clear()
    for n in old:
        m = glassmat if n == 'Windows and glass' else paint if n in ('Dark Body.001','Carbon Fibre Body') else red if 'Tail Lights' in n else white if 'Headlights emission' in n else metal if 'Metal' in n or 'Exhaust' in n else black
        mesh.materials.append(m)
    if not old: mesh.materials.append(black)
    obj2 = make('part', mesh)
    (windows if 'Windows and glass' in old else body).append(obj2)
for obj in list(bpy.data.objects):
    if not obj.name.startswith('part'): bpy.data.objects.remove(obj, do_unlink=True)
car = merge(body,'body'); glass = merge(windows,'glass')
far = merge([copy(car,'shell_lod'),copy(glass,'pane_lod')], 'distant'); reduce(far, 9000)
shadow = copy(far,'shadow'); reduce(shadow, 1600)
# The original donor wheels have undisclosed provenance. Import the credited CC0 AMG wheel.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'public/race-cars/mercedes-amg-gt3/car.glb'))
wheel = bpy.data.objects['wheel_FR']; wheel.data = wheel.data.copy(); wheel.location = (0,0,0)
for obj in list(ctx.selected_objects):
    if obj != wheel: bpy.data.objects.remove(obj, do_unlink=True)
# Keep all decorative parts inside the tread; a 96-sided tread supports the car at every angle.
radius = .37
maxr = max((v.co.y*v.co.y + v.co.z*v.co.z)**.5 for v in wheel.data.vertices)
wheel.data.transform(Matrix.Scale(radius*.98/maxr, 4))
verts=[]; faces=[]
for x in (-.12,.12):
    for i in range(96):
        a=2*pi*i/96; verts.append((x, radius*cos(a), radius*sin(a)))
for i in range(96):
    j=(i+1)%96; faces.append((i,j,96+j,96+i))
mesh=bpy.data.meshes.new('round_tread'); mesh.from_pydata(verts,[],faces); mesh.update(); mesh.materials.append(black)
tread=make('round_tread',mesh); wheel=merge([wheel,tread],'wheel_FR')
for axle, y in [('F',1.34),('R',-1.34)]:
    for side, x in [('R',.875),('L',-.875)]:
        name='wheel_'+axle+side
        (wheel if name=='wheel_FR' else make(name)).location=(x,y,radius)
far_wheel=copy(wheel,'distant_wheel')
# Cabin donor contains the animated wheel, pedals and gauges.
bpy.ops.import_scene.gltf(filepath=str(ROOT/'assets/vehicles/interiors/rx7_cabin.glb'))
for obj in ctx.selected_objects:
    if not obj.parent: obj.location.y -= .05
cabin=bpy.data.objects['interior']; bm=bmesh.new(); bm.from_mesh(cabin.data)
bmesh.ops.delete(bm,geom=[f for f in bm.faces if (abs(f.calc_center_median().x) > .73 or f.calc_center_median().z > 1.0)],context='FACES')
bm.to_mesh(cabin.data); bm.free()
for name,pos in {'driver_eye':(-.37,-.20,1.02),'driver_hip':(-.37,-.26,.27),'bonnet_eye':(0,.82,.92),'lamp':(.75,2,.52),'exhaust_0':(-.25,-2.14,.55),'exhaust_1':(.25,-2.14,.55)}.items(): make(name).location=pos
for obj in ctx.scene.objects:
    if obj.type=='MESH' and not obj.data.uv_layers: obj.data.uv_layers.new()
bpy.ops.export_scene.gltf(filepath=str(OUT/'car.glb'), export_format='GLB', export_animations=False, export_cameras=False, export_lights=False)
for obj in ctx.scene.objects:
    if obj.name in ('distant','shadow','distant_wheel') or obj.name.startswith('wheel_'): obj.hide_render=True
for y in (1.34,-1.34):
    for x in (.875,-.875):
        o=copy(wheel,'thumbnail_wheel'); o.location=(x,y,radius); o.hide_render=False
scene=ctx.scene; scene.render.engine='CYCLES'; scene.cycles.samples=16
scene.render.resolution_x=900; scene.render.resolution_y=450; scene.render.resolution_percentage=100; scene.render.film_transparent=True
scene.world=bpy.data.worlds.new('thumbnail_world'); scene.world.color=(.35,.35,.35)
camera=bpy.data.cameras.new('thumbnail_camera'); obj=make('thumbnail_camera',camera); obj.location=(8,0,1.1); obj.rotation_euler=(pi/2,0,pi/2); camera.type='ORTHO'; camera.ortho_scale=5.6; scene.camera=obj
light=bpy.data.lights.new('thumbnail_light','AREA'); light.energy=1200; light.shape='DISK'; light.size=7; obj=make('thumbnail_light',light); obj.location=(4,0,7)
scene.render.image_settings.file_format='PNG'; scene.render.filepath=str(ROOT/'data/cache/ferrari-daytona-side.png'); bpy.ops.render.render(write_still=True)
