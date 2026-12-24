import type { Ring } from "../../../app/game/contracts";
import { CELL, CORE, GRID, RIM } from "./btm";

/** Row 0 is north, column 0 west; cell (r, c) covers [c, c+1) x [r, r+1) times CELL, from -REACH. */
export type Mask = Uint8Array;

export const cellOf = (v: number) => Math.floor((v + CORE) / CELL) + RIM;

/** Visits the cells whose centre is inside the polygon (even-odd over all rings). */
export function fillRings(rings: Ring[], visit: (index: number) => void): void {
  let z0 = Infinity;
  let z1 = -Infinity;
  for (const r of rings)
    for (let i = 1; i < r.length; i += 2) {
      z0 = Math.min(z0, r[i]!);
      z1 = Math.max(z1, r[i]!);
    }
  const r0 = Math.max(0, cellOf(z0));
  const r1 = Math.min(GRID - 1, cellOf(z1));
  const xs: number[] = [];
  for (let row = r0; row <= r1; row++) {
    const z = (row - RIM + 0.5) * CELL - CORE;
    xs.length = 0;
    for (const r of rings)
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const zi = r[i + 1]!;
        const zj = r[j + 1]!;
        if (zi > z !== zj > z) xs.push(((r[j]! - r[i]!) * (z - zi)) / (zj - zi) + r[i]!);
      }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k]! + CORE) / CELL - 0.5) + RIM);
      const c1 = Math.min(GRID - 1, Math.ceil((xs[k + 1]! + CORE) / CELL - 0.5) - 1 + RIM);
      for (let c = c0; c <= c1; c++) visit(row * GRID + c);
    }
  }
}

/** 4-connected flood fill of `open` cells (1) from the seeds; returns the filled mask. */
export function flood(open: Mask, seeds: Iterable<number>): Mask {
  const out = new Uint8Array(open.length);
  const stack: number[] = [];
  for (const s of seeds)
    if (open[s] && !out[s]) {
      out[s] = 1;
      stack.push(s);
    }
  while (stack.length) {
    const i = stack.pop()!;
    const c = i % GRID;
    if (c > 0 && open[i - 1] && !out[i - 1]) stack.push(mark(out, i - 1));
    if (c < GRID - 1 && open[i + 1] && !out[i + 1]) stack.push(mark(out, i + 1));
    if (i >= GRID && open[i - GRID] && !out[i - GRID]) stack.push(mark(out, i - GRID));
    if (i < open.length - GRID && open[i + GRID] && !out[i + GRID]) stack.push(mark(out, i + GRID));
  }
  return out;
}

/** Square dilation by `r` cells: two running passes per axis, independent of r. */
export function dilate(m: Mask, r: number): Mask {
  const run = (src: Mask, stride: number, line: number): Mask => {
    const dst = new Uint8Array(src.length);
    for (let a = 0; a < GRID; a++) {
      const base = a * line;
      let last = -Infinity;
      for (let b = 0; b < GRID; b++) {
        if (src[base + b * stride]) last = b;
        if (b - last <= r) dst[base + b * stride] = 1;
      }
      last = Infinity;
      for (let b = GRID - 1; b >= 0; b--) {
        if (src[base + b * stride]) last = b;
        if (last - b <= r) dst[base + b * stride] = 1;
      }
    }
    return dst;
  };
  return run(run(m, 1, GRID), GRID, 1);
}

function mark(m: Mask, i: number): number {
  m[i] = 1;
  return i;
}

/** Boundaries of the 1-cells as closed rings along cell edges, in metres. Orientation is left to the caller. */
export function trace(mask: Mask): Ring[] {
  // Edges run with the filled cell on their right; each lattice point stores its outgoing directions as bits.
  const W = GRID + 1;
  const out = new Uint8Array(W * W);
  const at = (r: number, c: number) => (r >= 0 && c >= 0 && r < GRID && c < GRID ? mask[r * GRID + c]! : 0);
  for (let r = 0; r <= GRID; r++)
    for (let c = 0; c <= GRID; c++) {
      const here = at(r, c);
      const up = at(r - 1, c);
      const left = at(r, c - 1);
      if (here && !up) out[r * W + c]! |= 1; // east
      if (!here && up) out[r * W + c + 1]! |= 4; // west
      if (here && !left) out[(r + 1) * W + c]! |= 8; // north
      if (!here && left) out[r * W + c]! |= 2; // south
    }
  const step = [1, W, -1, -W];
  const rings: Ring[] = [];
  for (let start = 0; start < out.length; start++) {
    while (out[start]) {
      const ring: Ring = [];
      const first = Math.log2(out[start]! & -out[start]!);
      let p = start;
      let dir = first;
      let previous = -1;
      while (dir >= 0) {
        if (dir !== previous) ring.push(((p % W) - RIM) * CELL - CORE, (Math.floor(p / W) - RIM) * CELL - CORE);
        out[p]! &= ~(1 << dir);
        p += step[dir]!;
        previous = dir;
        // Turning right at a saddle keeps diagonal neighbours apart, matching the 4-connected flood.
        dir = -1;
        for (const d of [(previous + 1) & 3, previous, (previous + 3) & 3]) {
          if (p === start && d === first) break;
          if (out[p]! & (1 << d)) {
            dir = d;
            break;
          }
        }
      }
      rings.push(ring);
    }
  }
  return rings;
}
