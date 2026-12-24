"""Nuria Ferrer, courier. Builds public/models/character.glb from CC0 MakeHuman data and CMU motion capture.

  Blender --background --factory-startup --python tools/blender/character.py -- [stage ...]

Stages, each saved under data/cache/character/build: drape, dress, export. Without arguments all of them run.
Sources are downloaded on first use by tools/character/fetch.py.
"""
import os
import sys

import bpy

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "tools", "character"))

import fetch  # noqa: E402

fetch.ensure()

import clips  # noqa: E402
from appearance import hands as H  # noqa: E402
from appearance import jacket  # noqa: E402
from appearance import meshes as M  # noqa: E402
import nuria  # noqa: E402
from appearance import surfaces as S  # noqa: E402

BUILD = S.BUILD
GLB = os.path.join(ROOT, "public", "models", "character.glb")


def blend(name):
    os.makedirs(BUILD, exist_ok=True)
    return os.path.join(BUILD, name + ".blend")


def save(name):
    bpy.ops.wm.save_as_mainfile(filepath=blend(name), check_existing=False)


def drape():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    h = nuria.body()
    skin = M.to_object("body", h.group("body"), h.bones)
    jeans = M.to_object("jeans", nuria.jeans(h), h.bones)
    jacket.build(h, h.bones, [skin, jeans])
    bpy.data.objects.remove(skin)
    bpy.data.objects.remove(jeans)
    save("drape")


def dress():
    bpy.ops.wm.open_mainfile(filepath=blend("drape"))
    h = nuria.body()
    low, high = bpy.data.objects["jacket"], bpy.data.objects["jacket_high"]
    high.hide_render = True

    jacket.slim_sleeves([low, high], h)
    dec = low.modifiers.new("d", "DECIMATE")
    dec.ratio = 0.79
    M.apply_modifiers(low)

    trousers = nuria.jeans(h)
    trousers = trousers.keep_faces(trousers.centres()[:, 2] < jacket.HEM + 0.05)
    jeans = M.to_object("jeans", trousers, h.bones)
    shoes = nuria.shoes(h)
    shoes = M.to_object("shoes", shoes, h.bones)
    skin = S.body(h, h.bones)
    hands, frame = H.build(h, h.bones, h.bone_ends())
    eyes = S.eyes(h, h.bones)
    hair = S.hair(h, h.bones, skin)
    fringe = S.fringe(h, h.bones)

    # Eyebrow and lash cards would blacken the occlusion around the eyes.
    fringe.hide_render = True
    tex = S.skin_textures(skin, h, hair)
    skin.data.materials.append(S.material("skin", tex["colour"], tex["orm"], tex["normal"], specular=0.4))
    hands.data.materials.append(S.hand_textures(hands, frame))
    hands = H.both(hands)
    jeans.data.materials.append(S.jeans_textures(jeans))
    shoes.data.materials.append(S.shoes_textures(shoes))
    low.data.materials.append(S.jacket_textures(low, high, h))
    fringe.hide_render = False
    bpy.data.objects.remove(high)

    clips.weight_ponytail(hair, h)
    bones = clips.bone_names(h)
    for ob in (skin, hands, eyes, hair, fringe, jeans, shoes, low):
        w = M.get_weights(ob, bones)
        if ob is low:
            w = M.smooth_field(w, M.edges(ob), 3)
        M.set_weights(ob, M.limit_weights(w), bones)
        print(f"{ob.name:8s} {M.triangles(ob):6d} triangles", flush=True)
    S.weaves()
    print("metres per uv: jacket %.3f, jeans %.3f" % (S.metres_per_uv(low), S.metres_per_uv(jeans)), flush=True)
    print("total   ", sum(M.triangles(o) for o in bpy.data.objects if o.type == "MESH"), "triangles", flush=True)
    save("dress")


def export():
    bpy.ops.wm.open_mainfile(filepath=blend("dress"))
    h = nuria.body()
    clips.animate(h)
    save("export")
    bpy.ops.object.select_all(action="SELECT")
    os.makedirs(os.path.dirname(GLB), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=GLB,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=False,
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
    print(f"character.glb {os.path.getsize(GLB) / 1e6:.2f} MB", flush=True)


STAGES = {"drape": drape, "dress": dress, "export": export}
args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
for stage in args or STAGES:
    STAGES[stage]()
