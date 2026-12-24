"""Armature, ponytail bones and the clips idle, walk, run, air and drive."""
import bpy
import numpy as np
from bpy_extras import anim_utils
from mathutils import Matrix

from appearance import meshes as M
import motion as K

FPS = 60
WALK_SPEED, RUN_SPEED = 1.5, 5.2
# Head of every ponytail bone, then its tip.
TAIL = [(0, -0.082, 1.655), (0, -0.118, 1.59), (0, -0.112, 1.50), (0, -0.098, 1.38)]
TAIL_BONES = ["hair_01", "hair_02", "hair_03"]

# CarVisual's DRIVER_SEAT relative to the midpoint of the hip joints, in Blender axes (x right, y forward, z up).
WHEEL = np.array([0, 0.415, 0.385])
WHEEL_TILT = 0.419
WHEEL_RADIUS = 0.18
# Length of the protagonist's legs, for whom the poses were made.
LEG = 0.8514
HEEL = {"r": np.array([0.085, 0.80, -0.23]), "l": np.array([-0.125, 0.76, -0.23])}


def bone_ends(h):
    ends = h.bone_ends()
    chain = tail_of(h)
    for i, b in enumerate(TAIL_BONES):
        ends[b] = (chain[i], chain[i + 1], "head" if i == 0 else TAIL_BONES[i - 1])
    return ends


def tail_of(h):
    """The protagonist's ponytail, hung from the same place of another head."""
    eye = 0.5 * (h.joint("joint-l-eye") + h.joint("joint-r-eye"))
    return [np.array(p) + eye - [0, 0.1205, 1.6349] for p in TAIL]


def bone_names(h):
    return h.bones + TAIL_BONES


def weight_ponytail(hair, h):
    """The loose tail follows its own chain; everything on the skull stays with the head."""
    v = M.coords(hair)
    bones = bone_names(h)
    w = np.zeros((len(v), len(bones)))
    w[:, bones.index("head")] = 1
    chain = tail_of(h)
    top = chain[0]
    tail = (v[:, 1] < top[1] + 0.004) & (v[:, 2] < top[2] - 0.015) | (v[:, 2] < top[2] - 0.11)
    z = np.array([p[2] for p in chain])
    for i in np.nonzero(tail)[0]:
        s = np.interp(-v[i, 2], -z, np.arange(4))
        w[i] = 0
        for b in range(3):
            w[i, bones.index(TAIL_BONES[b])] = max(0, 1 - abs(s - (b + 0.5))) if 0.5 <= s <= 2.5 else float(b == (0 if s < 0.5 else 2))
    w = M.smooth_field(w, M.edges(hair), 4)
    M.set_weights(hair, w, bones)


def armature(ends):
    data = bpy.data.armatures.new("rig")
    ob = bpy.data.objects.new("nuria", data)
    bpy.context.scene.collection.objects.link(ob)
    M.activate(ob)
    bpy.ops.object.mode_set(mode="EDIT")
    for b, (head, tail, _) in ends.items():
        e = data.edit_bones.new(b)
        e.head, e.tail = head, tail
    for b, (_, _, parent) in ends.items():
        if parent:
            data.edit_bones[b].parent = data.edit_bones[parent]
    bpy.ops.object.mode_set(mode="OBJECT")
    for pb in ob.pose.bones:
        pb.rotation_mode = "QUATERNION"
    return ob


# ---------------------------------------------------------------- shared pose helpers

def frame_of_hand(rig, s):
    """Rest-pose finger direction, palm normal and thumb-side axis of a hand."""
    at = lambda n: rig.head[rig.index[f"{n}_{s}"]]
    wrist = at("hand")
    knuckles = 0.25 * (at("index_01") + at("middle_01") + at("ring_01") + at("pinky_01"))
    fingers = K.unit(knuckles - wrist)
    across = K.unit(at("index_01") - at("pinky_01"))
    across = K.unit(across - fingers * (across @ fingers))
    palm = np.cross(fingers, across) if s == "l" else np.cross(across, fingers)
    return fingers, palm, across, knuckles - wrist


def curl_fingers(clip, s, angles, thumb=(0.2, 0.2, 0.2), spread=0.0):
    """Close the hand: joint angles in radians for the three phalanges."""
    rig = clip.rig
    fingers, palm, across, _ = frame_of_hand(rig, s)
    # Curling turns the fingers towards the palm.
    axis = np.cross(fingers, palm)
    hand = clip.rot[:, clip.bone(f"hand_{s}")]
    for f, name in enumerate(("index", "middle", "ring", "pinky")):
        total = 0.0
        fan = K.axis_angle(palm, spread * (f - 1.5) * (1 if s == "l" else -1))
        for j in range(3):
            total += angles[j] * (1 + 0.08 * f)
            clip.rot[:, clip.bone(f"{name}_0{j + 1}_{s}")] = hand @ K.axis_angle(axis, total) @ fan
    total = 0.0
    out = rig.tail[rig.index[f"thumb_03_{s}"]] - rig.head[rig.index[f"thumb_01_{s}"]]
    thumb_axis = K.unit(np.cross(out, palm * 0.6 + fingers * 0.8))
    for j in range(3):
        total += thumb[j]
        clip.rot[:, clip.bone(f"thumb_0{j + 1}_{s}")] = hand @ K.axis_angle(thumb_axis, total)


def swing_tail(clip, travel=None, gain=1.0):
    """Ponytail as a damped pendulum driven by the head, run until it is periodic."""
    rig, n = clip.rig, len(clip)
    dt = clip.duration / n
    pos = clip.positions()
    h = clip.bone("head")
    chain = [clip.bone(b) for b in TAIL_BONES]
    rest = [rig.tail[b] - rig.head[b] for b in chain]
    length = [np.linalg.norm(r) for r in rest]
    offs = rig.head[chain[0]] - rig.head[h]
    anchor = pos[:, h] + np.einsum("fij,j->fi", clip.rot[:, h], offs)
    p = [anchor[0] + sum(rest[: i + 1]) for i in range(3)]
    q = [x.copy() for x in p]
    drag = np.array([0, -(travel or 0.0), 0]) * 0.9
    out = np.zeros((n, 3, 3))
    sub = 4
    for lap in range(6):
        for f in range(n):
            for k in range(sub):
                a = anchor[f] * (1 - k / sub) + anchor[(f + 1) % n] * (k / sub)
                step = dt / sub
                target = np.array([clip.rot[f, h] @ sum(rest[: i + 1]) for i in range(3)]) + a
                for i in range(3):
                    vel = (p[i] - q[i]) / step
                    acc = np.array([0, 0, -9.8]) * 0.5 + (drag - vel) * 2.6 + (target[i] - p[i]) * (260, 120, 70)[i] - vel * 4
                    q[i], p[i] = p[i], p[i] + (p[i] - q[i]) + acc * step * step
                up = a
                for i in range(3):
                    p[i] = up + K.unit(p[i] - up) * length[i]
                    up = p[i]
            out[f] = np.array(p) - anchor[(f + 1) % n]
    out = np.roll(out, 1, 0)
    for f in range(n):
        up = np.zeros(3)
        for i, b in enumerate(chain):
            seg = out[f, i] - up
            base = clip.rot[f, h] @ rest[i]
            seg = K.unit(base) * (1 - gain) + K.unit(seg) * gain
            clip.rot[f, b] = K.rot_between(base, seg) @ clip.rot[f, h]
            up = out[f, i]


def follow(clip):
    """Bones without their own motion move with their parent."""
    names = clip.rig.names
    for i, b in enumerate(names):
        if b.startswith(("index", "middle", "ring", "pinky", "thumb", "hair")):
            clip.rot[:, i] = clip.rot[:, clip.rig.parent[i]]


# ---------------------------------------------------------------- gaits

def close_loop(rot, root):
    """Spread the mismatch between first and last sample over the cycle and drop the last sample."""
    n = len(rot) - 1
    t = np.arange(n) / n
    root = root[:n] + (root[0] - root[n])[None] * (t - 0.5)[:, None]
    out = np.empty((n,) + rot.shape[1:])
    for b in range(rot.shape[1]):
        d = Matrix((rot[0, b] @ rot[n, b].T).tolist()).to_quaternion()
        axis, angle = d.to_axis_angle()
        if angle > np.pi:
            angle -= 2 * np.pi
        out[:, b] = K.axis_angle(np.array(axis), angle * (t - 0.5)) @ rot[:n, b]
    return out, root


def mirrored(rig, rot, root):
    flip = np.diag([-1.0, 1, 1])
    swap = [rig.index[b[:-1] + {"l": "r", "r": "l"}[b[-1]]] if b[-2:] in ("_l", "_r") else i for i, b in enumerate(rig.names)]
    return flip @ rot[:, swap] @ flip, root * [-1, 1, 1]


def gait(rig, take, speed, start, period, frames, symmetry, soles):
    """One in-place cycle whose stance feet travel backwards at exactly `speed`."""
    rot, root, k, dt = K.retarget(rig, take, start, frames + 1, period / frames)
    travel = root[-1] - root[0]
    yaw = np.arctan2(travel[0], travel[1])
    turn = K.axis_angle((0, 0, 1), yaw)
    rot, root = turn @ rot, root @ turn.T
    natural = np.linalg.norm(travel[:2]) / (period * dt)
    duration = frames / FPS
    root = root - np.array([0, 1, 0]) * (np.arange(frames + 1) / frames * (root[-1] - root[0])[1])[:, None]
    rot, root = close_loop(rot, root)
    rot2, root2 = mirrored(rig, np.roll(rot, frames // 2, 0), np.roll(root, frames // 2, 0))
    # Heading drift of the performer.
    root = root - root.mean(0) * [1, 1, 0]
    root2 = root2 - root2.mean(0) * [1, 1, 0]
    rot = K.orthonormal(rot * (1 - symmetry) + rot2 * symmetry)
    root = root * (1 - symmetry) + root2 * symmetry
    clip = K.Clip(rig, frames, duration)
    clip.rot, clip.root = K.orthonormal(K.smooth_loop(rot, 0.8)), K.smooth_loop(root, 0.8)
    # Shorter or longer steps so that the performer's stance already moves at the requested speed.
    stride = speed * duration / (natural * period * dt)
    print(f"  {take}: natural {natural:.2f} m/s, scale {k:.3f}, cycle {period * dt:.3f} s -> {duration:.3f} s, stride x{stride:.2f}", flush=True)
    clip.root[:, 1] += rig.head[rig.index["pelvis"]][1]
    follow(clip)
    plant(clip, speed, soles, stride)
    return clip


def soles_of(shoes, scale=1.0):
    """Ground contacts under heel, ball and toe of the rest pose, per side. `scale` is the length of the foot against
    the protagonist's."""
    v = M.coords(shoes)
    out = {}
    for s, sign in (("l", -1), ("r", 1)):
        m = v[np.sign(v[:, 0]) == sign]
        points = []
        for y in (0.0, 0.14 * scale, 0.195 * scale):
            band = m[np.abs(m[:, 1] - y) < 0.02]
            points.append([m[m[:, 2] < 0.012][:, 0].mean(), y, band[:, 2].min()])
        out[s] = np.array(points)
    return out


def level(soles, side):
    """Rotation that lays the sole flat: MakeHuman's rest pose stands slightly on its toes."""
    heel, ball = soles[side][:2]
    return K.axis_angle((1, 0, 0), np.arctan2(heel[2] - ball[2], ball[1] - heel[1]))


def foot_points(clip, side, soles, ankle, rot):
    """World positions of heel, ball and toe sole points for given ankle positions and foot rotations."""
    rest = clip.rig.head[clip.bone(f"foot_{side}")]
    return ankle[:, None] + np.einsum("fij,pj->fpi", rot, soles[side] - rest)


def plant(clip, speed, soles, stride):
    """Remove sliding: contact points move at -speed on the ground plane, the swing absorbs the correction."""
    n, dt = len(clip), clip.duration / len(clip)
    ground = np.array([0, speed, 0]) * (np.arange(n) * dt)[:, None]
    lap = speed * clip.duration
    drops, plans, solved = [], {}, []
    pos = clip.positions()
    for s in "lr":
        ankle = pos[:, clip.bone(f"foot_{s}")].copy()
        hip = pos[:, clip.bone("pelvis")].mean(0)
        ankle[:, 1] = hip[1] + (ankle[:, 1] - hip[1]) * stride
        rot = clip.rot[:, clip.bone(f"foot_{s}")] @ level(soles, s)
        pts = foot_points(clip, s, soles, ankle, rot)
        low = pts[:, :2, 2]
        plans[s] = (ankle, rot, pts)
        drops.append(np.median(np.sort(low.min(1))[: n // 5]))
    shift = np.mean(drops)
    clip.root[:, 2] -= shift
    for s in "lr":
        ankle, rot, pts = plans[s]
        ankle[:, 2] -= shift
        pts[..., 2] -= shift
        world = pts + ground[:, None]
        height = pts[:, :2, 2].min(1)
        ang = (np.roll(pts, -1, 0) - np.roll(pts, 1, 0))[:, :2] / (2 * dt)
        slide = np.linalg.norm(ang[..., :2] + [0, speed], axis=-1).min(1)
        contact = (height < 0.018) & (slide < 0.45 * speed)
        if not contact.any():
            raise RuntimeError(f"no contact: height {height.round(3)}, slide {slide.round(1)}")
        contact = _main_run(contact)
        # Unroll the stance so that it does not wrap around the loop point.
        first = next(i for i in range(n) if contact[i] and not contact[i - 1])
        idx = np.array([(first + i) % n for i in range(int(contact.sum()))])
        adv = np.array([0, lap, 0]) * (first + np.arange(len(idx)) >= n)[:, None]
        w = 1 / (1 + np.exp((pts[idx, 0, 2] - pts[idx, 1, 2]) / 0.004))[:, None]
        heel_to_ball = soles[s][1] - soles[s][0]
        yaw = K.unit((pts[idx, 1] - pts[idx, 0]).mean(0) * [1, 1, 0])
        step = yaw * np.linalg.norm(heel_to_ball)
        # One anchor for the whole stance, expressed at the ball.
        ball = np.where(w > 0.5, world[idx, 0] + adv + step, world[idx, 1] + adv)
        anchor = np.median(ball, 0) * [1, 1, 0]
        target = w * (anchor - step) + (1 - w) * anchor
        actual = w * pts[idx, 0] + (1 - w) * pts[idx, 1]
        fix = np.zeros((n, 3))
        fix[idx] = target - (actual + ground[idx] + adv)
        fix[idx, 2] = -np.minimum(pts[idx, 0, 2], pts[idx, 1, 2])
        # Bridge the swing with a cubic between the end and the start of the stance.
        gap = [(first + len(idx) + i) % n for i in range(n - len(idx))]
        a, b = fix[idx[-1]], fix[idx[0]]
        da, db = fix[idx[-1]] - fix[idx[-2]], fix[idx[1]] - fix[idx[0]]
        m = len(gap) + 1
        for i, g in enumerate(gap):
            t = (i + 1) / m
            t2, t3 = t * t, t * t * t
            fix[g] = (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * m * np.clip(da, -0.0008, 0.0008) + (3 * t2 - 2 * t3) * b + (t3 - t2) * m * np.clip(db, -0.0008, 0.0008)
            # Shoes are thicker than the performer's soles: a little more clearance at mid-swing.
            fix[g, 2] += 0.02 * np.sin(np.pi * t) ** 0.7
        ankle = ankle + fix
        # Toes stay flat while the heel peels off.
        pts = foot_points(clip, s, soles, ankle, rot)
        under = np.maximum(-pts[:, :2, 2].min(1), 0)
        ankle[:, 2] += under
        fwd = K.unit(pts[:, 1] - pts[:, 0])
        pitch = np.arcsin(np.clip(-fwd[:, 2], -1, 1))
        gate = np.zeros(n)
        gate[idx] = 1
        gate = K.smooth_loop(gate, n * 0.02)
        flex = np.clip(pitch, 0, 0.75) * np.clip(gate, 0, 1)
        side_axis = np.cross(fwd, [0, 0, 1.0])
        toe = np.array([K.axis_angle(side_axis[f], flex[f]) @ rot[f] for f in range(n)])
        solved.append((s, ankle, rot, toe, gate > 0.5))
        print(f"  {s}: stance {len(idx)}/{n} frames from {first}, correction max {np.abs(fix).max() * 100:.1f} cm", flush=True)
        if s == "l":
            middle = (first + len(idx) // 2) % n
    _lower_pelvis(clip, solved)
    for s, ankle, rot, toe, _ in solved:
        clip.leg_ik(s, ankle, rot.copy())
        clip.rot[:, clip.bone(f"ball_{s}")] = toe
    # Every gait starts at mid-stance of the left foot, so that they can be mixed in phase.
    clip.rot, clip.root = np.roll(clip.rot, -middle, 0), np.roll(clip.root, -middle, 0)


def leg_length(rig):
    hip, knee, ankle = (rig.head[rig.index[b]] for b in ("thigh_l", "calf_l", "foot_l"))
    return np.linalg.norm(knee - hip) + np.linalg.norm(ankle - knee)


def _lower_pelvis(clip, solved):
    """Where a planted foot is out of reach the hips come down instead of the foot coming off."""
    n, reach = len(clip), 0.994 * leg_length(clip.rig)
    pos = clip.positions()
    drop = np.zeros(n)
    for s, ankle, _, _, planted in solved:
        d = pos[:, clip.bone(f"thigh_{s}")] - ankle
        top = np.sqrt(np.maximum(reach**2 - (d[:, :2] ** 2).sum(1), 0))
        drop = np.minimum(drop, np.where(planted, top - d[:, 2], 0))
    wide = np.min([np.roll(drop, k) for k in range(-3, 4)], 0)
    drop = np.minimum(K.smooth_loop(wide, 2.0), 0)
    clip.root[:, 2] += drop
    print(f"  pelvis lowered by up to {-drop.min() * 100:.1f} cm", flush=True)


def _main_run(mask):
    """Longest circular run of True, with one-frame holes closed."""
    n = len(mask)
    m = mask | (np.roll(mask, 1) & np.roll(mask, -1))
    best, run, start = (0, 0), 0, 0
    for i in range(2 * n):
        if m[i % n]:
            if run == 0:
                start = i
            run += 1
            if run > best[0] and run <= n:
                best = (run, start)
        else:
            run = 0
    out = np.zeros(n, bool)
    out[[(best[1] + i) % n for i in range(best[0])]] = True
    return out


def walk(rig, soles, pace=1.0):
    c = gait(rig, "08_03", WALK_SPEED * pace, 113, 123, 62, 0.5, soles)
    for s in "lr":
        curl_fingers(c, s, (0.3, 0.4, 0.25))
    swing_tail(c, WALK_SPEED * pace)
    return c


def run(rig, soles, pace=1.0):
    c = gait(rig, "16_46", RUN_SPEED * pace, 52, 81, 40, 0.5, soles)
    for s in "lr":
        curl_fingers(c, s, (0.75, 1.0, 0.6), (0.3, 0.35, 0.3))
    swing_tail(c, RUN_SPEED * pace * 0.6)
    return c


def idle(rig, soles):
    """A quiet stretch of a waiting take, feet nailed down, breathing added."""
    seconds = 7.0
    n = int(seconds * FPS)
    rot, root, _, _ = K.retarget(rig, "82_08", 1, n + 1, 1 / (FPS * 1 / 120))
    face = (rot[:, rig.index["pelvis"]] @ np.array([0, 1.0, 0])).mean(0)
    turn = K.axis_angle((0, 0, 1), np.arctan2(face[0], face[1]))
    rot, root = turn @ rot, root @ turn.T
    rot, root = close_loop(rot, root)
    c = K.Clip(rig, n, seconds)
    c.rot, c.root = K.orthonormal(K.smooth_loop(rot, 3)), K.smooth_loop(root, 3)
    follow(c)
    pos = c.positions()
    ankles = {s: pos[:, c.bone(f"foot_{s}")].mean(0) for s in "lr"}
    mid = 0.5 * (ankles["l"] + ankles["r"])
    # The take stands with the hips far ahead of the ankles; a relaxed stance has them just over the arch.
    hips = 0.5 * (pos[:, c.bone("thigh_l")] + pos[:, c.bone("thigh_r")]).mean(0)
    c.root[:, :2] += np.array([0, 0.04]) - hips[:2]
    t = np.arange(n) / n * 2 * np.pi
    breath = np.sin(t * 2)
    # The performer stands like a statue; she slowly moves her weight from one leg to the other.
    shift = np.sin(t) + 0.25 * np.sin(2 * t + 0.8)
    c.root[:, 0] += 0.024 * shift
    c.rotate_with_children("pelvis", K.axis_angle((0, 1, 0), 0.030 * shift))
    c.rotate_with_children("spine_02", K.axis_angle((0, 1, 0), -0.034 * shift))
    c.rotate_with_children("head", K.axis_angle((0, 0, 1), 0.10 * np.sin(t + 0.7) + 0.04 * np.sin(3 * t)))
    for s, sign in (("l", -1), ("r", 1)):
        rest = rig.head[rig.index[f"foot_{s}"]]
        target = ankles[s] - mid
        target[0] = np.clip(abs(target[0]), 0.085, 0.13) * sign
        out = K.axis_angle((0, 0, 1), -sign * 0.14) @ level(soles, s)
        target[2] = -((soles[s] - rest) @ out.T)[:2, 2].min()
        flat = np.broadcast_to(out, (n, 3, 3)).copy()
        ankles[s] = np.broadcast_to(target, (n, 3))
        c.rot[:, c.bone(f"foot_{s}")] = flat
    leg = leg_length(rig)
    # Pelvis height: the straighter leg keeps a soft knee.
    pos = c.positions()
    need = []
    for s in "lr":
        hip = pos[:, c.bone(f"thigh_{s}")]
        flat = np.linalg.norm((hip - ankles[s])[:, :2], axis=1)
        need.append(ankles[s][:, 2] + np.sqrt((0.993 * leg) ** 2 - flat**2) - (hip[:, 2] - c.root[:, 2]))
    c.root[:, 2] = K.smooth_loop(np.minimum(*need), 12)
    for s in "lr":
        c.leg_ik(s, ankles[s], c.rot[:, c.bone(f"foot_{s}")].copy())
    chest = K.axis_angle((1, 0, 0), breath * 0.011)
    c.rotate_with_children("spine_03", chest)
    for s, sign in (("l", -1), ("r", 1)):
        c.rotate_with_children(f"clavicle_{s}", K.axis_angle((0, 1, 0), -sign * breath * 0.012))
        curl_fingers(c, s, (0.28, 0.42, 0.25))
    swing_tail(c, 0)
    return c


def air(rig):
    n = 72
    c = K.Clip(rig, n, n / FPS)
    t = np.arange(n) / n * 2 * np.pi
    wave = np.sin(t)
    c.rotate_with_children("pelvis", K.axis_angle((1, 0, 0), np.full(n, -0.10)))
    c.rotate_with_children("spine_02", K.axis_angle((1, 0, 0), -0.07 + 0.015 * wave))
    c.rotate_with_children("neck_01", K.axis_angle((1, 0, 0), np.full(n, 0.03)))
    for s, sign, hip, knee in (("l", -1, 0.62, -1.02), ("r", 1, 0.26, -0.72)):
        c.rotate_with_children(f"thigh_{s}", K.axis_angle((1, 0, 0), hip + 0.05 * wave * sign))
        c.rotate_with_children(f"calf_{s}", K.axis_angle((1, 0, 0), knee + 0.05 * np.cos(t)))
        c.rotate_with_children(f"foot_{s}", K.axis_angle((1, 0, 0), np.full(n, -0.1)))
        # Arms half raised for balance, elbows bent.
        c.rotate_with_children(f"upperarm_{s}", K.axis_angle((0, 1, 0), -sign * (0.12 + 0.06 * np.sin(t + sign))))
        c.rotate_with_children(f"upperarm_{s}", K.axis_angle((1, 0, 0), 0.22 * sign + 0.05 * wave))
        c.rotate_with_children(f"lowerarm_{s}", K.axis_angle((1, 0, 0), np.full(n, 0.55)))
        curl_fingers(c, s, (0.3, 0.4, 0.25), spread=0.06)
    swing_tail(c, 0)
    return c


def wheel_frame():
    """Right, up along the wheel's face and normal towards the driver, as columns."""
    up = np.array([0, np.sin(WHEEL_TILT), np.cos(WHEEL_TILT)])
    normal = np.array([0, -np.cos(WHEEL_TILT), np.sin(WHEEL_TILT)])
    return np.array([1.0, 0, 0]), up, normal


def drive(rig, soles):
    """Seated with the hip joints at the model origin, hands at nine and three."""
    n = 5 * FPS
    c = K.Clip(rig, n, n / FPS)
    t = np.arange(n) / n * 2 * np.pi
    breath = np.sin(t)
    lean = lambda a: K.axis_angle((1, 0, 0), np.broadcast_to(a, (n,)).copy())
    hips = 0.5 * (rig.head[rig.index["thigh_l"]] + rig.head[rig.index["thigh_r"]])
    c.root[:] = rig.head[rig.index["pelvis"]] - hips
    c.rotate_with_children("pelvis", lean(0.42))
    c.root[:] = c.rot[:, c.bone("pelvis")] @ (rig.head[rig.index["pelvis"]] - hips)
    c.rotate_with_children("spine_01", lean(-0.05))
    c.rotate_with_children("spine_02", lean(-0.10 + 0.004 * breath))
    c.rotate_with_children("spine_03", lean(-0.12 + 0.009 * breath))
    c.rotate_with_children("neck_01", lean(-0.05 - 0.008 * breath))
    c.rotate_with_children("head", lean(-0.08 + 0.01 * np.sin(t + 1)))
    c.rotate_with_children("head", K.axis_angle((0, 0, 1), 0.02 * np.sin(t + 0.6)))
    for s, sign in (("l", -1), ("r", 1)):
        # Foot resting on its heel, sole towards the pedals.
        tilt = {"r": 0.78, "l": 0.62}[s]
        rot = K.axis_angle((0, 0, 1), np.full(n, -sign * 0.10)) @ lean(tilt) @ level(soles, s)
        # Shorter legs reach less far forward.
        heel = HEEL[s] * [1, min(1, leg_length(rig) / LEG), 1]
        ankle = heel + rot @ (rig.head[rig.index[f"foot_{s}"]] - soles[s][0])
        c.leg_ik(s, ankle, rot, pole=np.array([sign * 0.16, -0.2, 1.0]))
        c.rot[:, c.bone(f"ball_{s}")] = rot
    right, up, normal = wheel_frame()
    for s, sign in (("l", -1), ("r", 1)):
        c.rotate_with_children(f"clavicle_{s}", K.axis_angle((0, 0, 1), np.full(n, sign * 0.13)))
        c.rotate_with_children(f"clavicle_{s}", K.axis_angle((0, 1, 0), sign * (0.05 - 0.006 * breath)))
        fingers, palm, across, reach = frame_of_hand(rig, s)
        inward = right * -sign
        forward = -normal
        f = K.unit(forward * 0.90 + inward * 0.28 + up * 0.20)
        a = K.unit(up - f * (up @ f))
        p = np.cross(f, a) if s == "l" else np.cross(a, f)
        hand = np.stack([f, a, p], 1) @ np.stack([fingers, across, palm], 1).T
        # The rim lies across the palm just behind the knuckles.
        grip = reach * 0.93 + palm * 0.030
        rim = WHEEL + right * sign * WHEEL_RADIUS
        wrist = rim - hand @ grip
        c.arm_ik(s, np.broadcast_to(wrist, (n, 3)), pole=np.array([sign * 0.55, -0.25, -1.0]))
        c.rot[:, c.bone(f"hand_{s}")] = hand
        curl_fingers(c, s, (0.95, 1.15, 0.7), (0.35, 0.3, 0.3))
    swing_tail(c, 0, gain=0.6)
    return c


# ---------------------------------------------------------------- export to Blender

def bake(ob, rig, name, clip):
    """Key a clip; the first frame is repeated at the end so that it loops."""
    n = len(clip)
    action = bpy.data.actions.new(name)
    action.use_fake_user = True
    slot = action.slots.new(id_type="OBJECT", name="nuria")
    bag = anim_utils.action_ensure_channelbag_for_slot(action, slot)
    order = np.r_[np.arange(n), 0]
    frames = np.arange(n + 1, dtype=np.float32)
    rest = {b.name: np.array(b.matrix_local.to_3x3()) for b in ob.data.bones}
    pos = clip.positions()
    for i, b in enumerate(rig.names):
        p = rig.parent[i]
        parent = clip.rot[:, p] if p >= 0 else np.broadcast_to(np.eye(3), (n, 3, 3))
        local = rest[b].T @ np.swapaxes(parent, 1, 2) @ clip.rot[:, i] @ rest[b]
        quats, last = [], None
        for f in order:
            q = Matrix(local[f].tolist()).to_quaternion()
            if last is not None and q.dot(last) < 0:
                q.negate()
            quats.append(tuple(q))
            last = q
        _curves(bag, f'pose.bones["{b}"].rotation_quaternion', np.array(quats), frames)
        if b == "pelvis":
            off = (pos[:, i] - rig.head[i])[order] @ rest[b]
            _curves(bag, f'pose.bones["{b}"].location', off, frames)
    return action, slot


def _curves(bag, path, values, frames):
    for k in range(values.shape[1]):
        fc = bag.fcurves.new(path, index=k)
        fc.keyframe_points.add(len(frames))
        co = np.stack([frames, values[:, k].astype(np.float32)], 1).ravel()
        fc.keyframe_points.foreach_set("co", co)
        fc.keyframe_points.foreach_set("interpolation", np.ones(len(frames), np.int32))
        fc.update()


def animate(h, foot=1.0):
    """Rig, clips and, as properties of the rig that the game reads, what the clips were made for."""
    ends = bone_ends(h)
    rig = K.Rig(ends)
    ob = armature(ends)
    for m in [o for o in bpy.data.objects if o.type == "MESH"]:
        m.parent = ob
        mod = m.modifiers.new("Armature", "ARMATURE")
        mod.object = ob
    scene = bpy.context.scene
    scene.render.fps = FPS
    soles = soles_of(bpy.data.objects["shoes"], foot)
    # Longer legs walk faster at the same cadence.
    pace = leg_length(rig) / LEG
    made = {}
    for name, make in {
        "idle": lambda: idle(rig, soles),
        "walk": lambda: walk(rig, soles, pace),
        "run": lambda: run(rig, soles, pace),
        "air": lambda: air(rig),
        "drive": lambda: drive(rig, soles),
    }.items():
        print("clip", name, flush=True)
        made[name] = bake(ob, rig, name, make())
    ad = ob.animation_data_create()
    ad.action, ad.action_slot = made["idle"]
    heel, ball = soles["r"][:2]
    # In the game's axes: height first, then backwards.
    ob["soles"] = [float(k) for k in (0.5 * (heel[0] + ball[0]), heel[2], -heel[1], ball[2], -ball[1])]
    ob["speeds"] = [WALK_SPEED * pace, RUN_SPEED * pace]
    return ob
