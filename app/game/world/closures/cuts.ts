import { HALF, type Placed, type Ring, type StreetsFile, type Surface, type SurfaceKind } from "../../contracts";

/** A street that crosses a side of its cell, and where to close it if nothing lies beyond. In cell coordinates. */
export interface StreetCut extends Placed {
  /** Neighbour that the street leads to: one step east or west, or south or north. */
  side: readonly [di: -1 | 0 | 1, dj: -1 | 0 | 1];
  /** Metres from the middle to the far edge of the pavement on each side, seen along `heading`, which leads out. */
  left: number;
  right: number;
  /** The street from the side of the cell back to its last junction, leaving out the junction itself. */
  stub: Ring;
}

const DRIVABLE =
  /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|service|pedestrian)(_link)?$/;
const PAVED: ReadonlySet<SurfaceKind> = new Set(["road", "parking", "sidewalk", "pedestrian"]);
/** Least distance from any part of the row to the side of the cell. The invisible end of the map is 4 m from it. */
const INSET = 5.6;
/** The row stands this far back at most, for streets that leave at a flat angle, metres. */
const FARTHEST = 80;
/** Room beside the roadway for parking and pavement, metres. Without a limit a row would run along a crossing street. */
const ROADSIDE = 6.5;
/** The invisible end of the map, metres from the side of the cell. */
const WALL = 4;
/** Room for those who go round the last junction, metres from its middle. */
const BEFORE = 5;
/** Two carriageways of one road share the ground between them when they leave this close to each other, metres. */
const BESIDE = 40;
/** Room around the last junction that still belongs to the other streets, metres. */
const JUNCTION = 9;

function insideRing(ring: Ring, x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
    const zi = ring[i + 1]!;
    const zj = ring[j + 1]!;
    if (zi > z !== zj > z && x < ((ring[j]! - ring[i]!) * (z - zi)) / (zj - zi) + ring[i]!) inside = !inside;
  }
  return inside;
}

interface Paved extends Surface {
  west: number;
  east: number;
  north: number;
  south: number;
}

function withBox(surface: Surface): Paved {
  const box: Paved = { ...surface, west: Infinity, east: -Infinity, north: Infinity, south: -Infinity };
  for (let i = 0; i < surface.ring.length; i += 2) {
    box.west = Math.min(box.west, surface.ring[i]!);
    box.east = Math.max(box.east, surface.ring[i]!);
    box.north = Math.min(box.north, surface.ring[i + 1]!);
    box.south = Math.max(box.south, surface.ring[i + 1]!);
  }
  return box;
}

/** Metres of road and pavement from a point along a direction, up to a wall, a garden or another road. */
function pavedAlong(paved: Paved[], x: number, z: number, dx: number, dz: number, reach: number): number {
  const near = paved.filter(
    (s) => s.west < x + reach && s.east > x - reach && s.north < z + reach && s.south > z - reach,
  );
  let end = 0;
  let pavement = false;
  for (let d = 0; d <= reach && d - end < 0.6; d += 0.2) {
    const kind = near.find(
      ({ ring, holes }) =>
        insideRing(ring, x + dx * d, z + dz * d) && !holes.some((hole) => insideRing(hole, x + dx * d, z + dz * d)),
    )?.kind;
    if (!kind) continue;
    if (kind === "sidewalk" || kind === "pedestrian") pavement = true;
    else if (pavement) break;
    end = d;
  }
  return end;
}

/** Point of a path at a distance from its start, or straight on from its end, with the direction towards the start. */
function pointAt(path: Ring, distance: number): Placed {
  let left = distance;
  for (let i = 2; ; i += 2) {
    const [ax, az] = [path[i - 2]!, path[i - 1]!];
    const [dx, dz] = [path[i]! - ax, path[i + 1]! - az];
    const length = Math.hypot(dx, dz);
    if (left > length && i + 2 < path.length) {
      left -= length;
      continue;
    }
    const f = length > 0 ? left / length : 0;
    // Travel leads out, the other way.
    return { x: ax + dx * f, z: az + dz * f, heading: Math.atan2(dx, dz) };
  }
}

const keyOf = (path: Ring, i: number) => `${Math.round(path[i]! * 20)},${Math.round(path[i + 1]! * 20)}`;

/** Every drivable street of a cell that goes on beyond one of its sides. */
export function* findCuts({
  ways,
  surfaces,
}: Pick<StreetsFile, "ways" | "surfaces">): Generator<void, StreetCut[], void> {
  const streets = ways.filter((w) => DRIVABLE.test(w.highway) && w.path.length >= 4);
  const paths = streets.map((w) => w.path);
  const paved = surfaces.filter((s) => PAVED.has(s.kind)).map(withBox);
  /** Ways out of each point: two in the middle of a street, more at a junction. */
  const arms = new Map<string, number>();
  const ends = new Map<string, Ring[]>();
  for (const path of paths)
    for (let i = 0; i < path.length; i += 2) {
      const key = keyOf(path, i);
      const end = i === 0 || i === path.length - 2;
      arms.set(key, (arms.get(key) ?? 0) + (end ? 1 : 2));
      if (end) ends.set(key, [...(ends.get(key) ?? []), path]);
    }
  const backwards = (path: Ring): Ring =>
    path.flatMap((_, i) => (i % 2 === 0 ? [path.at(-2 - i)!, path.at(-1 - i)!] : []));

  /** The street from one end of a way back to its last junction. */
  const follow = (first: Ring): Ring => {
    const street = first.slice(0, 2);
    for (let way: Ring | undefined = first; way;) {
      const current: Ring = way;
      way = undefined;
      for (let i = 2; i < current.length; i += 2) {
        street.push(current[i]!, current[i + 1]!);
        if (arms.get(keyOf(current, i))! > 2) return street;
      }
      const key = keyOf(current, current.length - 2);
      const next = ends.get(key)!.find((p) => p !== current && backwards(p).join() !== current.join());
      if (next && street.length < 400) way = keyOf(next, 0) === key ? next : backwards(next);
    }
    return street;
  };

  const cuts: StreetCut[] = [];
  const seen = new Set<string>();
  for (const { path, width } of streets)
    for (const way of [path, backwards(path)]) {
      const [x, z] = [way[0]!, way[1]!];
      if (Math.max(Math.abs(x), Math.abs(z)) < HALF - 0.05 || seen.has(keyOf(way, 0))) continue;
      seen.add(keyOf(way, 0));
      const alongX = Math.abs(x) > Math.abs(z);
      const side = alongX ? ([Math.sign(x), 0] as const) : ([0, Math.sign(z)] as const);
      const street = follow(way);
      let length = 0;
      for (let i = 2; i < street.length; i += 2)
        length += Math.hypot(street[i]! - street[i - 2]!, street[i + 1]! - street[i - 1]!);
      const out = (x: number, z: number) => x * side[0] + z * side[1];
      const rowAt = (d: number, turned: boolean) => {
        const at = pointAt(street, d);
        const heading = turned ? Math.atan2(-side[0], -side[1]) : at.heading;
        const [rx, rz] = [Math.cos(heading), -Math.sin(heading)];
        // The more a row is turned against the street, the longer it has to be.
        const reach = (width / 2 + ROADSIDE) / Math.cos(at.heading - heading);
        const left = pavedAlong(paved, at.x, at.z, -rx, -rz, reach);
        const right = pavedAlong(paved, at.x, at.z, rx, rz, reach);
        /** Metres to the end of the map for each one to the right. */
        const outwards = out(rx, rz);
        const beyond = out(at.x, at.z) + Math.max(-outwards * left, outwards * right) - HALF + INSET;
        return { row: { ...at, heading, left, right }, outwards, beyond };
      };
      // Back from the side of the cell until the whole row stands clear of it, square to the street.
      const last = Math.min(FARTHEST, length - BEFORE);
      let found = rowAt(INSET, false);
      for (let d = INSET; found.beyond > 0 && d <= last;) found = rowAt((d += Math.max(0.5, found.beyond)), false);
      if (found.beyond > 0) {
        // Next to a junction there is not that much room.
        let d = 0;
        let at = pointAt(street, d);
        while (d <= length && out(at.x, at.z) > HALF - INSET) at = pointAt(street, (d += 0.25));
        // The junction itself is the end of the map.
        if (d > length) continue;
        // Along the side of the cell, unless the street almost runs along it as well.
        const turned = out(-Math.sin(at.heading), -Math.cos(at.heading)) > 0.6;
        found = rowAt(d, turned);
        const { row, outwards } = found;
        const room = (HALF - WALL - out(row.x, row.z)) / Math.abs(outwards || 1e-9);
        if (outwards > 0) row.right = Math.min(row.right, room);
        else row.left = Math.min(row.left, room);
      }
      const { row } = found;
      const clear = Math.max(INSET * 2, length - JUNCTION);
      const stub = street.slice(0, 2);
      let left = clear;
      for (let i = 2; i < street.length && left > 0; i += 2) {
        const step = Math.hypot(street[i]! - street[i - 2]!, street[i + 1]! - street[i - 1]!);
        const f = Math.min(1, left / (step || 1));
        stub.push(
          street[i - 2]! + (street[i]! - street[i - 2]!) * f,
          street[i - 1]! + (street[i + 1]! - street[i - 1]!) * f,
        );
        left -= step;
      }
      cuts.push({ ...row, side: side as StreetCut["side"], stub });
      yield;
    }

  // Where two rows would overlap each one ends halfway.
  const whole = cuts.map(({ left, right }) => ({ left, right }));
  for (const [a, cut] of cuts.entries())
    for (const [b, other] of cuts.entries()) {
      if (a === b || cut.side.join() !== other.side.join() || Math.hypot(cut.x - other.x, cut.z - other.z) > BESIDE)
        continue;
      const aside = (other.x - cut.x) * Math.cos(cut.heading) - (other.z - cut.z) * Math.sin(cut.heading);
      if (aside > 0 && aside < whole[a]!.right + whole[b]!.left) cut.right = Math.min(cut.right, aside / 2);
      if (aside < 0 && -aside < whole[a]!.left + whole[b]!.right) cut.left = Math.min(cut.left, -aside / 2);
    }
  return cuts;
}
