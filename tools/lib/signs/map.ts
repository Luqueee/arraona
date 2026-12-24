import {
  cellCentre,
  type CellId,
  HALF,
  type Placed,
  type Ring,
  type StreetsFile,
  type StreetWay,
  type SurfaceKind,
} from "../../../app/game/contracts";
import { bounds, Grid, headingOf } from "../buildings/geom";
import { DRIVABLE } from "../streets/network";

/** Side of a square of the ground raster, metres. */
const FINE = 0.25;
const SIDE = (2 * HALF) / FINE;
const GROUND: Record<SurfaceKind, number> = { road: 1, parking: 2, sidewalk: 3, pedestrian: 4, green: 5, court: 6 };
/** Neither street nor pavement: a building, or land off the map. */
const NOTHING = 0;

export type Tags = Record<string, string>;

/** A stretch of a street between two places where ways meet or end, in map coordinates. */
export interface Edge {
  way: StreetWay;
  tags: Tags;
  path: Ring;
  a: string;
  b: string;
}

/** A point on a street with the direction in which one walks along it from its junction. */
export interface Station {
  x: number;
  z: number;
  dx: number;
  dz: number;
}

/** A street as seen from a junction. */
export interface Arm {
  node: string;
  edge: Edge;
  /** Away from the junction, over joints with nothing else, up to the next junction. */
  path: Ring;
  length: number;
  /** Junction or end at the far side. */
  far: string;
  /** Whether cars come out of it into the junction, and go into it. */
  arrives: boolean;
  leaves: boolean;
}

export type Crossing = StreetsFile["crossings"][number];

export interface City {
  ids: CellId[];
  files: Map<CellId, StreetsFile>;
  edges: Edge[];
  /** Streets at each place where they meet or end. */
  at: Map<string, { x: number; z: number; edges: Edge[] }>;
  /** Every zebra once, in map coordinates. */
  crossings: Crossing[];
  groundAt: (x: number, z: number) => number;
  /** Streets that may pass within this distance of a point. */
  near: (x: number, z: number, reach: number) => Set<Edge>;
}

export const isRoad = (kind: number): boolean => kind === GROUND.road || kind === GROUND.parking;
export const isPaved = (kind: number): boolean => kind === GROUND.sidewalk || kind === GROUND.pedestrian;
export const isPedestrian = (kind: number): boolean => kind === GROUND.pedestrian;

export const keyOf = (x: number, z: number): string => `${x.toFixed(2)},${z.toFixed(2)}`;
export const moved = (ring: Ring, x: number, z: number): Ring =>
  ring.map((v, i) => Math.round((v + (i % 2 ? z : x)) * 100) / 100);
export const placedAt = <T extends Placed>(p: T, x: number, z: number): T => ({
  ...p,
  x: Math.round((p.x + x) * 100) / 100,
  z: Math.round((p.z + z) * 100) / 100,
});

export function pathLength(p: Ring): number {
  let l = 0;
  for (let i = 0; i + 3 < p.length; i += 2) l += Math.hypot(p[i + 2]! - p[i]!, p[i + 3]! - p[i + 1]!);
  return l;
}

export function stationAt(path: Ring, s: number): Station {
  let left = Math.max(0, s);
  let last: Station = { x: path[0]!, z: path[1]!, dx: 0, dz: -1 };
  for (let i = 0; i + 3 < path.length; i += 2) {
    const dx = path[i + 2]! - path[i]!;
    const dz = path[i + 3]! - path[i + 1]!;
    const l = Math.hypot(dx, dz);
    if (l < 1e-6) continue;
    const t = Math.min(1, left / l);
    last = { x: path[i]! + dx * t, z: path[i + 1]! + dz * t, dx: dx / l, dz: dz / l };
    if (left <= l) return last;
    left -= l;
  }
  return last;
}

/** The closest point of a path to something beside it. */
export interface Projection {
  /** Distance along the path. */
  s: number;
  /** How far to its right the thing is, negative to its left. */
  side: number;
  d: number;
  station: Station;
}

export function project(path: Ring, x: number, z: number): Projection {
  let best: Projection = { s: 0, side: 0, d: Infinity, station: stationAt(path, 0) };
  let from = 0;
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az] = [path[i]!, path[i + 1]!];
    const [ex, ez] = [path[i + 2]! - ax, path[i + 3]! - az];
    const l = Math.hypot(ex, ez);
    if (l < 1e-6) continue;
    const [dx, dz] = [ex / l, ez / l];
    const t = Math.max(0, Math.min(l, (x - ax) * dx + (z - az) * dz));
    const [px, pz] = [ax + dx * t, az + dz * t];
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) best = { s: from + t, side: (x - px) * -dz + (z - pz) * dx, d, station: { x: px, z: pz, dx, dz } };
    from += l;
  }
  return best;
}

export function reversed(path: Ring): Ring {
  const out: Ring = [];
  for (let i = path.length - 2; i >= 0; i -= 2) out.push(path[i]!, path[i + 1]!);
  return out;
}

/** `aside` metres to the right of the direction of a station, `on` metres further. */
export const beside = (p: Station, aside: number, on = 0): [x: number, z: number] => [
  p.x - p.dz * aside + p.dx * on,
  p.z + p.dx * aside + p.dz * on,
];
export const turnedBack = (p: Station): Station => ({ ...p, dx: -p.dx, dz: -p.dz });
export const facing = (dx: number, dz: number): number => Math.round(headingOf(dx, dz) * 1000) / 1000;

function fill(raster: Uint8Array, rings: Ring[], value: number): void {
  const cell = (v: number) => (v + HALF) / FINE - 0.5;
  /** Where the sides cross the middle of each row. */
  const rows = new Map<number, number[]>();
  for (const ring of rings)
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [zi, zj] = [ring[i + 1]!, ring[j + 1]!];
      const last = Math.min(SIDE - 1, Math.ceil(cell(Math.max(zi, zj))) - 1);
      for (let row = Math.max(0, Math.ceil(cell(Math.min(zi, zj)))); row <= last; row++) {
        const x = ring[j]! + ((ring[i]! - ring[j]!) * ((row + 0.5) * FINE - HALF - zj)) / (zi - zj);
        const crossed = rows.get(row);
        if (crossed) crossed.push(x);
        else rows.set(row, [x]);
      }
    }
  for (const [row, crossed] of rows) {
    crossed.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossed.length; k += 2) {
      const from = Math.max(0, Math.ceil(cell(crossed[k]!)));
      const to = Math.min(SIDE - 1, Math.floor(cell(crossed[k + 1]!)));
      if (from <= to) raster.fill(value, row * SIDE + from, row * SIDE + to + 1);
    }
  }
}

const indexes = new WeakMap<readonly object[], Grid<unknown>>();
/** Things of a list that may be within `reach` of a box. The list is indexed the first time it is asked about. */
export function inBox<T extends { x: number; z: number }>(
  list: readonly T[],
  { x0, x1, z0, z1 }: ReturnType<typeof bounds>,
  reach: number,
): Set<T> {
  let grid = indexes.get(list) as Grid<T> | undefined;
  if (!grid) {
    grid = new Grid<T>(25);
    for (const o of list) grid.add({ x0: o.x, x1: o.x, z0: o.z, z1: o.z }, o);
    indexes.set(list, grid);
  }
  return grid.query({ x0: x0 - reach, x1: x1 + reach, z0: z0 - reach, z1: z1 + reach });
}
export const around = <T extends { x: number; z: number }>(
  list: readonly T[],
  x: number,
  z: number,
  reach: number,
): Set<T> => inBox(list, { x0: x, x1: x, z0: z, z1: z }, reach);

/** Share of a line that does not lie on the asphalt. What lies beyond the map is not known and does not count. */
export function offRoad(city: City, path: Ring): number {
  let [n, off] = [0, 0];
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az, bx, bz] = [path[i]!, path[i + 1]!, path[i + 2]!, path[i + 3]!];
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      const kind = city.groundAt(ax + (bx - ax) * t, az + (bz - az) * t);
      if (kind === NOTHING) continue;
      n++;
      if (!isRoad(kind)) off++;
    }
  }
  return n ? off / n : 0;
}

/** Joins the streets of all cells to one network. `tagsOf` has the tags of every way in OpenStreetMap. */
export function buildCity(files: Map<CellId, StreetsFile>, tagsOf: Map<number, Tags>): City {
  const rasters: { x: number; z: number; raster: Uint8Array }[] = [];
  const pieces: { way: StreetWay; path: Ring }[] = [];
  const crossings = new Map<string, Crossing>();
  for (const [id, file] of files) {
    const { x, z } = cellCentre(id);
    const raster = new Uint8Array(SIDE * SIDE);
    for (const s of file.surfaces) fill(raster, [s.ring, ...s.holes], GROUND[s.kind]);
    // The road goes on over a bridge, where the ground is a river.
    for (const { path, width } of file.decks ?? [])
      for (let i = 3; i < path.length; i += 3) {
        const [ax, az, bx, bz] = [path[i - 3]!, path[i - 1]!, path[i]!, path[i + 2]!];
        const l = Math.hypot(bx - ax, bz - az) || 1;
        const [nx, nz] = [(-(bz - az) / l) * (width / 2), ((bx - ax) / l) * (width / 2)];
        fill(raster, [[ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz, ax - nx, az - nz]], GROUND.road);
      }
    rasters.push({ x, z, raster });
    for (const way of file.ways) if (DRIVABLE.test(way.highway)) pieces.push({ way, path: moved(way.path, x, z) });
    for (const c of file.crossings) {
      const whole = placedAt(c, x, z);
      crossings.set(keyOf(whole.x, whole.z), whole);
    }
  }

  const uses = new Map<string, number>();
  for (const { path } of pieces)
    for (let i = 0; i < path.length; i += 2) {
      const key = keyOf(path[i]!, path[i + 1]!);
      uses.set(key, (uses.get(key) ?? 0) + (i === 0 || i === path.length - 2 ? 1 : 0.5));
    }
  const edges: Edge[] = [];
  const at: City["at"] = new Map();
  for (const { way, path } of pieces) {
    let from = 0;
    for (let i = 2; i < path.length; i += 2) {
      const key = keyOf(path[i]!, path[i + 1]!);
      if (i < path.length - 2 && uses.get(key)! <= 0.5) continue;
      const edge: Edge = {
        way,
        tags: tagsOf.get(way.id) ?? {},
        path: path.slice(from, i + 2),
        a: keyOf(path[from]!, path[from + 1]!),
        b: key,
      };
      from = i;
      edges.push(edge);
      for (const [k, x, z] of [
        [edge.a, edge.path[0]!, edge.path[1]!],
        [edge.b, edge.path.at(-2)!, edge.path.at(-1)!],
      ] as const) {
        const node = at.get(k) ?? { x, z, edges: [] };
        node.edges.push(edge);
        at.set(k, node);
      }
    }
  }
  const grid = new Grid<Edge>(25);
  for (const edge of edges) grid.add(bounds(edge.path), edge);
  // Questions come in long rows about one place: the last cell is most often the one.
  let last = rasters[0]!;
  return {
    near: (x, z, reach) => grid.query({ x0: x - reach, x1: x + reach, z0: z - reach, z1: z + reach }),
    ids: [...files.keys()],
    files,
    edges,
    at,
    crossings: [...crossings.values()],
    groundAt: (x, z) => {
      const holds = (c: { x: number; z: number }) =>
        x >= c.x - HALF && x < c.x + HALF && z >= c.z - HALF && z < c.z + HALF;
      if (!holds(last)) {
        const other = rasters.find(holds);
        if (!other) return NOTHING;
        last = other;
      }
      return last.raster[Math.floor((z - last.z + HALF) / FINE) * SIDE + Math.floor((x - last.x + HALF) / FINE)]!;
    },
  };
}

/** Longest look along a street, metres. */
const LOOK = 160;

export function armsOf(city: City, node: string): Arm[] {
  return city.at.get(node)!.edges.flatMap((edge) => {
    // A way that comes back to the same place is two streets there.
    const ends = edge.a === edge.b ? [true, false] : [edge.a === node];
    return ends.map((forward): Arm => {
      const path = forward ? edge.path.slice() : reversed(edge.path);
      let far = forward ? edge.b : edge.a;
      let last = edge;
      for (let grown = pathLength(path); grown < LOOK && far !== node;) {
        const next = city.at.get(far)!.edges;
        if (next.length !== 2) break;
        const other = next[0] === last ? next[1]! : next[0]!;
        if (other === last) break;
        const more = other.a === far ? other.path : reversed(other.path);
        path.push(...more.slice(2));
        grown += pathLength(other.path);
        far = other.a === far ? other.b : other.a;
        last = other;
      }
      return {
        node,
        edge,
        path,
        length: pathLength(path),
        far,
        arrives: !forward || !edge.way.oneway,
        leaves: forward || !edge.way.oneway,
      };
    });
  });
}

/** Distance from a point of a street to the end of the asphalt on its right (1) or left (-1), looking along it. */
export function kerbAt(city: City, p: Station, side: 1 | -1, limit = 16): number | null {
  if (!isRoad(city.groundAt(p.x, p.z))) return null;
  for (let d = FINE; d < limit; d += FINE) if (!isRoad(city.groundAt(...beside(p, side * d)))) return d - FINE / 2;
  return null;
}

/** Where the street proper begins, as seen from its junction: beyond the corners and the carriageway it runs into. */
export function mouthOf(city: City, arm: Arm): number {
  const usual = arm.edge.way.width;
  for (let s = 1; s < Math.min(24, arm.length); s += 0.5) {
    const wide = [s, s + 1, s + 2].some((at) => {
      const p = stationAt(arm.path, Math.min(at, arm.length));
      const [left, right] = [kerbAt(city, p, -1), kerbAt(city, p, 1)];
      return left === null || right === null || left + right > usual * 1.3 + 2.2;
    });
    if (!wide) return s;
  }
  return Math.min(6, arm.length / 2);
}
