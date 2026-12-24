import type { DrivingEvent, StreetsFile } from "../../../app/game/contracts";
import { type Box, Grid, inPolygon, type Polygon, segmentDistance } from "../buildings/geom";
import { polygonsOf, unionOf } from "../streets/region";
import type { Surroundings } from "./gates";
import type { Line } from "./line";

const KERB_GAP = 1.2;
const TURNING_RADIUS = 5.2;

interface Segment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

interface Roads {
  polygons: Polygon[];
  edges: Grid<Segment>;
  ways: Grid<Segment & { oneway: boolean }>;
}

const boxOf = (s: Segment, margin = 0): Box => ({
  x0: Math.min(s.ax, s.bx) - margin,
  z0: Math.min(s.az, s.bz) - margin,
  x1: Math.max(s.ax, s.bx) + margin,
  z1: Math.max(s.az, s.bz) + margin,
});

const cache = new WeakMap<StreetsFile, Roads>();

/** Exact geometry, independent of the raster the line was fitted with. */
function roadsOf(streets: StreetsFile): Roads {
  const known = cache.get(streets);
  if (known) return known;
  const roads: Roads = {
    // Pieces of carriageway that touch are one road: the seam between them is not a kerb.
    polygons: polygonsOf(unionOf(streets.surfaces.filter((s) => s.kind === "road"))),
    edges: new Grid(10),
    ways: new Grid(20),
  };
  for (const p of roads.polygons)
    for (const r of [p.ring, ...p.holes])
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const s = { ax: r[j]!, az: r[j + 1]!, bx: r[i]!, bz: r[i + 1]! };
        roads.edges.add(boxOf(s), s);
      }
  for (const w of streets.ways) {
    if (w.highway === "pedestrian") continue;
    for (let i = 2; i < w.path.length; i += 2) {
      const s = { ax: w.path[i - 2]!, az: w.path[i - 1]!, bx: w.path[i]!, bz: w.path[i + 1]!, oneway: w.oneway };
      roads.ways.add(boxOf(s), s);
    }
  }
  cache.set(streets, roads);
  return roads;
}

export function checkEvent(
  event: DrivingEvent,
  line: Line,
  streets: StreetsFile,
  around: Surroundings,
  spread: number,
): string[] {
  const errors: string[] = [];
  const roads = roadsOf(streets);
  const { path } = event;
  const count = path.length / 2;
  let kerb = Infinity;
  let kerbAt = "";
  let offRoad = 0;
  let wrongWay = 0;
  let twoWay = 0;
  let wrongSide = 0;
  let blocked = 0;

  for (let i = 0; i < (line.closed ? count : count - 1); i++) {
    const j = (i + 1) % count;
    const [ax, az, bx, bz] = [path[2 * i]!, path[2 * i + 1]!, path[2 * j]!, path[2 * j + 1]!];
    const l = Math.hypot(bx - ax, bz - az);
    const [tx, tz] = [(bx - ax) / l, (bz - az) / l];
    for (const t of [0, 0.5]) {
      // The path has a point every two metres of a smooth line: between them it follows the bend, not the chord.
      const [h, k] = [
        line.closed ? (i - 1 + count) % count : Math.max(0, i - 1),
        line.closed ? (i + 2) % count : Math.min(count - 1, i + 2),
      ];
      const between = (a: number, b: number, o: 0 | 1) =>
        t ? (9 * (a + b) - path[2 * h + o]! - path[2 * k + o]!) / 16 : a;
      const [x, z] = [between(ax, bx, 0), between(az, bz, 1)];
      if (!roads.polygons.some((p) => inPolygon(p, x, z))) offRoad++;
      for (const e of roads.edges.query({ x0: x - 2, z0: z - 2, x1: x + 2, z1: z + 2 })) {
        const d = segmentDistance(x, z, e.ax, e.az, e.bx, e.bz);
        if (d < kerb) {
          kerb = d;
          kerbAt = `${x.toFixed(1)}, ${z.toFixed(1)}`;
        }
      }
    }
    if (around.propGap(ax, az, bx, bz) < 1) blocked++;

    // The street being driven: the closest one that runs along the path, with no other street near.
    const near = [...roads.ways.query({ x0: ax - 9, z0: az - 9, x1: ax + 9, z1: az + 9 })]
      .map((w) => {
        const wl = Math.hypot(w.bx - w.ax, w.bz - w.az);
        return {
          w,
          d: segmentDistance(ax, az, w.ax, w.az, w.bx, w.bz),
          along: ((w.bx - w.ax) * tx + (w.bz - w.az) * tz) / wl,
        };
      })
      .filter((c) => c.d < 8)
      .sort((a, b) => a.d - b.d);
    if (!near.length || near.some((c) => Math.abs(c.along) < 0.9)) continue;
    const { w, along } = near[0]!;
    if (w.oneway) {
      // Where two carriageways run side by side the other one may be the closest.
      if (along < 0 && !near.some((c) => c.along > 0 && c.d < near[0]!.d + 3)) wrongWay++;
      continue;
    }
    twoWay++;
    const { free } = around.fields;
    if (free.reach(ax, az, -tz, tx, 12) > free.reach(ax, az, tz, -tx, 12) + 0.6) wrongSide++;
  }

  if (offRoad) errors.push(`${offRoad} path points off the road`);
  if (kerb < KERB_GAP) errors.push(`path is ${kerb.toFixed(2)} m from the kerb at ${kerbAt}`);
  if (wrongWay) errors.push(`${wrongWay} path points against a one-way street`);
  if (wrongSide > twoWay * 0.04) errors.push(`${wrongSide} of ${twoWay} points on the wrong side of two-way streets`);
  if (blocked) errors.push(`props stand on the path at ${blocked} points`);

  let radius = Infinity;
  for (const c of line.curvature) radius = Math.min(radius, 1 / Math.abs(c));
  if (radius < TURNING_RADIUS) errors.push(`a corner of ${radius.toFixed(1)} m is tighter than the car can turn`);

  const { start, checkpoints } = event;
  if (!around.standing(start)) errors.push("the start is not clear");
  const first = path.slice(0, 2) as [number, number];
  if (Math.abs(Math.hypot(start.x - first[0], start.z - first[1]) - 8) > 0.6)
    errors.push("the start is not 8 m before the first line");
  let at = 0;
  let previous = 0;
  for (const [k, c] of checkpoints.entries()) {
    const half = c.width / 2 + 0.2;
    const [rx, rz] = [Math.cos(c.heading), -Math.sin(c.heading)];
    const ends = [c.x + rx * half, c.z + rz * half, c.x - rx * half, c.z - rz * half] as const;
    if (around.inBuilding(ends[0], ends[1]) || around.inBuilding(ends[2], ends[3]))
      errors.push(`gate ${k} touches a building`);
    if (around.propGap(...ends) < 0.2) errors.push(`gate ${k} touches a prop`);
    // The path has to cross the gates in order, inside their width.
    let found = false;
    for (let i = at; i < count && !found; i++) {
      const j = line.closed ? (i + 1) % count : Math.min(count - 1, i + 1);
      const forward = (p: number) =>
        (path[2 * p]! - c.x) * -Math.sin(c.heading) + (path[2 * p + 1]! - c.z) * -Math.cos(c.heading);
      const aside = (path[2 * i]! - c.x) * rx + (path[2 * i + 1]! - c.z) * rz;
      if (Math.abs(aside) > c.width / 2 || forward(i) > 0.05 || forward(j) < -0.05 || Math.abs(forward(i)) > 3)
        continue;
      found = true;
      const gap = (i - previous) * 2;
      if (event.kind !== "delivery" && gap > spread + 6) errors.push(`${gap} m without a gate before gate ${k}`);
      previous = i;
      at = i + 1;
    }
    if (!found) errors.push(`the path does not cross gate ${k}`);
  }
  if (event.kind === "delivery" && (checkpoints.length < 3 || checkpoints.length > 5))
    errors.push(`${checkpoints.length} stops`);
  return errors;
}
