/** Distance from a point to a box. */
export function away({ x, y, z }: { x: number; y: number; z: number }, min: readonly number[], max: readonly number[]) {
  return Math.hypot(
    Math.max(min[0]! - x, 0, x - max[0]!),
    Math.max(min[1]! - y, 0, y - max[1]!),
    Math.max(min[2]! - z, 0, z - max[2]!),
  );
}
