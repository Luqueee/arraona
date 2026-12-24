"""Texture work in numpy. Arrays are float (H, W, C) with row 0 at v = 0, holding stored (not linearised) values."""
import os

import bpy
import numpy as np


def load(path):
    im = bpy.data.images.load(path, check_existing=False)
    w, h = im.size
    a = np.empty(w * h * im.channels, np.float32)
    im.pixels.foreach_get(a)
    a = a.reshape(h, w, im.channels)
    bpy.data.images.remove(im)
    return a


def save(a, path, quality=88):
    a = np.clip(np.asarray(a, np.float32), 0, 1)
    if a.ndim == 2:
        a = np.repeat(a[..., None], 3, 2)
    h, w, c = a.shape
    im = bpy.data.images.new(os.path.basename(path), w, h, alpha=c == 4)
    im.colorspace_settings.name = "sRGB"
    full = np.ones((h, w, 4), np.float32)
    full[..., :c] = a
    if c == 4:
        im.alpha_mode = "CHANNEL_PACKED"
    im.pixels.foreach_set(full.ravel())
    im.file_format = "WEBP"
    im.save(filepath=path, quality=quality)
    bpy.data.images.remove(im)
    return path


def blur(a, sigma):
    """Periodic Gaussian blur."""
    if sigma <= 0:
        return a
    h, w = a.shape[:2]
    fy, fx = np.fft.fftfreq(h)[:, None], np.fft.rfftfreq(w)[None]
    k = np.exp(-2 * (np.pi * sigma) ** 2 * (fx**2 + fy**2))
    if a.ndim == 3:
        k = k[..., None]
    return np.fft.irfft2(np.fft.rfft2(a, axes=(0, 1)) * k, s=(h, w), axes=(0, 1)).astype(np.float32)


def noise(size, sigma, seed):
    """Band of smooth periodic noise, unit variance."""
    n = blur(np.random.default_rng(seed).normal(size=(size, size)).astype(np.float32), sigma)
    return (n - n.mean()) / n.std()


def sample(a, u, v):
    """Bicubic (Catmull-Rom) lookup with clamped edges."""
    h, w = a.shape[:2]
    x, y = u * w - 0.5, v * h - 0.5
    x0, y0 = np.floor(x).astype(int), np.floor(y).astype(int)
    fx, fy = (x - x0)[..., None], (y - y0)[..., None]

    def weights(t):
        return (
            ((-0.5 * t + 1) * t - 0.5) * t,
            (1.5 * t - 2.5) * t * t + 1,
            ((-1.5 * t + 2) * t + 0.5) * t,
            (0.5 * t - 0.5) * t * t,
        )

    wx, wy = weights(fx), weights(fy)
    out = 0
    for j in range(4):
        row = 0
        yy = np.clip(y0 + j - 1, 0, h - 1)
        for i in range(4):
            row = row + wx[i] * a[yy, np.clip(x0 + i - 1, 0, w - 1)]
        out = out + wy[j] * row
    return out.astype(np.float32)


def resize(a, size):
    k = a.shape[0] / size
    if k >= 2 and k == int(k):
        k = int(k)
        return a.reshape(size, k, size, k, -1).mean((1, 3))
    g = (np.arange(size) + 0.5) / size
    u, v = np.meshgrid(g, g)
    return sample(a, u, v)


def height_to_normal(h, texels):
    """h in units of `texels`: slope 1 equals one texel of height per texel. +Y up (OpenGL)."""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * texels
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 0.5 * texels
    n = np.stack([-gx, -gy, np.ones_like(h)], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def combine_normals(a, b):
    """Add the detail of b onto a (whiteout blending), both as unit vectors."""
    n = np.stack([a[..., 0] + b[..., 0], a[..., 1] + b[..., 1], a[..., 2] * b[..., 2]], -1)
    return n / np.linalg.norm(n, axis=-1, keepdims=True)


def encode(n):
    return n * 0.5 + 0.5


def decode(t):
    n = t[..., :3] * 2 - 1
    return n / np.maximum(np.linalg.norm(n, axis=-1, keepdims=True), 1e-6)


def raster(tri_uv, attributes, size, margin=6):
    """Interpolate per-corner attributes (T, 3, C) over UV triangles (T, 3, 2). Returns (map, mask)."""
    c = attributes.shape[2]
    out = np.zeros((size, size, c), np.float32)
    mask = np.zeros((size, size), bool)
    for uv, at in zip(tri_uv * size - 0.5, attributes):
        lo = np.maximum(np.floor(uv.min(0)).astype(int), 0)
        hi = np.minimum(np.ceil(uv.max(0)).astype(int), size - 1)
        if (hi < lo).any():
            continue
        x, y = np.meshgrid(np.arange(lo[0], hi[0] + 1), np.arange(lo[1], hi[1] + 1))
        a, b, d = uv
        det = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-9:
            continue
        s = ((x - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (y - a[1])) / det
        t = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det
        inside = (s >= -0.02) & (t >= -0.02) & (s + t <= 1.02)
        if not inside.any():
            continue
        s, t = s[inside][:, None], t[inside][:, None]
        out[y[inside], x[inside]] = at[0] * (1 - s - t) + at[1] * s + at[2] * t
        mask[y[inside], x[inside]] = True
    return dilate(out, mask, margin), mask


def dilate(a, mask, steps):
    a, mask = a.copy(), mask.copy()
    for _ in range(steps):
        acc, cnt = np.zeros_like(a), np.zeros(mask.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            m = np.roll(mask, (dy, dx), (0, 1))
            acc += np.roll(a, (dy, dx), (0, 1)) * (m[..., None] if a.ndim == 3 else m)
            cnt += m
        new = ~mask & (cnt > 0)
        a[new] = acc[new] / (cnt[new][:, None] if a.ndim == 3 else cnt[new])
        mask |= new
    return a


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def bake(low, kind, size, high=None, extrusion=0.012, samples=64, margin=8):
    """Cycles bake onto `low`'s active UV map: kind is 'AO' or 'NORMAL'."""
    from appearance import meshes as M

    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for device in prefs.devices:
        device.use = device.type == "METAL"
    scene.cycles.device = "GPU"
    im = bpy.data.images.new("bake", size, size, float_buffer=True)
    im.colorspace_settings.name = "Non-Color"
    old = list(low.data.materials)
    mat = bpy.data.materials.new("bake")
    mat.use_nodes = True
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = im
    mat.node_tree.nodes.active = node
    low.data.materials.clear()
    low.data.materials.append(mat)
    M.activate(low)
    if high:
        high.select_set(True)
    b = scene.render.bake
    b.use_selected_to_active = high is not None
    b.cage_extrusion = extrusion
    b.max_ray_distance = extrusion * 2.5
    b.margin = margin
    b.normal_space = "TANGENT"
    bpy.ops.object.bake(type=kind)
    a = np.empty(size * size * 4, np.float32)
    im.pixels.foreach_get(a)
    low.data.materials.clear()
    for m in old:
        low.data.materials.append(m)
    bpy.data.materials.remove(mat)
    bpy.data.images.remove(im)
    return a.reshape(size, size, 4)[..., :3]
