import { fractal } from "./noise";
import { saveColor, saveNormal } from "./output";
import { normals, paint, step } from "./pixels";
const size = 1024;
const cell = size / 4;
type Writer = (i: number, height: number, alpha: number, shade: number) => void;
/** Write the manhole relief at atlas pixel (x, y). */
function manhole(x: number, y: number, i: number, put: Writer) {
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
}

/** Write the grate relief at atlas pixel (x, y). */
function grate(x: number, y: number, i: number, put: Writer) {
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
}

/** Write the lid relief at atlas pixel (x, y). */
function lid(x: number, y: number, i: number, put: Writer) {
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
/** Cast iron: a round manhole cover, a gutter grate and a small utility lid. Cells match decals.ts. */
export async function covers() {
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
      if (x < 2 * cell && y < 2 * cell) manhole(x, y, i, put);
      else if (x >= 2 * cell && y < cell) grate(x, y, i, put);
      else if (x >= 2 * cell && x < 3 * cell && y < 2 * cell) lid(x, y, i, put);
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
