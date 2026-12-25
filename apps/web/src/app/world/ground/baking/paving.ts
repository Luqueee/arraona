import { fractal, random, valueNoise } from "./noise";
import { saveColor, saveNormal } from "./output";
import { normals, paint, step } from "./pixels";
import type { Field } from "./pixels";
/** Derive surface wear and per-tile colour and slope from fixed seeds. */
function cementFields(size: number, tiles: number) {
  const grain = fractal(size, 512, 2, 11);
  const blotch = fractal(size, 24, 5, 12);
  const wear = fractal(size, 10, 4, 13);
  const pit = valueNoise(size, 700, 14);
  const rand = random(15);
  const tone = Float32Array.from({ length: tiles * tiles }, () => rand());
  const tilt = Float32Array.from({ length: tiles * tiles * 3 }, () => rand() - 0.5);
  const groove = new Float32Array(size * size);
  return { grain, blotch, wear, pit, tone, tilt, groove };
}
/** Signed distance to the pad's rounded outline, negative inside. */
function padDistance(u: number, v: number, tile: number) {
  const qx = Math.abs((u % (tile / 2)) - tile / 4) - (tile / 4 - 0.0065 - 0.006);
  const qy = Math.abs((v % (tile / 2)) - tile / 4) - (tile / 4 - 0.0065 - 0.006);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(0, Math.max(qx, qy)) - 0.006;
}
/** Grey cement tile, 20 cm, relief of four square pads. The texture spans 2 m, ten tiles. */
export async function panot() {
  const size = 2048;
  const tiles = 10;
  const metres = 2;
  const pixel = metres / size;
  const TILE = 0.2;
  const height = new Float32Array(size * size);
  const color = new Uint8Array(size * size * 3);
  const { grain, blotch, wear, pit, tone, tilt, groove } = cementFields(size, tiles);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const px = (x + 0.5) * pixel;
      const py = (y + 0.5) * pixel;
      const id = Math.floor(py / TILE) * tiles + Math.floor(px / TILE);
      const u = px % TILE;
      const v = py % TILE;
      const joint = Math.min(u, v, TILE - u, TILE - v);
      const pad = padDistance(u, v, TILE);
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

/** Bake the continuous granite surface used for kerbs. */
export async function granite() {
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
export async function slabs() {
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
