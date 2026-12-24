// Bakes public/textures/ground. Run with `bun apps/web/src/app/world/ground/bake-textures.ts`; the game never imports it.
//   *_c.webp   sRGB colour, ambient occlusion baked in
//   *_n.jpg    normal x and y (OpenGL) in red and green, roughness in blue
//   noise.webp three independent tileable noises
// Poly Haven sources are cached in data/cache/ground.
import { mkdir } from "node:fs/promises";
import sharp from "sharp";

const OUT = "public/textures/ground";
const CACHE = "data/cache/ground";
const HEADERS = { "User-Agent": "arraona-build" };

type Field = Float32Array;
type FileTree = Record<string, Record<string, Record<string, { url: string }>>>;

async function source(id: string, map: "Diffuse" | "nor_gl" | "arm"): Promise<string> {
  const ext = map === "nor_gl" ? "png" : "jpg";
  const path = `${CACHE}/${id}_${{ Diffuse: "diff", nor_gl: "nor", arm: "arm" }[map]}.${ext}`;
  if (await Bun.file(path).exists()) return path;
  const files = (await (await fetch(`https://api.polyhaven.com/files/${id}`, { headers: HEADERS })).json()) as FileTree;
  const url = files[map]?.["2k"]?.[ext]?.url;
  if (!url) throw new Error(`Poly Haven has no ${map} for ${id}`);
  await Bun.write(path, await (await fetch(url, { headers: HEADERS })).arrayBuffer());
  return path;
}

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const step = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

async function saveColor(name: string, size: number, rgb: Uint8Array, quality: number, channels: 3 | 4 = 3) {
  await sharp(rgb, { raw: { width: size, height: size, channels } })
    .webp({ quality, effort: 6, smartSubsample: true })
    .toFile(`${OUT}/${name}_c.webp`);
}
async function saveNormal(name: string, size: number, rgb: Uint8Array, quality = 88) {
  await sharp(rgb, { raw: { width: size, height: size, channels: 3 } })
    .jpeg({ quality, chromaSubsampling: "4:4:4", mozjpeg: true })
    .toFile(`${OUT}/${name}_n.jpg`);
}

/** Tileable box blur of one interleaved channel, three passes. */
function blurred(src: Float32Array, size: number, radius: number): Float32Array {
  let from = src;
  for (let pass = 0; pass < 6; pass++) {
    const stride = pass % 2 ? size : 1;
    const across = pass % 2 ? 1 : size;
    const to = new Float32Array(size * size);
    for (let a = 0; a < size; a++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) sum += from[a * across + ((k + size) % size) * stride]!;
      for (let b = 0; b < size; b++) {
        to[a * across + b * stride] = sum / (2 * radius + 1);
        sum +=
          from[a * across + ((b + radius + 1) % size) * stride]! -
          from[a * across + ((b - radius + size) % size) * stride]!;
      }
    }
    from = to;
  }
  return from;
}

/**
 * Scales a photo so its mean linear colour becomes `mean`, keeping `keep` of its own hue variation. Light and dark
 * areas wider than a tenth of the picture are evened out: seen from above they are what gives the repetition away.
 */
async function photo(name: string, id: string, size: number, mean: [number, number, number], keep = 1, even = 0.85) {
  const raw = (path: string) =>
    sharp(path).resize(size, size, { kernel: "lanczos3" }).removeAlpha().toColourspace("srgb").raw().toBuffer();
  const [color, normal, arm] = await Promise.all([
    raw(await source(id, "Diffuse")),
    raw(await source(id, "nor_gl")),
    raw(await source(id, "arm")),
  ]);
  const average = [0, 0, 0];
  for (let i = 0; i < color.length; i++) average[i % 3]! += toLinear(color[i]! / 255) / (size * size);
  const grey = (average[0]! + average[1]! + average[2]!) / 3;
  const light = new Float32Array(size * size);
  for (let i = 0; i < color.length; i++) light[Math.floor(i / 3)]! += toLinear(color[i]! / 255) / 3 / grey;
  const broad = blurred(light, size, Math.round(size / 40));
  const out = new Uint8Array(color.length);
  const nr = new Uint8Array(color.length);
  for (let i = 0; i < color.length; i += 3) {
    const ao = 0.4 + (0.6 * arm[i]!) / 255;
    const own = [0, 1, 2].map((k) => toLinear(color[i + k]! / 255));
    const luma = (own[0]! + own[1]! + own[2]!) / 3 / grey;
    for (let k = 0; k < 3; k++) {
      const relative = (own[k]! / average[k]!) * keep + luma * (1 - keep);
      out[i + k] = Math.round(255 * toSrgb(clamp((mean[k]! * relative * ao) / broad[i / 3]! ** even)));
    }
    nr[i] = normal[i]!;
    nr[i + 1] = normal[i + 1]!;
    nr[i + 2] = arm[i + 1]!;
  }
  await saveColor(name, size, out, 82);
  await saveNormal(name, size, nr);
}

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise, 0-1, with `cells` lattice cells across. */
function valueNoise(size: number, cells: number, seed: number): Field {
  const rand = random(seed);
  const lattice = Float32Array.from({ length: cells * cells }, rand);
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    const fy = (y / size) * cells;
    const iy = Math.floor(fy);
    const v = step(0, 1, fy - iy);
    for (let x = 0; x < size; x++) {
      const fx = (x / size) * cells;
      const ix = Math.floor(fx);
      const u = step(0, 1, fx - ix);
      const at = (i: number, j: number) => lattice[((iy + j) % cells) * cells + ((ix + i) % cells)]!;
      out[y * size + x] = (at(0, 0) * (1 - u) + at(1, 0) * u) * (1 - v) + (at(0, 1) * (1 - u) + at(1, 1) * u) * v;
    }
  }
  return out;
}

function fractal(size: number, cells: number, octaves: number, seed: number, gain = 0.5): Field {
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o++) {
    const layer = valueNoise(size, cells << o, seed + o * 101);
    for (let i = 0; i < out.length; i++) out[i]! += layer[i]! * amplitude;
    total += amplitude;
    amplitude *= gain;
  }
  for (let i = 0; i < out.length; i++) out[i]! /= total;
  return out;
}

/** height and metres per pixel to a normal map with roughness in blue. */
function normals(height: Field, size: number, pixel: number, roughness: (i: number) => number): Uint8Array {
  const out = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    const up = ((y + size - 1) % size) * size;
    const down = ((y + 1) % size) * size;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const gx = (height[y * size + ((x + 1) % size)]! - height[y * size + ((x + size - 1) % size)]!) / (2 * pixel);
      const gy = (height[up + x]! - height[down + x]!) / (2 * pixel);
      const scale = 1 / Math.hypot(gx, gy, 1);
      out[i * 3] = Math.round((-gx * scale * 0.5 + 0.5) * 255);
      out[i * 3 + 1] = Math.round((-gy * scale * 0.5 + 0.5) * 255);
      out[i * 3 + 2] = Math.round(clamp(roughness(i)) * 255);
    }
  }
  return out;
}

const paint = (out: Uint8Array, at: number, r: number, g: number, b: number) => {
  out[at] = Math.round(255 * toSrgb(clamp(r)));
  out[at + 1] = Math.round(255 * toSrgb(clamp(g)));
  out[at + 2] = Math.round(255 * toSrgb(clamp(b)));
};

/** Grey cement tile, 20 cm, relief of four square pads. The texture spans 2 m, ten tiles. */
async function panot() {
  const size = 2048;
  const tiles = 10;
  const metres = 2;
  const pixel = metres / size;
  const TILE = 0.2;
  const height = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 3);
  const grain = fractal(size, 512, 2, 11);
  const blotch = fractal(size, 24, 5, 12);
  const wear = fractal(size, 10, 4, 13);
  const pit = valueNoise(size, 700, 14);
  const rand = random(15);
  const tone = Float32Array.from({ length: tiles * tiles }, () => rand());
  const tilt = Float32Array.from({ length: tiles * tiles * 3 }, () => rand() - 0.5);
  const groove = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const px = (x + 0.5) * pixel;
      const py = (y + 0.5) * pixel;
      const id = Math.floor(py / TILE) * tiles + Math.floor(px / TILE);
      const u = px % TILE;
      const v = py % TILE;
      const joint = Math.min(u, v, TILE - u, TILE - v);
      // Distance from the pad's rounded square outline, negative inside.
      const qx = Math.abs((u % (TILE / 2)) - TILE / 4) - (TILE / 4 - 0.0065 - 0.006);
      const qy = Math.abs((v % (TILE / 2)) - TILE / 4) - (TILE / 4 - 0.0065 - 0.006);
      const pad = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(0, Math.max(qx, qy)) - 0.006;
      const worn = 0.6 + 0.4 * step(0.35, 0.6, wear[i]!);
      const raised = 1 - step(-0.004, 0.0025, pad);
      const open = step(0.0012, 0.003, joint);
      const chip = step(0.8, 0.9, pit[i]!) * 0.0004;
      height[i] =
        raised * 0.0028 * worn -
        (1 - open) * 0.003 -
        chip +
        (grain[i]! - 0.5) * 0.0007 +
        (tilt[id * 3]! * (u - TILE / 2) + tilt[id * 3 + 1]! * (v - TILE / 2)) * 0.012;
      const dirt = (1 - raised) * 0.3 + (1 - open) * 0.5;
      groove[i] = dirt;
      const base =
        0.3 *
        (0.96 + 0.08 * tone[id]!) *
        (0.86 + 0.28 * blotch[i]!) *
        (0.86 + 0.28 * grain[i]!) *
        (1 - dirt) *
        (1 - chip * 500);
      const warm = 1 + 0.05 * tilt[id * 3 + 2]!;
      paint(color, i * 3, base * 1.02 * warm, base * 0.985, (base * 0.92) / warm);
    }
  }
  await saveColor("panot", size, color, 80);
  await saveNormal(
    "panot",
    size,
    normals(height, size, pixel, (i) => 0.82 + groove[i]! * 0.25 - (blotch[i]! - 0.5) * 0.2),
    86,
  );
}

/** Speckled grey granite: feldspar, quartz and mica grains. Returns linear colour multipliers around 1. */
function graniteGrain(size: number, metres: number, seed: number): Field {
  const coarse = valueNoise(size, Math.round(metres / 0.005), seed);
  const fine = valueNoise(size, Math.round(metres / 0.0026), seed + 1);
  const cloud = fractal(size, 6, 4, seed + 2);
  const out = new Float32Array(size * size);
  for (let i = 0; i < out.length; i++) {
    const mica = step(0.68, 0.8, fine[i]! * 0.7 + coarse[i]! * 0.3);
    const feldspar = step(0.6, 0.75, coarse[i]!);
    out[i] = (0.92 + 0.28 * feldspar + 0.12 * (fine[i]! - 0.5)) * (1 - 0.6 * mica) * (0.85 + 0.3 * cloud[i]!);
  }
  return out;
}

async function granite() {
  const size = 1024;
  const metres = 1;
  const grain = graniteGrain(size, metres, 21);
  const rough = fractal(size, 90, 3, 25);
  const height = Float32Array.from(rough, (v, i) => v * 0.0022 + grain[i]! * 0.0003);
  const color = new Uint8Array(size * size * 3);
  for (let i = 0; i < grain.length; i++) paint(color, i * 3, 0.345 * grain[i]!, 0.335 * grain[i]!, 0.32 * grain[i]!);
  await saveColor("kerb", size, color, 82);
  await saveNormal(
    "kerb",
    size,
    normals(height, size, metres / size, (i) => 0.78 + (rough[i]! - 0.5) * 0.3),
    86,
  );
}

/** Flamed granite slabs, 60 x 40 cm in a running bond. The texture spans 2.4 m. */
async function slabs() {
  const size = 2048;
  const metres = 2.4;
  const pixel = metres / size;
  const grain = graniteGrain(size, metres, 31);
  const rough = fractal(size, 220, 3, 35);
  const stain = fractal(size, 8, 5, 36);
  const rand = random(37);
  const tone = Float32Array.from({ length: 6 * 4 * 4 }, () => rand());
  const height = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 3);
  for (let y = 0; y < size; y++) {
    const py = (y + 0.5) * pixel;
    const row = Math.floor(py / 0.4);
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const px = ((x + 0.5) * pixel + (row % 2) * 0.3) % metres;
      const slab = (row * 4 + Math.floor(px / 0.6)) * 4;
      const u = px % 0.6;
      const v = py % 0.4;
      const joint = Math.min(u, 0.6 - u, v, 0.4 - v) + (rough[i]! - 0.5) * 0.0025;
      const open = step(0.002, 0.0045, joint);
      const arris = step(0.002, 0.01, joint);
      height[i] =
        arris * 0.0035 +
        rough[i]! * 0.0011 +
        ((tone[slab + 1]! - 0.5) * (u - 0.3) + (tone[slab + 2]! - 0.5) * (v - 0.2)) * 0.008;
      const base =
        0.33 *
        (0.95 + 0.1 * tone[slab]!) *
        grain[i]! *
        (0.86 + 0.28 * stain[i]!) *
        (0.4 + 0.6 * open) *
        (0.9 + 0.1 * arris);
      const warm = 0.98 + 0.06 * tone[slab + 3]!;
      paint(color, i * 3, base * 1.02 * warm, base * 0.98, (base * 0.93) / warm);
    }
  }
  await saveColor("stone", size, color, 80);
  await saveNormal(
    "stone",
    size,
    normals(height, size, pixel, (i) => 0.74 + (stain[i]! - 0.5) * 0.25),
    86,
  );
}

async function noise() {
  const size = 256;
  const layers = [fractal(size, 4, 5, 41, 0.55), fractal(size, 4, 5, 51, 0.55), fractal(size, 16, 4, 61, 0.6)];
  const out = new Uint8Array(size * size * 3);
  layers.forEach((layer, k) => {
    let lo = 1;
    let hi = 0;
    for (const v of layer) {
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    layer.forEach((v, i) => {
      out[i * 3 + k] = Math.round(((v - lo) / (hi - lo)) * 255);
    });
  });
  await sharp(out, { raw: { width: size, height: size, channels: 3 } })
    .webp({ lossless: true })
    .toFile(`${OUT}/noise.webp`);
}

/** Cast iron: a round manhole cover, a gutter grate and a small utility lid. Cells match decals.ts. */
async function covers() {
  const size = 1024;
  const cell = size / 4;
  const height = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 4);
  const rust = fractal(size, 12, 5, 71);
  const grain = fractal(size, 256, 2, 72);
  const roughness = new Float32Array(size * size).fill(0.9);
  const put = (i: number, h: number, alpha: number, shade: number) => {
    height[i] = h + (grain[i]! - 0.5) * 0.0005;
    const r = step(0.45, 0.75, rust[i]!);
    // Traffic polishes what stands proud; dirt fills what does not.
    const polish = step(0.0035, 0.006, h);
    const base = (0.05 + 0.075 * polish) * shade * (0.8 + 0.4 * grain[i]!);
    paint(color, i * 4, base * (1 + 0.5 * r), base * (1 + 0.12 * r), base * (1 - 0.15 * r));
    color[i * 4 + 3] = Math.round(255 * alpha);
    roughness[i] = 0.82 - 0.3 * polish + 0.12 * r;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (x < 2 * cell && y < 2 * cell) {
        const pixel = 0.66 / (2 * cell);
        const px = (x + 0.5) * pixel - 0.33;
        const py = (y + 0.5) * pixel - 0.33;
        const r = Math.hypot(px, py);
        const alpha = 1 - step(0.32, 0.324, r);
        const frame = step(0.291, 0.294, r);
        const gap = step(0.283, 0.286, r) * (1 - frame);
        const ring = step(0.225, 0.229, r) * (1 - step(0.243, 0.247, r));
        // Outside the ring: radial ribs. Inside: a lattice of small lozenges around a plain boss.
        const sector = ((Math.atan2(py, px) / (2 * Math.PI) + 1) * 28) % 1;
        const rib =
          step(0.24, 0.3, sector) * (1 - step(0.7, 0.76, sector)) * step(0.249, 0.252, r) * (1 - step(0.275, 0.278, r));
        const a = Math.abs((((px + py) / 0.034 + 100) % 1) - 0.5);
        const b = Math.abs((((px - py) / 0.034 + 100) % 1) - 0.5);
        const lozenge = (1 - step(0.27, 0.33, Math.max(a, b))) * (1 - step(0.212, 0.216, r)) * step(0.052, 0.055, r);
        const boss = 1 - step(0.041, 0.044, r);
        const hole = 1 - step(0.011, 0.013, Math.hypot(Math.abs(px) - 0.19, py));
        const relief = Math.max(frame, ring, rib, lozenge, boss * 0.9) * 0.006 * (1 - hole);
        put(i, relief - gap * 0.008 - hole * 0.01, alpha, (1 - 0.75 * gap) * (1 - 0.85 * hole));
      } else if (x >= 2 * cell && y < cell) {
        const pixel = 0.72 / (2 * cell);
        const px = (x - 2 * cell + 0.5) * pixel;
        const py = (y + 0.5) * pixel;
        const edge = Math.min(px, py, 0.72 - px, 0.36 - py);
        const alpha = step(0.004, 0.008, edge);
        const frame = 1 - step(0.028, 0.031, edge);
        const middle = 1 - step(0.011, 0.014, Math.abs(py - 0.18));
        const bar = ((px + py * 0.35) / 0.045) % 1;
        const slot = step(0.3, 0.38, bar) * (1 - step(0.88, 0.96, bar)) * (1 - middle) * (1 - frame);
        put(i, (1 - slot) * 0.006 - slot * 0.012, alpha, 1 - 0.93 * slot);
      } else if (x >= 2 * cell && x < 3 * cell && y < 2 * cell) {
        const pixel = 0.62 / cell;
        const px = (x - 2 * cell + 0.5) * pixel;
        const py = (y - cell + 0.5) * pixel;
        const edge = Math.min(px, py, 0.62 - px, 0.62 - py);
        const alpha = step(0.003, 0.008, edge);
        const frame = 1 - step(0.03, 0.034, edge);
        const gap = step(0.03, 0.034, edge) * (1 - step(0.039, 0.043, edge));
        const seam = 1 - step(0.003, 0.005, Math.abs(px - 0.31));
        const c = (px / 0.03 + 100) % 1;
        const d = (py / 0.03 + 100) % 1;
        const stud = 1 - step(0.26, 0.34, Math.hypot(c - 0.5, d - 0.5));
        const field = step(0.06, 0.064, edge);
        const relief = Math.max(frame, stud * field, 1 - step(0.055, 0.06, edge)) * 0.006;
        put(i, relief - (gap + seam) * 0.008, alpha, 1 - 0.75 * Math.min(1, gap + seam));
      }
    }
  }
  await saveColor("covers", size, color, 88, 4);
  await saveNormal(
    "covers",
    size,
    normals(height, size, 0.66 / 512, (i) => roughness[i]!),
    90,
  );
}

await mkdir(OUT, { recursive: true });
await mkdir(CACHE, { recursive: true });
await Promise.all([
  photo("asphalt", "asphalt_04", 2048, [0.128, 0.126, 0.122], 0.6),
  photo("cracks", "asphalt_02", 2048, [0.112, 0.111, 0.108], 0.6),
  photo("cobble", "cobblestone_04", 1024, [0.19, 0.182, 0.17], 0.8),
  photo("concrete", "concrete_floor_worn_001", 1024, [0.33, 0.32, 0.295], 0.5),
  photo("soil", "dirt", 1024, [0.33, 0.235, 0.145], 0.8),
  photo("grass", "leafy_grass", 1024, [0.085, 0.115, 0.032], 0.75),
]);
await panot();
await granite();
await slabs();
await noise();
await covers();
