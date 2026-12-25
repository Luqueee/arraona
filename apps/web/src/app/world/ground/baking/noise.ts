import sharp from "sharp";

import { OUT } from "./output";
import { step, type Field } from "./pixels";
/** Reproduce the same tile from a fixed seed. */
export function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Tileable value noise, 0-1, with `cells` lattice cells across. */
export function valueNoise(size: number, cells: number, seed: number): Field {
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

/** Accumulate octaves with decreasing weight, normalized to unit amplitude. */
export function fractal(size: number, cells: number, octaves: number, seed: number, gain = 0.5): Field {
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

/** Pack independent noise fields in a lossless tile. */
export async function noise() {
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
