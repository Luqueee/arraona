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
// Keep collision-range traffic at full cadence; distant cars need fewer pose updates.
const FULL_RATE_DISTANCE_SQUARED = 120 ** 2;
const FAR_INTERVAL = 200;

function sameVehicle(a: Motion, b: Motion) {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

export class NearbyCadence {
  private readonly sent = new Map<string, { entry: Snapshot[number]; time: number; seen: number }>();
  private readonly selected: Snapshot = [];
  private generation = 0;

  select(visible: Snapshot, viewer: Driver, now: number): Snapshot {
    const seen = ++this.generation;
    this.selected.length = 0;
    for (const entry of visible) {
      const [id, motion] = entry;
      const values = motion[3];
      if ((values[0] - viewer.x) ** 2 + (values[2] - viewer.z) ** 2 <= FULL_RATE_DISTANCE_SQUARED) {
        this.selected.push(entry);
        continue;
      }
      const previous = this.sent.get(id);
      if (previous && now - previous.time < FAR_INTERVAL && sameVehicle(previous.entry[1], motion)) {
        previous.seen = seen;
        this.selected.push(previous.entry);
        continue;
      }
      // The simulation may mutate its pose before the next distant update.
      const copy: Snapshot[number] = [id, [motion[0], motion[1], motion[2], [...values]]];
      this.sent.set(id, { entry: copy, time: now, seen });
      this.selected.push(copy);
    }
    for (const [id, state] of this.sent) if (state.seen !== seen) this.sent.delete(id);
    return this.selected;
  }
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
