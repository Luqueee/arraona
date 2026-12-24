import { type CellId, cellCentre, HALF } from "@arraona/shared";

/** Outer limits of the cells that exist. */
export function boundsOf(known: readonly CellId[]) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const id of known) {
    const { x, z } = cellCentre(id);
    minX = Math.min(minX, x - HALF);
    minZ = Math.min(minZ, z - HALF);
    maxX = Math.max(maxX, x + HALF);
    maxZ = Math.max(maxZ, z + HALF);
  }
  return { minX, minZ, maxX, maxZ };
}
