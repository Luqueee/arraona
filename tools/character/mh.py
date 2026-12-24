"""MakeHuman data in numpy: base mesh, targets, .mhclo fitting, rig joints and weights.

Working space is Blender's (metres, Z up) with the character facing +Y, which glTF export turns into -Z.
"""
import json
import os

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "..", "..", "data", "cache", "character")
MH = os.path.join(CACHE, "makehuman", "makehuman", "data")
RIG = os.path.join(CACHE, "mpfb2", "src", "mpfb", "data", "rigs", "standard")
PACKS = os.path.join(CACHE, "x")
SYSTEM = os.path.join(PACKS, "makehuman_system_assets")


def to_blender(v):
    """MakeHuman decimetres, Y up, facing +Z."""
    v = np.asarray(v, float)
    return np.stack([-v[..., 0], v[..., 2], v[..., 1]], -1) * 0.1


def load_obj(path):
    verts, uvs, faces, face_uvs, groups, group = [], [], [], [], [], ""
    with open(path) as f:
        for line in f:
            t = line.split()
            if not t:
                continue
            if t[0] == "v":
                verts.append([float(c) for c in t[1:4]])
            elif t[0] == "vt":
                uvs.append([float(c) for c in t[1:3]])
            elif t[0] == "g":
                group = t[1]
            elif t[0] == "f":
                corners = [c.split("/") for c in t[1:]]
                f_v = [int(c[0]) - 1 for c in corners]
                f_t = [int(c[1]) - 1 if len(c) > 1 and c[1] else 0 for c in corners]
                if len(f_v) == 4 and f_v[3] == f_v[0]:
                    f_v, f_t = f_v[:3], f_t[:3]
                faces.append(f_v)
                face_uvs.append(f_t)
                groups.append(group)
    return np.array(verts), np.array(uvs) if uvs else np.zeros((1, 2)), faces, face_uvs, groups


class Part:
    """A mesh with per-corner UVs and dense bone weights."""

    def __init__(self, verts, faces, face_uvs, uvs, weights):
        self.verts, self.faces, self.face_uvs, self.uvs, self.weights = verts, faces, face_uvs, uvs, weights

    def keep_faces(self, mask):
        faces = [f for f, k in zip(self.faces, mask) if k]
        face_uvs = [f for f, k in zip(self.face_uvs, mask) if k]
        used = np.unique(np.concatenate([np.array(f) for f in faces]))
        remap = np.full(len(self.verts), -1)
        remap[used] = np.arange(len(used))
        part = Part(self.verts[used], [[int(remap[i]) for i in f] for f in faces], face_uvs, self.uvs, self.weights[used])
        part.source = used
        return part

    def pieces(self):
        """Connected component id of every face."""
        parent = list(range(len(self.verts)))

        def find(a):
            while parent[a] != a:
                parent[a] = parent[parent[a]]
                a = parent[a]
            return a

        for f in self.faces:
            for i in f[1:]:
                parent[find(i)] = find(f[0])
        return np.array([find(f[0]) for f in self.faces])

    def centres(self):
        return np.array([self.verts[f].mean(0) for f in self.faces])


class Human:
    def __init__(self):
        self.raw, self.uvs, self.faces, self.face_uvs, self.groups = load_obj(os.path.join(MH, "3dobjs", "base.obj"))
        self.groups = np.array(self.groups)
        with open(os.path.join(RIG, "rig.game_engine.json")) as f:
            self.rig = json.load(f)
        with open(os.path.join(RIG, "weights.game_engine.json")) as f:
            table = json.load(f)["weights"]
        self.bones = list(self.rig)
        self.weights = np.zeros((len(self.raw), len(self.bones)))
        for b, pairs in table.items():
            for i, w in pairs:
                self.weights[int(i), self.bones.index(b)] = w
        self.weights /= np.maximum(self.weights.sum(1, keepdims=True), 1e-9)

    def target(self, name, amount):
        with open(os.path.join(MH, "targets", name + ".target")) as f:
            for line in f:
                if line[0] == "#":
                    continue
                t = line.split()
                if len(t) == 4:
                    i = int(t[0])
                    self.raw[i, 0] += amount * float(t[1])
                    self.raw[i, 1] += amount * float(t[2])
                    self.raw[i, 2] += amount * float(t[3])

    @property
    def verts(self):
        return to_blender(self.raw)

    def group(self, name):
        whole = Part(self.verts, self.faces, self.face_uvs, self.uvs, self.weights)
        return whole.keep_faces(self.groups == name)

    def joint(self, name):
        idx = np.unique(np.concatenate([np.array(f) for f, g in zip(self.faces, self.groups) if g == name]))
        return self.verts[idx].mean(0)

    def bone_ends(self):
        """{bone: (head, tail, parent)} in Blender space."""
        verts = self.verts

        def end(spec):
            if spec["strategy"] == "CUBE":
                return self.joint(spec["cube_name"])
            if spec["strategy"] == "MEAN":
                return verts[spec["vertex_indices"]].mean(0)
            if spec["strategy"] == "VERTEX":
                return verts[spec["vertex_index"]]
            raise ValueError(spec["strategy"])

        return {b: (end(s["head"]), end(s["tail"]), s["parent"]) for b, s in self.rig.items()}

    def fit(self, folder, name=None):
        """Fit a .mhclo asset to the current body."""
        name = name or next(f[:-6] for f in os.listdir(folder) if f.endswith(".mhclo"))
        scale, refs, section, obj, deleted = [1, 1, 1], [], None, None, set()
        with open(os.path.join(folder, name + ".mhclo"), encoding="utf-8") as f:
            for line in f:
                t = line.split()
                if not t or t[0].startswith("#"):
                    continue
                if t[0] == "verts":
                    section = "verts"
                elif t[0] == "delete_verts":
                    section = "delete"
                elif t[0] in ("x_scale", "y_scale", "z_scale"):
                    axis = "xyz".index(t[0][0])
                    a, b = self.raw[int(t[1])], self.raw[int(t[2])]
                    scale[axis] = abs(a[axis] - b[axis]) / float(t[3])
                elif t[0] == "obj_file":
                    obj = t[1]
                elif t[0] == "weights":
                    section = None
                elif section == "verts" and (t[0].lstrip("-").isdigit()):
                    refs.append(t)
                elif section == "delete":
                    span = [c for c in line.replace("-", " - ").split()]
                    k = 0
                    while k < len(span):
                        if k + 2 < len(span) and span[k + 1] == "-":
                            deleted.update(range(int(span[k]), int(span[k + 2]) + 1))
                            k += 3
                        else:
                            deleted.add(int(span[k]))
                            k += 1
        _, uvs, faces, face_uvs, _ = load_obj(os.path.join(folder, obj))
        raw, weights = np.zeros((len(refs), 3)), np.zeros((len(refs), len(self.bones)))
        for i, t in enumerate(refs):
            if len(t) == 1:
                raw[i], weights[i] = self.raw[int(t[0])], self.weights[int(t[0])]
            else:
                idx = [int(c) for c in t[:3]]
                w = np.array([float(c) for c in t[3:6]])
                d = np.array([float(c) for c in t[6:9]]) if len(t) > 6 else np.zeros(3)
                raw[i] = w @ self.raw[idx] + d * scale
                w = np.maximum(w, 0)
                weights[i] = (w / max(w.sum(), 1e-9)) @ self.weights[idx]
        part = Part(to_blender(raw), faces, face_uvs, uvs, weights)
        part.deleted = deleted
        return part
