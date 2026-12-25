import type { Network } from "@arraona/traffic";

/** Finds the last crossing whose footprint contains a point. */
export function crossingAt(zebras: Network["zebras"], x: number, z: number): number {
  for (let i = zebras.length - 1; i >= 0; i--) {
    const c = zebras[i]!;
    const dx = x - c.x;
    const dz = z - c.z;
    const along = c.length / 2 + 0.8;
    const across = c.width / 2 + 0.4;
    const reach = along + across;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
    const sin = Math.sin(c.heading);
    const cos = Math.cos(c.heading);
    if (Math.abs(dx * sin + dz * cos) < along && Math.abs(dx * cos - dz * sin) < across) return i;
  }
  return -1;
}

/** Returns where a movement clears another, or -1 if they do not conflict. */
export function conflict({ junction, conflictAt, size, conflicts, index }: Network, a: number, b: number): number {
  const j = junction[a]!;
  return conflicts[conflictAt[j]! + index[a]! * size[j]! + index[b]!]!;
}
