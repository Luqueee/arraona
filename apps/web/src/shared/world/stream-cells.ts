import { CELL, HALF, cellCentre, cellId, type CellId } from "@arraona/shared";
import type { Joined } from "@arraona/engine";
import { cells } from "./cells";

/** Distance from a point to a cell, 0 inside. */
export function distanceTo(id: CellId, x: number, z: number): number {
  const centre = cellCentre(id);
  return Math.hypot(Math.max(0, Math.abs(x - centre.x) - HALF), Math.max(0, Math.abs(z - centre.z) - HALF));
}

export function joinedOf(id: CellId): Joined {
  const { x, z } = cellCentre(id);
  const has = (i: number, j: number) => cells.exists(cellId(x / CELL + i, z / CELL + j));
  return { north: has(0, -1), east: has(1, 0), south: has(0, 1), west: has(-1, 0) };
}
