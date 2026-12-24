"""Reader and forward kinematics for the CMU takes in cgspeed BVH form (metres, Y up)."""
import numpy as np

# CMU stores lengths in inches / 0.45.
UNIT = 0.0254 / 0.45


def axis_rot(axis, deg):
    a = np.radians(deg)
    c, s, o, z = np.cos(a), np.sin(a), np.ones_like(a), np.zeros_like(a)
    m = {
        "X": [o, z, z, z, c, -s, z, s, c],
        "Y": [c, z, s, z, o, z, -s, z, c],
        "Z": [c, -s, z, s, c, z, z, z, o],
    }[axis]
    return np.stack(m, -1).reshape(a.shape + (3, 3))


class Bvh:
    def __init__(self, path):
        self.names, self.parents, self.offsets, self.channels = [], [], [], []
        stack, _end = [], False
        with open(path) as f:
            for line in f:
                t = line.split()
                if not t:
                    continue
                if t[0] in ("ROOT", "JOINT"):
                    self.names.append(t[1])
                    self.parents.append(stack[-1] if stack else -1)
                    self.channels.append([])
                    self.offsets.append(np.zeros(3))
                    stack.append(len(self.names) - 1)
                elif t[0] == "End":
                    stack.append(-2)
                elif t[0] == "OFFSET" and stack[-1] >= 0:
                    self.offsets[stack[-1]] = np.array(t[1:4], float) * UNIT
                elif t[0] == "CHANNELS":
                    self.channels[stack[-1]] = t[2:]
                elif t[0] == "}":
                    stack.pop()
                elif t[0] == "Frame" and t[1] == "Time:":
                    self.dt = float(t[2])
                    break
            data = np.array([l.split() for l in f if l.strip()], float)
        self.index = {n: i for i, n in enumerate(self.names)}
        self.root = np.zeros((len(data), 3))
        self.local = np.zeros((len(data), len(self.names), 3, 3))
        c = 0
        for j, chans in enumerate(self.channels):
            r = np.broadcast_to(np.eye(3), (len(data), 3, 3))
            for ch in chans:
                if ch.endswith("position"):
                    self.root[:, "XYZ".index(ch[0])] = data[:, c] * UNIT
                else:
                    r = r @ axis_rot(ch[0], data[:, c])
                c += 1
            self.local[:, j] = r

    def fk(self, local=None, root=None):
        """World rotations (F, J, 3, 3) and positions (F, J, 3)."""
        local = self.local if local is None else local
        root = self.root if root is None else root
        rot = np.empty_like(local)
        pos = np.empty(local.shape[:3])
        for j, p in enumerate(self.parents):
            if p < 0:
                rot[:, j], pos[:, j] = local[:, j], root
            else:
                rot[:, j] = rot[:, p] @ local[:, j]
                pos[:, j] = pos[:, p] + rot[:, p] @ self.offsets[j]
        return rot, pos
