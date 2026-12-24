import { RANGE, type Marker, type Motion, type Snapshot } from "@arraona/protocol";
import type { Placed } from "@arraona/shared";
export type Driver = { x: number; z: number; motion?: Motion; spawn?: Placed };
const bucket = (x: number, z: number) => x * 1024 + z;

export function groupCars(drivers: ReadonlyMap<string, Driver>, markers: Marker[] | null) {
  const grid = new Map<number, Snapshot>();
  for (const [id, p] of drivers) {
    if (!p.motion) continue;
    const key = bucket(Math.floor(p.x / RANGE), Math.floor(p.z / RANGE));
    let group = grid.get(key);
    if (!group) grid.set(key, (group = []));
    group.push([id, p.motion]);
    if (markers) {
      const [, , , x, y, z, w] = p.motion[3];
      const heading = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
      markers.push([id, Math.round(p.x), Math.round(p.z), heading]);
    }
  }

  return grid;
}
export function nearbyCars(grid: ReadonlyMap<number, Snapshot>, id: string, p: Driver) {
  const i = Math.floor(p.x / RANGE),
    j = Math.floor(p.z / RANGE);
  const visible: Snapshot = [];
  for (let x = i - 1; x <= i + 1; x++)
    for (let z = j - 1; z <= j + 1; z++) {
      const group = grid.get(bucket(x, z));
      if (!group) continue;
      for (const entry of group) {
        if (entry[0] === id) continue;
        const v = entry[1][3];
        if ((v[0]! - p.x) ** 2 + (v[2]! - p.z) ** 2 <= RANGE ** 2) visible.push(entry);
      }
    }
  return visible;
}
