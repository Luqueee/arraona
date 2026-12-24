"""Bridges between numpy parts and Blender meshes."""
import bmesh
import bpy
import numpy as np


def to_object(name, part, bones, collection=None):
    """Mesh object with UVs and one vertex group per bone."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in part.verts], [], part.faces)
    me.polygons.foreach_set("use_smooth", np.ones(len(me.polygons), bool))
    uv = me.uv_layers.new(name="UVMap")
    uv.data.foreach_set("uv", part.uvs[np.concatenate([np.array(f) for f in part.face_uvs])].astype(np.float32).ravel())
    ob = bpy.data.objects.new(name, me)
    (collection or bpy.context.scene.collection).objects.link(ob)
    set_weights(ob, part.weights, bones)
    return ob


def set_weights(ob, weights, bones):
    ob.vertex_groups.clear()
    for b, name in enumerate(bones):
        g = ob.vertex_groups.new(name=name)
        for i in np.nonzero(weights[:, b] > 1e-4)[0]:
            g.add([int(i)], float(weights[i, b]), "REPLACE")


def get_weights(ob, bones):
    w = np.zeros((len(ob.data.vertices), len(bones)))
    col = {g.index: bones.index(g.name) for g in ob.vertex_groups if g.name in bones}
    for v in ob.data.vertices:
        for g in v.groups:
            if g.group in col:
                w[v.index, col[g.group]] = g.weight
    return w


def limit_weights(w, n=4):
    """Keep the n strongest influences and normalise."""
    w = w.copy()
    drop = np.argsort(-w, 1)[:, n:]
    np.put_along_axis(w, drop, 0, 1)
    w[w < 0.004] = 0
    return w / w.sum(1, keepdims=True)


def coords(ob):
    a = np.empty(len(ob.data.vertices) * 3, np.float32)
    ob.data.vertices.foreach_get("co", a)
    return a.reshape(-1, 3).astype(float)


def set_coords(ob, v):
    ob.data.vertices.foreach_set("co", np.asarray(v, np.float32).ravel())
    ob.data.update()


def edges(ob):
    a = np.empty(len(ob.data.edges) * 2, np.int32)
    ob.data.edges.foreach_get("vertices", a)
    return a.reshape(-1, 2)


def smooth_field(values, edge, times, amount=0.5, lock=None):
    """Umbrella smoothing of any per-vertex field."""
    n = len(values)
    deg = np.maximum(np.bincount(edge.ravel(), minlength=n), 1)[:, None]
    v = values.reshape(n, -1).astype(float).copy()
    for _ in range(times):
        acc = np.zeros_like(v)
        np.add.at(acc, edge[:, 0], v[edge[:, 1]])
        np.add.at(acc, edge[:, 1], v[edge[:, 0]])
        step = amount * (acc / deg - v)
        if lock is not None:
            step[lock] = 0
        v += step
    return v.reshape(values.shape)


def normals(ob):
    ob.data.update()
    return np.array([tuple(n.vector) for n in ob.data.vertex_normals])


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    bpy.data.meshes.remove(old)


def edit(ob):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bm.verts.ensure_lookup_table()
    bm.faces.ensure_lookup_table()
    return bm


def commit(bm, ob):
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.update()


def activate(ob):
    for o in bpy.context.view_layer.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def triangles(ob):
    return sum(len(p.vertices) - 2 for p in ob.data.polygons)


def copy(ob, name):
    o = ob.copy()
    o.data = ob.data.copy()
    o.name = name
    bpy.context.scene.collection.objects.link(o)
    return o
