"""Clips: CMU takes retargeted to the game rig, looped, and with the feet locked to a treadmill."""
import os

import numpy as np

import mh
from bvh import Bvh

CMU = os.path.join(mh.CACHE, "cmu")

# game rig bone -> (CMU joint, CMU child joint that gives the bone direction)
MAP = {
    "pelvis": ("Hips", None),
    "spine_01": ("LowerBack", "Spine"),
    "spine_02": ("Spine", "Spine1"),
    "spine_03": ("Spine1", None),
    "neck_01": ("Neck", "Neck1"),
    "head": ("Head", None),
}
for _s, _n in (("l", "Left"), ("r", "Right")):
    MAP.update(
        {
            f"clavicle_{_s}": (_n + "Shoulder", _n + "Arm"),
            f"upperarm_{_s}": (_n + "Arm", _n + "ForeArm"),
            f"lowerarm_{_s}": (_n + "ForeArm", _n + "Hand"),
            f"hand_{_s}": (_n + "Hand", None),
            f"thigh_{_s}": (_n + "UpLeg", _n + "Leg"),
            f"calf_{_s}": (_n + "Leg", _n + "Foot"),
            f"foot_{_s}": (_n + "Foot", None),
            f"ball_{_s}": (_n + "ToeBase", None),
        }
    )

# CMU is Y up. This maps it to Blender axes with the walking direction handled separately.
TO_BLENDER = np.array([[-1.0, 0, 0], [0, 0, 1], [0, 1, 0]])


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-9)


def rot_between(a, b):
    """Shortest rotation taking a to b."""
    a, b = unit(np.asarray(a, float)), unit(np.asarray(b, float))
    v, c = np.cross(a, b), float(a @ b)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def axis_angle(axis, angle):
    axis = unit(np.asarray(axis, float))
    k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    angle = np.asarray(angle, float)[..., None, None]
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * (k @ k)


def orthonormal(m):
    u, _, vt = np.linalg.svd(m)
    d = np.linalg.det(u @ vt)
    u = u.copy()
    u[..., :, 2] *= d[..., None]
    return u @ vt


def smooth_loop(a, sigma):
    """Gaussian smoothing along a periodic first axis."""
    n = len(a)
    f = np.fft.rfftfreq(n)
    k = np.exp(-2 * (np.pi * sigma * f) ** 2)
    return np.fft.irfft(np.fft.rfft(a, axis=0) * k.reshape((-1,) + (1,) * (a.ndim - 1)), n, axis=0)


class Rig:
    """Rest pose of the exported armature: parents before children, world rest rotation = identity."""

    def __init__(self, ends):
        self.names = []

        def visit(b):
            self.names.append(b)
            for c in ends:
                if ends[c][2] == b:
                    visit(c)

        visit("Root")
        self.index = {b: i for i, b in enumerate(self.names)}
        self.head = np.array([ends[b][0] for b in self.names])
        self.tail = np.array([ends[b][1] for b in self.names])
        self.parent = np.array([self.index.get(ends[b][2], -1) for b in self.names])

    def positions(self, rot, root):
        """World head positions for world rotations (F, B, 3, 3) and pelvis positions (F, 3)."""
        pos = np.zeros(rot.shape[:2] + (3,))
        for b, p in enumerate(self.parent):
            if p < 0:
                continue
            if self.names[b] == "pelvis":
                pos[:, b] = root
            else:
                pos[:, b] = pos[:, p] + np.einsum("fij,j->fi", rot[:, p], self.head[b] - self.head[p])
        return pos


class Clip:
    """World rotations relative to rest, plus pelvis position, sampled uniformly over one loop."""

    def __init__(self, rig, frames, duration):
        self.rig, self.duration = rig, duration
        self.rot = np.broadcast_to(np.eye(3), (frames, len(rig.names), 3, 3)).copy()
        self.root = np.repeat(rig.head[rig.index["pelvis"]][None], frames, 0)

    def __len__(self):
        return len(self.rot)

    def positions(self):
        return self.rig.positions(self.rot, self.root)

    def bone(self, name):
        return self.rig.index[name]

    def rotate_with_children(self, name, r):
        """Apply world rotations r (F, 3, 3) to a bone and everything below it."""
        i = self.bone(name)
        below = {i}
        for b in range(i, len(self.rig.names)):
            if self.rig.parent[b] in below or b == i:
                below.add(b)
                self.rot[:, b] = r @ self.rot[:, b]

    def leg_ik(self, side, ankle, foot_rot, pole=None):
        """Two-bone solve that puts the ankle at the given positions."""
        self._two_bone(f"thigh_{side}", f"calf_{side}", f"foot_{side}", ankle, pole)
        i, b = self.bone(f"foot_{side}"), self.bone(f"ball_{side}")
        rel = np.swapaxes(self.rot[:, i], 1, 2) @ self.rot[:, b]
        self.rot[:, i] = foot_rot
        self.rot[:, b] = foot_rot @ rel

    def arm_ik(self, side, wrist, pole=None):
        self._two_bone(f"upperarm_{side}", f"lowerarm_{side}", f"hand_{side}", wrist, pole)

    def _two_bone(self, upper, lower, end, target, pole):
        rig, pos = self.rig, self.positions()
        u, l, e = (self.bone(n) for n in (upper, lower, end))
        a = np.linalg.norm(rig.head[l] - rig.head[u])
        b = np.linalg.norm(rig.head[e] - rig.head[l])
        hip, knee = pos[:, u], pos[:, l]
        d = target - hip
        dist = np.clip(np.linalg.norm(d, axis=1), abs(a - b) + 1e-3, (a + b) * 0.9995)
        way = unit(d)
        hint = (knee - hip) if pole is None else np.broadcast_to(pole, way.shape)
        bend = unit(hint - np.einsum("fi,fi->f", hint, way)[:, None] * way)
        cos = (a * a + dist**2 - b * b) / (2 * a * dist)
        new_knee = hip + way * (a * cos)[:, None] + bend * (a * np.sqrt(np.maximum(1 - cos**2, 0)))[:, None]
        new_end = hip + way * dist[:, None]
        for f in range(len(self)):
            for bone, p0, p1, q0, q1 in (
                (u, hip[f], knee[f], hip[f], new_knee[f]),
                (l, knee[f], pos[f, e], new_knee[f], new_end[f]),
            ):
                self.rot[f, bone] = rot_between(p1 - p0, q1 - q0) @ self.rot[f, bone]


def retarget(rig, take, start, frames, step):
    """World-space retarget of take frames start, start + step, ... Returns (rot, pelvis, scale, frame time)."""
    b = Bvh(os.path.join(CMU, take + ".bvh"))
    # Rest directions of the source skeleton (all rotations zero: a T pose).
    rest_rot, rest_pos = b.fk(np.broadcast_to(np.eye(3), (1, len(b.names), 3, 3)), np.zeros((1, 3)))
    rest_pos = rest_pos[0]
    t = start + np.arange(frames) * step
    i0 = np.minimum(t.astype(int), len(b.root) - 2)
    w = (t - i0)[:, None]
    world, pos = b.fk()
    root = pos[i0, 0] * (1 - w) + pos[i0 + 1, 0] * w
    rot = orthonormal(world[i0] * (1 - w[..., None, None]) + world[i0 + 1] * w[..., None, None])
    c = TO_BLENDER
    out = np.broadcast_to(np.eye(3), (frames, len(rig.names), 3, 3)).copy()
    aligned = {}
    for name, (src, child) in MAP.items():
        j, i = b.index[src], rig.index[name]
        align = np.eye(3)
        if child:
            d_src = c @ (rest_pos[b.index[child]] - rest_pos[j])
            kids = [k for k in range(len(rig.names)) if rig.parent[k] == i and MAP.get(rig.names[k])]
            d_dst = rig.head[kids[0]] - rig.head[i]
            align = rot_between(d_dst, d_src)
        elif name.startswith("hand"):
            align = aligned[f"lowerarm_{name[-1]}"]
        if name.startswith(("spine", "neck", "head", "pelvis", "clavicle", "foot", "ball")):
            # Upright segments keep the target's own rest shape instead of the performer's posture.
            align = np.eye(3)
        aligned[name] = align
        out[:, i] = c @ rot[:, j] @ c.T @ align
    for i, name in enumerate(rig.names):
        if name not in MAP and rig.parent[i] >= 0:
            out[:, i] = out[:, rig.parent[i]]
    src_leg = np.linalg.norm(b.offsets[b.index["LeftLeg"]]) + np.linalg.norm(b.offsets[b.index["LeftFoot"]])
    dst_leg = sum(
        np.linalg.norm(rig.head[rig.index[q]] - rig.head[rig.index[p]])
        for p, q in (("thigh_l", "calf_l"), ("calf_l", "foot_l"))
    )
    k = dst_leg / src_leg
    return out, (root @ c.T) * k, k, b.dt
