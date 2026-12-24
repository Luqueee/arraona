import type { Ring } from "../../../app/game/contracts";

export interface Box {
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Polygon {
  ring: Ring;
  holes: Ring[];
}

/** Shoelace area, positive when counter-clockwise seen from above with north up (north is -z). */
export function signedArea(r: Ring): number {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[i]! * r[j + 1]! - r[j]! * r[i + 1]!;
  return a / 2;
}

export function centroid(r: Ring): [number, number] {
  let a = 0;
  let cx = 0;
  let cz = 0;
  const ox = r[0]!;
  const oz = r[1]!;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i]! - ox;
    const zi = r[i + 1]! - oz;
    const xj = r[j]! - ox;
    const zj = r[j + 1]! - oz;
    const f = xi * zj - xj * zi;
    a += f;
    cx += (xi + xj) * f;
    cz += (zi + zj) * f;
  }
  return a === 0 ? [ox, oz] : [ox + cx / (3 * a), oz + cz / (3 * a)];
}

export function bounds(r: Ring): Box {
  const b = { x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
  for (let i = 0; i < r.length; i += 2) {
    b.x0 = Math.min(b.x0, r[i]!);
    b.x1 = Math.max(b.x1, r[i]!);
    b.z0 = Math.min(b.z0, r[i + 1]!);
    b.z1 = Math.max(b.z1, r[i + 1]!);
  }
  return b;
}

export function reverse(r: Ring): Ring {
  const out: Ring = [];
  for (let i = r.length - 2; i >= 0; i -= 2) out.push(r[i]!, r[i + 1]!);
  return out;
}

export function inRing(r: Ring, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const zi = r[i + 1]!;
    const zj = r[j + 1]!;
    if (zi > z !== zj > z && x < ((r[j]! - r[i]!) * (z - zi)) / (zj - zi) + r[i]!) inside = !inside;
  }
  return inside;
}

export const inPolygon = (p: Polygon, x: number, z: number) =>
  inRing(p.ring, x, z) && !p.holes.some((h) => inRing(h, x, z));

export function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  const t = l2 === 0 ? 0 : Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / l2));
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

export function ringDistance(r: Ring, x: number, z: number): number {
  let d = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
    d = Math.min(d, segmentDistance(x, z, r[j]!, r[j + 1]!, r[i]!, r[i + 1]!));
  return d;
}

/** Distance from an interior point to the closest wall, holes included. */
export const wallDistance = (p: Polygon, x: number, z: number) =>
  p.holes.reduce((d, h) => Math.min(d, ringDistance(h, x, z)), ringDistance(p.ring, x, z));

const MERGE = 0.03;
const COLLINEAR = 0.025;

/** Removes repeated, collinear and spike vertices; null when nothing with an area is left. */
export function cleanRing(raw: Ring, counterClockwise: boolean): Ring | null {
  let r = raw.slice();
  for (let changed = true; changed;) {
    changed = false;
    const out: Ring = [];
    const n = r.length / 2;
    if (n < 3) return null;
    for (let i = 0; i < n; i++) {
      const x = r[2 * i]!;
      const z = r[2 * i + 1]!;
      const k = out.length;
      const px = k ? out[k - 2]! : r[2 * n - 2]!;
      const pz = k ? out[k - 1]! : r[2 * n - 1]!;
      const q = 2 * ((i + 1) % n);
      const nx = r[q]!;
      const nz = r[q + 1]!;
      const base = Math.hypot(nx - px, nz - pz);
      const height = base > 0 ? Math.abs((nx - px) * (z - pz) - (nz - pz) * (x - px)) / base : 0;
      if (Math.hypot(x - px, z - pz) < MERGE || base < MERGE || height < COLLINEAR) {
        // One removal per neighbourhood and pass, so a gentle curve is not eaten whole.
        changed = true;
        out.push(...r.slice(2 * i + 2));
        break;
      }
      out.push(x, z);
    }
    r = out;
  }
  const area = signedArea(r);
  if (Math.abs(area) < 0.5) return null;
  return area > 0 === counterClockwise ? r : reverse(r);
}

function properCross(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
  dx: number,
  dz: number,
): boolean {
  const o = (px: number, pz: number, qx: number, qz: number, rx: number, rz: number) =>
    Math.sign((qx - px) * (rz - pz) - (qz - pz) * (rx - px));
  return (
    o(ax, az, bx, bz, cx, cz) * o(ax, az, bx, bz, dx, dz) < 0 &&
    o(cx, cz, dx, dz, ax, az) * o(cx, cz, dx, dz, bx, bz) < 0
  );
}

export function selfIntersects(r: Ring): boolean {
  const n = r.length / 2;
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    for (let j = i + 2; j < n; j++) {
      const j2 = (j + 1) % n;
      if (j2 === i) continue;
      if (
        properCross(
          r[2 * i]!,
          r[2 * i + 1]!,
          r[2 * i2]!,
          r[2 * i2 + 1]!,
          r[2 * j]!,
          r[2 * j + 1]!,
          r[2 * j2]!,
          r[2 * j2 + 1]!,
        )
      )
        return true;
    }
  }
  return false;
}

/** Uniform grid over item boxes. */
export class Grid<T> {
  private readonly cells = new Map<number, T[]>();
  constructor(private readonly size = 10) {}

  private each(b: Box, visit: (key: number) => void) {
    const s = this.size;
    for (let j = Math.floor(b.z0 / s); j <= Math.floor(b.z1 / s); j++)
      for (let i = Math.floor(b.x0 / s); i <= Math.floor(b.x1 / s); i++) visit((j + 5000) * 10000 + i + 5000);
  }

  add(b: Box, item: T) {
    this.each(b, (k) => {
      const c = this.cells.get(k);
      if (c) c.push(item);
      else this.cells.set(k, [item]);
    });
  }

  query(b: Box): Set<T> {
    const out = new Set<T>();
    this.each(b, (k) => {
      for (const item of this.cells.get(k) ?? []) out.add(item);
    });
    return out;
  }
}

export function percentile(sorted: ArrayLike<number>, p: number): number {
  const f = (sorted.length - 1) * p;
  const i = Math.floor(f);
  const a = sorted[i]!;
  return a + (sorted[Math.min(sorted.length - 1, i + 1)]! - a) * (f - i);
}

/** Unit vector to three.js rotation.y whose forward (-Z) points along it. */
export const headingOf = (dx: number, dz: number) => Math.atan2(-dx, -dz);
