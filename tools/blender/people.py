"""The people one can play besides the protagonist. Builds public/models/character/<id>.glb.

  Blender --background --factory-startup --python tools/blender/people.py -- <stage>[,<stage>] [id ...]

Stages: dress, export, portrait; draft before them paints at half size, to judge shapes quickly. Each is saved under data/cache/character/people/<id>. Without ids, everybody.
"""
import os
import sys
import time

import bpy
import numpy as np
from mathutils import Vector

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools", "character"))

import fetch  # noqa: E402

fetch.ensure()

import clips  # noqa: E402
from appearance import hairdo  # noqa: E402
from appearance import hands as H  # noqa: E402
from appearance import meshes as M  # noqa: E402
import mh  # noqa: E402
import nuria  # noqa: E402
import people  # noqa: E402
from appearance import skin as K  # noqa: E402
from appearance import surfaces as S  # noqa: E402
from appearance import wardrobe as W  # noqa: E402


MODELS = os.path.join(ROOT, "public", "models", "character")
# Ankle to the big toe's joint of the protagonist.
FOOT = 0.1334


def folder(who):
    path = os.path.join(mh.CACHE, "people", who)
    os.makedirs(path, exist_ok=True)
    return path


def dress(who, pattern, nails):
    start = time.time()
    spec, seed = people.PEOPLE[who], 1000 + 97 * list(people.PEOPLE).index(who)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    S.BUILD = folder(who)
    h = people.human(who)
    look = spec["skin"]
    clothes = W.clothes(who, h, h.bones)
    # The body stands on its shoes, whatever the height of their soles.
    lift = -M.coords(clothes[0])[:, 2].min()
    for ob in clothes:
        M.set_coords(ob, M.coords(ob) + [0, 0, lift])
    h.raw[:, 1] += lift * 10
    skin = K.build(h, h.bones, clothes, pattern, "flats" in clothes[0].get("folder", ""))
    hands, frame = H.build(h, h.bones, h.bone_ends(), 1.0 if spec["sex"] == "female" else 0.35, nails)
    skin["wrist"], skin["elbow"], skin["back"] = [float(k) for k in frame.wrist], [float(k) for k in h.joint("joint-r-elbow")], [float(k) for k in frame.back]
    eyes = S.eyes(h, h.bones, spec["eyes"])
    brows = spec["brows"]
    fringe = S.fringe(h, h.bones, brows["style"], brows["colour"], brows["strength"])
    fringe.hide_render = True
    chain = clips.tail_of(h)
    if spec["hair"]["kind"] == "hijab":
        hair = W.scarf(h, h.bones, skin, [c for c in clothes if c.name != "shoes"])
        hair.data.materials.append(W.scarf_material(hair, spec["hair"]["colour"]))
        hair.name = "scarf"
    else:
        hair = hairdo.build(h, h.bones, skin, spec, seed, clothes[1:], chain)
    tex = K.textures(skin, spec, seed, hair if spec["hair"]["kind"] == "asset" else None)
    skin.data.materials.append(S.material("skin", tex["colour"], tex["orm"], tex["normal"], specular=0.4))
    skin.data.uv_layers.remove(skin.data.uv_layers["mh"])
    beard = hairdo.beard(skin, h.bones, spec, seed) if spec.get("beard") else None
    skin.data.attributes.remove(skin.data.attributes["pattern"])
    hands.data.materials.append(S.hand_textures(hands, frame, look["tone"], look["palm"]))
    hands = H.both(hands)
    for ob in clothes:
        if "paint" in ob:
            W.finish(ob)
        else:
            ob.data.materials.append(S.shoes_textures(ob))
    for ob in (fringe, hair):
        if ob:
            ob.hide_render = False
    everything = [ob for ob in (skin, hands, eyes, hair, beard, fringe, *clothes) if ob]
    if spec["hair"]["kind"] == "braids" or "ponytail" in spec["hair"].get("asset", ""):
        clips.weight_ponytail(hair, h)
    bones = clips.bone_names(h)
    for ob in everything:
        M.set_weights(ob, M.limit_weights(M.get_weights(ob, bones)), bones)
        print(f"OUT {who} {ob.name:8s} {M.triangles(ob):6d} triangles", flush=True)
    print(f"OUT {who} total {sum(M.triangles(o) for o in everything)} triangles, {time.time() - start:.0f} s", flush=True)
    skin["lift"] = float(lift)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(folder(who), "dress.blend"), check_existing=False)


def export(who):
    bpy.ops.wm.open_mainfile(filepath=os.path.join(folder(who), "dress.blend"))
    h = people.human(who)
    h.raw[:, 1] += bpy.data.objects["skin"]["lift"] * 10
    foot = np.linalg.norm(h.joint("joint-l-ankle") - h.joint("joint-l-foot-1"))
    clips.animate(h, foot / FOOT)
    for ob in bpy.data.objects:
        if ob.type == "MESH":
            for key in list(ob.keys()):
                del ob[key]
    os.makedirs(MODELS, exist_ok=True)
    path = os.path.join(MODELS, who + ".glb")
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
        export_extras=True,
        export_tangents=False,
        export_image_format="AUTO",
        export_animations=True,
        export_animation_mode="ACTIONS",
        export_force_sampling=True,
        export_optimize_animation_size=True,
        export_def_bones=False,
        export_influence_nb=4,
        export_all_influences=False,
        export_attributes=False,
        export_vertex_color="NONE",
    )
    print(f"OUT {who}.glb {os.path.getsize(path) / 1e6:.2f} MB", flush=True)


def portrait(who):
    """Render the exported model in its idle pose for the character selector."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(MODELS, who + ".glb"))
    armature = next(ob for ob in bpy.data.objects if ob.type == "ARMATURE")
    armature.animation_data.action = bpy.data.actions["idle"]
    scene = bpy.context.scene
    scene.frame_set(1)
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 32
    scene.view_settings.view_transform = "AgX"
    scene.world = bpy.data.worlds.new("Portrait background")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.36, 0.42, 0.47, 1)

    def aim(ob, target):
        ob.rotation_euler = (Vector(target) - ob.location).to_track_quat("-Z", "Y").to_euler()

    for position, energy, size in (((2, 4, 4), 500, 4), ((-3, 2, 2.5), 300, 3)):
        bpy.ops.object.light_add(type="AREA", location=position)
        light = bpy.context.object
        light.data.energy = energy
        light.data.shape = "DISK"
        light.data.size = size
        aim(light, (0, 0, 1.1))
    height = people.PEOPLE[who]["height"]
    bpy.ops.object.camera_add(location=(1, 3, height - 0.28))
    camera = bpy.context.object
    aim(camera, (0, 0, height - 0.32))
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 0.82
    scene.camera = camera
    scene.render.resolution_x, scene.render.resolution_y = 400, 500
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "WEBP"
    scene.render.image_settings.quality = 90
    scene.render.filepath = os.path.join(MODELS, who + ".webp")
    bpy.ops.render.render(write_still=True)


args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
stages = (args[0] if args else "dress").split(",")
who = args[1:] or list(people.PEOPLE)
shape = people.pattern()
nails = None
if "dress" in stages:
    # Found once, on the hand they were tuned for.
    model = nuria.body()
    nails = H.build(model, model.bones, model.bone_ends())[1].nails
# A third of a millimetre per texel; the protagonist has twice as many.
H.SIZE = 1024
if "draft" in stages:
    K.SIZE = 1024
for name in who:
    if "dress" in stages:
        dress(name, shape, nails)
    if "export" in stages:
        export(name)
    if "portrait" in stages:
        portrait(name)
