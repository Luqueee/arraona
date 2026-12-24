import {
  type BuildingsFile,
  CAR,
  type Checkpoint,
  type DrivingEvent,
  type Placed,
  type PropsFile,
  type PropType,
  type StreetsFile,
} from "../../../app/game/contracts";
import { bounds, Grid, headingOf, inPolygon, segmentDistance } from "../buildings/geom";
import { type RoadFields, rectangle } from "./field";
import { corners, type Line } from "./line";

interface Obstacle {
  x: number;
  z: number;
  radius: number;
}

/** Furniture that sits flush with the ground or on a facade is no obstacle. */
export const HARMLESS: Partial<Record<PropType, true>> = { manhole: true, lamp_wall: true, sign_wall: true };

/** Everything a car or a gate could collide with. */
export class Surroundings {
  private readonly parts = new Grid<BuildingsFile["parts"][number]>(20);
  private readonly obstacles = new Grid<Obstacle>(10);

  constructor(
    readonly streets: StreetsFile,
    buildings: BuildingsFile,
    props: PropsFile,
    readonly fields: RoadFields,
  ) {
    for (const p of buildings.parts) this.parts.add(bounds(p.ring), p);
    const add = (x: number, z: number, radius: number) =>
      this.obstacles.add({ x0: x - radius, z0: z - radius, x1: x + radius, z1: z + radius }, { x, z, radius });
    for (const t of props.trees) add(t.x, t.z, 0.25);
    for (const i of props.items) if (!HARMLESS[i.type]) add(i.x, i.z, i.type === "bus_shelter" ? 1.5 : 0.3);
  }

  inBuilding(x: number, z: number): boolean {
    for (const p of this.parts.query({ x0: x, z0: z, x1: x, z1: z })) if (inPolygon(p, x, z)) return true;
    return false;
  }

  /** Free distance between a segment and the nearest prop, up to 3 m. */
  propGap(ax: number, az: number, bx: number, bz: number): number {
    let gap = 3;
    const box = {
      x0: Math.min(ax, bx) - 3,
      z0: Math.min(az, bz) - 3,
      x1: Math.max(ax, bx) + 3,
      z1: Math.max(az, bz) + 3,
    };
    for (const o of this.obstacles.query(box))
      gap = Math.min(gap, segmentDistance(o.x, o.z, ax, az, bx, bz) - o.radius);
    return gap;
  }

  /** The gate spans the carriageway from kerb to kerb and stands on its middle. Null where the kerbs are not clear. */
  gate(line: Line, i: number): Checkpoint | null {
    if (Math.abs(line.curvature[i]!) > 1 / 45) return null;
    const [tx, tz] = direction(line, i);
    const x = line.x[i]!;
    const z = line.z[i]!;
    const { road } = this.fields;
    const span = (d: number) => {
      const [px, pz] = [x + tx * d, z + tz * d];
      return { right: road.reach(px, pz, -tz, tx, 12), left: road.reach(px, pz, tz, -tx, 12) };
    };
    const here = span(0);
    const width = here.left + here.right;
    // A side street, a driveway or a square within a few metres would leave the gate open on one side.
    for (const d of [-4, -2, 2, 4]) {
      const near = span(d);
      if (Math.abs(near.left + near.right - width) > 1.2) return null;
    }
    if (width > 15 || here.left > 11.5 || here.right > 11.5) return null;
    const shift = (here.right - here.left) / 2;
    const [cx, cz] = [x - tz * shift, z + tx * shift];
    const half = width / 2 + 0.2;
    const [ax, az, bx, bz] = [cx - tz * half, cz + tx * half, cx + tz * half, cz - tx * half];
    if (this.inBuilding(ax, az) || this.inBuilding(bx, bz) || this.propGap(ax, az, bx, bz) < 0.25) return null;
    return {
      x: round(cx),
      z: round(cz),
      heading: Math.round(headingOf(tx, tz) * 1e4) / 1e4,
      width: Math.round(width * 10) / 10,
    };
  }

  /** Whether a car standing there touches neither kerbs, parked cars, buildings nor props. */
  standing(p: Placed): boolean {
    const r = rectangle(p, CAR.length + 0.4, CAR.width + 0.4);
    for (let i = 0; i < 8; i += 2) {
      if (this.fields.free.at(r[i]!, r[i + 1]!) < 0 || this.inBuilding(r[i]!, r[i + 1]!)) return false;
    }
    const [fx, fz] = [(-Math.sin(p.heading) * CAR.length) / 2, (-Math.cos(p.heading) * CAR.length) / 2];
    return this.propGap(p.x - fx, p.z - fz, p.x + fx, p.z + fz) > CAR.width / 2 + 0.2;
  }
}

const round = (v: number) => Math.round(v * 100) / 100;

function direction(line: Line, i: number): [number, number] {
  const n = line.x.length;
  const a = line.closed ? (i - 2 + n) % n : Math.max(0, i - 2);
  const b = line.closed ? (i + 2) % n : Math.min(n - 1, i + 2);
  const l = Math.hypot(line.x[b]! - line.x[a]!, line.z[b]! - line.z[a]!);
  return [(line.x[b]! - line.x[a]!) / l, (line.z[b]! - line.z[a]!) / l];
}

export interface Placement {
  start: Placed;
  checkpoints: Checkpoint[];
  /** Line indices of the first line and of the finish. */
  first: number;
  last: number;
}

const MIN_GAP = 100;
export const MAX_GAP = 180;
/** A gate that proves a corner was taken may follow the previous one this closely. */
const CORNER_GAP = 45;
/** Corners that change the street. */
const DECISIVE = (50 * Math.PI) / 180;
/** Straight metres needed after the first line. */
const LAUNCH = 14;

export function placeGates(
  line: Line,
  kind: DrivingEvent["kind"],
  via: [number, number][],
  runUp: number,
  around: Surroundings,
  spread: number,
): Placement | { problem: string } {
  const n = line.x.length;
  const wrap = (i: number) => (line.closed ? (i + n) % n : i);
  const gates = Array.from({ length: n }, (_, i) => around.gate(line, i));

  const startAt = (i: number): Placed | null => {
    if (!gates[i] || (!line.closed && (i - runUp - 3 < 0 || i + LAUNCH >= n))) return null;
    for (let d = -runUp - 3; d <= LAUNCH; d++) if (Math.abs(line.curvature[wrap(i + d)]!) > 1 / 70) return null;
    const at = wrap(i - runUp);
    const [tx, tz] = direction(line, at);
    const p = { x: round(line.x[at]!), z: round(line.z[at]!), heading: Math.round(headingOf(tx, tz) * 1e4) / 1e4 };
    return around.standing(p) ? p : null;
  };
  /** Closest usable index to a waypoint on the first pass by it after `from`: routes may return to the same street. */
  const nearest = ([x, z]: [number, number], from: number, usable: (i: number) => boolean): number => {
    let best = -1;
    let distance = 90;
    for (let i = from; i < n; i++) {
      const d = Math.hypot(line.x[i]! - x, line.z[i]! - z);
      if (best >= 0 && d > distance + 100) break;
      if (d < distance && usable(i)) {
        distance = d;
        best = i;
      }
    }
    return best;
  };

  const first = nearest(via[0]!, 0, (i) => startAt(i) !== null);
  if (first < 0) return { problem: `no straight and clear start near ${via[0]}` };
  const start = startAt(first)!;

  if (kind === "delivery") {
    const checkpoints: Checkpoint[] = [];
    let at = first;
    for (const stop of via.slice(1)) {
      const i = nearest(stop, at + 60, (k) => gates[k] !== null);
      if (i < 0) return { problem: `no clear kerb for the stop near ${stop}` };
      checkpoints.push(gates[i]!);
      at = i;
    }
    return { start, checkpoints, first, last: at };
  }

  const last = line.closed ? first + n : nearest(via[via.length - 1]!, first + 100, (i) => gates[i] !== null);
  if (last < 0) return { problem: `no clear finish near ${via[via.length - 1]}` };
  // Where each decisive corner ends, in metres after the first line.
  const total = last - first;
  const exits = corners(line)
    .filter((c) => Math.abs(c.angle) > DECISIVE)
    .map((c) => (line.closed ? (c.to - first + n) % n : c.to - first))
    .filter((s) => s > 0 && s < total)
    .sort((a, b) => a - b);

  // Shortest path over candidate positions. cost: uneven gaps, and corners that share their gate with another one.
  const cost = new Float64Array(total + 1).fill(Infinity);
  const previous = new Int32Array(total + 1).fill(-1);
  cost[0] = 0;
  for (let s = CORNER_GAP; s <= total; s++) {
    if (!gates[wrap(first + s)]) continue;
    for (let p = Math.max(0, s - spread); p <= s - CORNER_GAP; p++) {
      if (cost[p] === Infinity) continue;
      const passed = exits.filter((e) => e > p && e <= s);
      const gap = s - p;
      if (gap < MIN_GAP && !passed.length && s !== total) continue;
      const sinceExit = passed.length ? s - passed[passed.length - 1]! : 0;
      const step =
        1 +
        Math.abs(gap - 140) / 100 +
        Math.max(0, passed.length - 1) * 2.5 +
        (passed.length ? Math.abs(sinceExit - 18) / 40 : 0);
      if (cost[p]! + step < cost[s]!) {
        cost[s] = cost[p]! + step;
        previous[s] = p;
      }
    }
  }
  if (cost[total] === Infinity) {
    const stuck = wrap(first + cost.findLastIndex((c) => c < Infinity));
    let next = 1;
    while (next < n && !gates[wrap(stuck + next)]) next++;
    return {
      problem: `no gate fits within ${spread} m after ${line.x[stuck]!.toFixed(0)}, ${line.z[stuck]!.toFixed(0)}; the next place is ${next} m on`,
    };
  }
  const checkpoints: Checkpoint[] = [];
  for (let s = total; s > 0; s = previous[s]!) checkpoints.unshift(gates[wrap(first + s)]!);
  return { start, checkpoints, first, last };
}
