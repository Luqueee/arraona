import type { Ring } from "@arraona/shared";
export function ringArea(r: Ring) {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j]! * r[i + 1]! - r[i]! * r[j + 1]!;
  return Math.abs(a / 2);
}
export function insideRing(ring: Ring, x: number, z: number) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) inside = !inside;
  }
  return inside;
}

export function ringDistance(ring: Ring, x: number, z: number) {
  let best = Infinity;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const dx = ring[i]! - ring[j]!;
    const dz = ring[i + 1]! - ring[j + 1]!;
    const t = Math.min(1, Math.max(0, ((x - ring[j]!) * dx + (z - ring[j + 1]!) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ring[j]! + dx * t - x, ring[j + 1]! + dz * t - z));
  }
  return best;
}
