import { CELL, cellId, type Placed } from "@arraona/shared";
import { cells, groundHeight, type LoadedCell } from "~/shared/world";
import type { StreetCut } from "@arraona/world";

/** A row of barriers across a street that the end of the map cuts, in map coordinates. */
export interface Closure extends Placed {
  y: number;
  /** Metres that the row reaches to each side of its middle, seen along `heading`, which leads out of the map. */
  left: number;
  right: number;
}

/** Parked cars this far from the middle of a street belong to it, metres. */
const KERBSIDE = 9;

/** Streets that end with the map here. None is left once the cell beyond has been published. */
function closedCuts({ x, z, traffic }: LoadedCell): StreetCut[] {
  if (!traffic) return [];
  return traffic.cuts.filter(({ side: [di, dj] }) => !cells.exists(cellId(x / CELL + di, z / CELL + dj)));
}

export function closuresOf(cell: LoadedCell): Closure[] {
  return closedCuts(cell).map(({ x, z, heading, left, right }) => ({
    x: cell.x + x,
    y: groundHeight(cell.x + x, cell.z + z),
    z: cell.z + z,
    heading,
    left,
    right,
  }));
}

/** Tells whether a place on the map lies along a street between its last junction and the end of the map. */
export function stubTest(cell: LoadedCell): (x: number, z: number) => boolean {
  const stubs = closedCuts(cell).map(({ stub }) => {
    const xs = stub.filter((_, i) => i % 2 === 0);
    const zs = stub.filter((_, i) => i % 2 === 1);
    return {
      stub,
      west: Math.min(...xs) - KERBSIDE,
      east: Math.max(...xs) + KERBSIDE,
      north: Math.min(...zs) - KERBSIDE,
      south: Math.max(...zs) + KERBSIDE,
    };
  });
  return (x, z) => {
    const px = x - cell.x;
    const pz = z - cell.z;
    for (const { stub, west, east, north, south } of stubs) {
      if (px < west || px > east || pz < north || pz > south) continue;
      for (let i = 2; i < stub.length; i += 2) {
        const [ax, az] = [stub[i - 2]!, stub[i - 1]!];
        const [dx, dz] = [stub[i]! - ax, stub[i + 1]! - az];
        const f = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(ax + dx * f - px, az + dz * f - pz) < KERBSIDE) return true;
      }
    }
    return false;
  };
}
