import type { Marking, Placed, Ring, StreetsFile, StreetWay } from "@arraona/shared";
import { headingOf } from "../buildings/geom";
import { WIDE } from "../cell";
import { CELL, GRID, Ink } from "./sources/btm";
import {
  type Band,
  blocksOf,
  type Corridor,
  corridorsOf,
  lanesOf,
  type Lines,
  type Obstacle,
  type Sign,
  sideOf,
  stripsFromBuildOuts,
} from "./features/lanes";
import { stripes } from "./sources/ortho";
import type { Osm, OsmNode, OsmWay } from "./sources/osm";
import { fillRings, type Mask } from "./sources/raster";
import {
  index,
  type Junction,
  junctionsOf,
  keepIndices,
  median,
  type Sample,
  sharedNodes,
  simplify,
  vertices,
} from "./roads";

type Crossing = StreetsFile["crossings"][number];

/** Set between the 28 zebras mapped in OpenStreetMap and 2,500 mid-block samples without one. */
const PAINT = { contrast: 0.13, purity: 0.6 };
const BAY = { length: 5.2, width: 2.5 };
/** No parking this close to a zebra or a junction. */
const CLEAR = 6;
/** No parking where the street turns more than 15 degrees within this many metres to each side. */
const BEND = 8;
const STRAIGHT = Math.cos((15 * Math.PI) / 180);
/** Free carriageway kept beside parked cars. */
const PASSAGE = { oneway: 3, twoWay: 5.6 };
/** What a parallel-parked car takes from the kerb outwards. */
const PARKED = 2;

const round = (v: number) => Math.round(v * 100) / 100;
const at = (p: Sample, across: number, along = 0): [x: number, z: number] => [
  p.x - p.tz * across + p.tx * along,
  p.z + p.tx * across + p.tz * along,
];
const inSquare = (x: number, z: number) => Math.abs(x) <= WIDE && Math.abs(z) <= WIDE;

export function buildWays(lines: Lines, corridors: Map<OsmWay, Corridor>): StreetWay[] {
  const out: StreetWay[] = [];
  // Footways follow the carriageway they join, so only streets hold each other in place.
  const shared = sharedNodes(corridors.keys());
  const shifts = shiftsOf(lines, corridors);
  const junctions = junctionsOf(lines);
  for (const [way, line] of lines) {
    const { tags } = way;
    const lane = corridors.get(way);
    const width = lane ? clearWidth(line, lane, junctions) : median(line.map((p) => p.left.reach + p.right.reach));
    const speed = Number(tags.maxspeed);
    const fallback = tags.highway === "pedestrian" ? 10 : tags.highway === "living_street" ? 20 : 30;
    for (const path of clip(centreline(way, line, lane, shifts, shared), WIDE)) {
      out.push({
        id: way.id,
        name: tags.name ?? "",
        highway: tags.highway!,
        oneway: tags.oneway === "yes" || tags.junction === "roundabout",
        ...(/^(roundabout|circular)$/.test(tags.junction ?? "") && { roundabout: true }),
        // A mapped lane given over to parking or a platform is no longer a lane.
        lanes: lane ? Math.max(1, Math.min(lanesOf(way), Math.floor(width / 2.6))) : lanesOf(way),
        width: Math.round(width * 10) / 10,
        maxspeed: speed > 0 ? speed : fallback,
        path: path.map(round),
      });
    }
  }
  return out;
}

/** Narrows each street to what its centreline really has free on both sides, away from the junctions. */
export function fitWidths(ways: StreetWay[], road: Mask): void {
  const uses = new Map<string, { x: number; z: number; n: number; width: number }>();
  for (const { path, width } of ways)
    for (let i = 0; i < path.length; i += 2) {
      const [x, z] = [path[i]!, path[i + 1]!];
      const u = uses.get(`${x},${z}`);
      uses.set(`${x},${z}`, { x, z, n: (u?.n ?? 0) + 1, width: Math.max(u?.width ?? 0, width) });
    }
  const joints = [...uses.values()].filter((u) => u.n > 1);
  for (const w of ways) {
    let half = w.width / 2;
    // A much tighter spot is a fault for the checks to report, not a reason to narrow the whole street.
    const least = 0.7 * half;
    let total = 0;
    for (let i = 0; i + 3 < w.path.length; i += 2)
      total += Math.hypot(w.path[i + 2]! - w.path[i]!, w.path[i + 3]! - w.path[i + 1]!);
    let travelled = 0;
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      const [ax, az] = [w.path[i]!, w.path[i + 1]!];
      const [dx, dz] = [w.path[i + 2]! - ax, w.path[i + 3]! - az];
      const length = Math.hypot(dx, dz) || 1;
      for (let s = 0; s < length; s += 0.5) {
        const [x, z] = [ax + (dx * s) / length, az + (dz * s) / length];
        if (travelled + s < 4 || total - travelled - s < 4) continue;
        if (!inSquare(x * 1.005, z * 1.005) || joints.some((j) => Math.hypot(j.x - x, j.z - z) < j.width / 2 + 8))
          continue;
        for (const sign of [-1, 1])
          for (let d = least; d < half; d += CELL)
            if (!road[index(x - (dz / length) * sign * d, z + (dx / length) * sign * d)]) half = d;
      }
      travelled += length;
    }
    w.width = Math.floor(half * 20) / 10;
    w.lanes = Math.max(1, Math.min(w.lanes, Math.floor(w.width / 2.6)));
  }
}

/** Rows of bays that meet a street at an angle may end in its lanes: those last places stay empty. */
export function clearOfLanes<T extends Placed>(cars: T[], ways: StreetWay[]): T[] {
  const [length, width] = [2.03, 0.89];
  return cars.filter((c) => {
    const [fx, fz] = [-Math.sin(c.heading), -Math.cos(c.heading)];
    return !ways.some((w) => {
      const half = Math.min(w.width, w.lanes * 3.2) / 2;
      return [-1, -0.5, 0, 0.5, 1].some((a) =>
        [-width, width].some(
          (b) => distanceTo(w.path, c.x + fx * length * a - fz * b, c.z + fz * length * a + fx * b) < half,
        ),
      );
    });
  });
}

function distanceTo(path: Ring, x: number, z: number): number {
  let best = Infinity;
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az] = [path[i]!, path[i + 1]!];
    const [dx, dz] = [path[i + 2]! - ax, path[i + 3]! - az];
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/** Width that stays free of kerbs and parked cars along the whole street; the centreline runs down its middle. */
function clearWidth(line: Sample[], lane: Corridor, junctions: Junction[]): number {
  const total = line[line.length - 1]!.s;
  const width = (i: number) => lane.left[i]! + lane.right[i]!;
  // A street that ends in a square ends across its lanes too.
  const inside = blocksOf(line, junctions)
    .flatMap(([a, b]) => line.slice(a, b).map((p, i) => ({ s: p.s, width: width(a + i) })))
    .filter((p) => p.s > 4 && p.s < total - 4);
  if (!inside.length) return median(line.map((_, i) => width(i)));
  return Math.max(
    1.8,
    inside.reduce((m, p) => Math.min(m, p.width), Infinity),
  );
}

/** Moves the centreline to the middle of the space traffic can use; ways that meet move their common point together. */
function centred(line: Sample[], lane: Corridor): Sample[] {
  return line.map((p, i) => {
    // A driver eases from one offset to the next: averaged over ten metres.
    const from = Math.max(0, i - 5);
    const to = Math.min(line.length, i + 6);
    let sum = 0;
    for (let j = from; j < to; j++) sum += (lane.right[j]! - lane.left[j]!) / 2;
    const [x, z] = at(p, sum / (to - from));
    return { ...p, x, z };
  });
}

interface Shift {
  x: number;
  z: number;
  n: number;
}

/** Where each mapped node ends up: the mean shift of the carriageways through it. */
function shiftsOf(lines: Lines, corridors: Map<OsmWay, Corridor>): Map<number, Shift> {
  const out = new Map<number, Shift>();
  for (const [way, lane] of corridors) {
    const line = lines.get(way)!;
    const middle = centred(line, lane);
    for (const v of vertices(way)) {
      const i = Math.min(line.length - 1, Math.round(v.s));
      const s = out.get(v.id) ?? { x: 0, z: 0, n: 0 };
      out.set(v.id, { x: s.x + middle[i]!.x - line[i]!.x, z: s.z + middle[i]!.z - line[i]!.z, n: s.n + 1 });
    }
  }
  return out;
}

/** The centreline with every mapped vertex kept, blended into the common point where ways meet. */
function centreline(
  way: OsmWay,
  line: Sample[],
  lane: Corridor | undefined,
  shifts: Map<number, Shift>,
  shared: Set<number>,
): Ring {
  const moved = (v: { id: number; x: number; z: number }) => {
    const s = shifts.get(v.id);
    return s ? { x: v.x + s.x / s.n, z: v.z + s.z / s.n } : { x: v.x, z: v.z };
  };
  const middle = lane ? centred(line, lane) : line;
  const fixed = vertices(way)
    .filter((v) => shared.has(v.id))
    .map((v) => ({ s: v.s, dx: moved(v).x - v.x, dz: moved(v).z - v.z }));
  const smooth = line.map((p, i) => {
    const near = fixed.reduce<(typeof fixed)[number] | null>(
      (a, b) => (a && Math.abs(a.s - p.s) < Math.abs(b.s - p.s) ? a : b),
      null,
    );
    const w = near ? Math.min(1, Math.abs(near.s - p.s) / 9) : 1;
    return {
      s: p.s,
      x: p.x + (middle[i]!.x - p.x) * w + (near?.dx ?? 0) * (1 - w),
      z: p.z + (middle[i]!.z - p.z) * w + (near?.dz ?? 0) * (1 - w),
    };
  });
  const mapped = vertices(way).map((v) => {
    if (shared.has(v.id) || !lane) return { s: v.s, ...moved(v) };
    const p = smooth[Math.min(smooth.length - 1, Math.round(v.s))]!;
    return { s: v.s, x: p.x, z: p.z };
  });
  if (!lane) return mapped.flatMap((p) => [p.x, p.z]);
  const bends = keepIndices(
    smooth.flatMap((p) => [p.x, p.z]),
    0.05,
  ).map((i) => smooth[i]!);
  const extra = bends.filter((p) => mapped.every((v) => Math.abs(v.s - p.s) > 1.5));
  return [...mapped, ...extra].sort((a, b) => a.s - b.s).flatMap((p) => [p.x, p.z]);
}

/** Cuts a polyline at the border of the square [-half, half]. */
export function clip(path: Ring, half: number): Ring[] {
  const out: Ring[] = [];
  let run: Ring = [];
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az, bx, bz] = [path[i]!, path[i + 1]!, path[i + 2]!, path[i + 3]!];
    let t0 = 0;
    let t1 = 1;
    for (const [a, d] of [
      [ax, bx - ax],
      [az, bz - az],
    ] as const) {
      if (d === 0) {
        if (Math.abs(a) > half) t1 = -1;
        continue;
      }
      const u = (-half - a) / d;
      const v = (half - a) / d;
      t0 = Math.max(t0, Math.min(u, v));
      t1 = Math.min(t1, Math.max(u, v));
    }
    if (t0 >= t1) continue;
    if (!run.length || t0 > 0) {
      if (run.length) out.push(run);
      run = [ax + (bx - ax) * t0, az + (bz - az) * t0];
    }
    run.push(ax + (bx - ax) * t1, az + (bz - az) * t1);
    if (t1 < 1) {
      out.push(run);
      run = [];
    }
  }
  if (run.length) out.push(run);
  return out;
}

const closest = (line: Sample[], x: number, z: number): Sample =>
  line.reduce((a, b) => (Math.hypot(b.x - x, b.z - z) < Math.hypot(a.x - x, a.z - z) ? b : a));

/** Zebras mapped in OpenStreetMap plus those painted on the orthophoto at the arms of a junction. */
export function buildCrossings(osm: Osm, lines: Lines, image: Uint8Array): Crossing[] {
  const out: Crossing[] = [];
  const add = (p: Sample) => {
    const [x, z] = at(p, (p.right.local - p.left.local) / 2);
    const length = p.left.local + p.right.local;
    if (!inSquare(x, z) || out.some((c) => Math.hypot(c.x - x, c.z - z) < (c.width + 3) / 2 + 1)) return;
    out.push({
      x: round(x),
      z: round(z),
      heading: headingOf(-p.tz, p.tx),
      length: round(length),
      width: length > 6 ? 4 : 3,
    });
  };
  const paint = (p: Sample) => {
    const [x, z] = at(p, (p.right.local - p.left.local) / 2);
    return stripes(image, x, z, [-p.tz, p.tx], p.left.local + p.right.local);
  };
  const strongest = (candidates: Sample[]) =>
    candidates
      .map((p) => ({ p, ...paint(p) }))
      .reduce<{ p?: Sample; contrast: number; purity: number }>(
        (a, b) => (b.contrast * b.purity > a.contrast * a.purity ? b : a),
        { contrast: 0, purity: 0 },
      );

  for (const [way, line] of lines)
    for (const id of way.nodes) {
      const node = osm.nodes.get(id);
      if (node?.tags.highway !== "crossing" || node.tags.crossing === "unmarked") continue;
      const p = closest(line, node.x, node.z);
      const found = strongest(line.filter((q) => Math.abs(q.s - p.s) <= 4));
      add(found.p && found.purity > 0.45 ? found.p : p);
    }
  for (const j of junctionsOf(lines))
    for (const line of lines.values()) {
      const i = line.findIndex((p) => Math.hypot(p.x - j.x, p.z - j.z) < 0.7);
      if (i < 0) continue;
      for (const way of [-1, 1]) {
        const arm: Sample[] = [];
        for (let d = Math.ceil(j.radius); d < j.radius + 13; d++) {
          const p = line[i + way * d];
          if (p && p.left.edge === "kerb" && p.right.edge === "kerb") arm.push(p);
        }
        const found = strongest(arm);
        if (found.p && found.contrast > PAINT.contrast && found.purity > PAINT.purity) add(found.p);
      }
    }
  return out;
}

export interface Signals {
  signals: Placed[];
  stops: Marking[];
}

export function buildSignals(osm: Osm, lines: Lines, corridors: Map<OsmWay, Corridor>, crossings: Crossing[]): Signals {
  const signals: Placed[] = [];
  const stops: Marking[] = [];
  const seen = new Set<string>();
  for (const [way, line] of lines)
    for (const id of way.nodes) {
      const node = osm.nodes.get(id);
      if (!node || !/^(traffic_signals|stop)$/.test(node.tags.highway ?? "")) continue;
      const travel = directionOf(node, way);
      const p = closest(line, node.x, node.z);
      const key = `${id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const [dx, dz] = [p.tx * travel, p.tz * travel];
      // Stop one metre short of the zebra the signal protects.
      let along = 0;
      for (const c of crossings) {
        const ahead = (c.x - node.x) * dx + (c.z - node.z) * dz;
        const aside = Math.abs((c.x - node.x) * -dz + (c.z - node.z) * dx);
        if (aside < 6 && ahead > -5 && ahead < 9) along = ahead - c.width / 2 - 1;
      }
      const near = sideOf(p, travel).local;
      const lane = corridors.get(way)!;
      const i = line.indexOf(p);
      const [left, right] = [-lane.left[i]!, lane.right[i]!];
      const twoWay = way.tags.oneway !== "yes";
      const middle = twoWay ? (left + right) / 2 : travel < 0 ? right : left;
      const [ax, az] = at(p, middle + travel * 0.15, along * travel);
      const [bx, bz] = at(p, (travel < 0 ? left : right) - travel * 0.15, along * travel);
      if (inSquare(ax, az) && inSquare(bx, bz))
        stops.push({ kind: "stop", path: [ax, az, bx, bz].map(round), width: 0.4 });
      if (node.tags.highway !== "traffic_signals") continue;
      const [x, z] = at(p, travel * (near + 0.5), along * travel);
      if (inSquare(x, z)) signals.push({ x: round(x), z: round(z), heading: headingOf(-dx, -dz) });
    }
  return { signals, stops };
}

function directionOf(node: OsmNode, way: OsmWay): Sign {
  const tag = node.tags["traffic_signals:direction"] ?? node.tags.direction;
  if (way.tags.oneway === "yes") return 1;
  if (tag) return tag === "backward" ? -1 : 1;
  // Untagged on a two-way street: it controls the traffic heading for the nearer end.
  return way.nodes.indexOf(node.id) < way.nodes.length / 2 ? -1 : 1;
}

/** Bay rows the city map draws as dashed pale lines parallel to the kerb. */
function mappedBands(lines: Lines, ink: Uint8Array): Band[] {
  const bands: Band[] = [];
  const REACH = 5;
  for (const [way, line] of lines)
    for (const sign of [-1, 1] as const) {
      const kerb = line.map((_, i) => {
        const around = line.slice(Math.max(0, i - 3), i + 4).map((p) => sideOf(p, sign).local);
        return median(around);
      });
      const hits = line.map((p, i) => {
        for (let d = 1.5; d <= 5.8; d += CELL / 2) {
          // Further out than a parallel row, dashes may belong to the row along the opposite kerb.
          if (d > 2.8 && kerb[i]! + sideOf(p, sign > 0 ? -1 : 1).local - d < 3) break;
          const cell = index(...at(p, sign * (kerb[i]! - d)));
          if (cell >= 0 && ink[cell] === Ink.Pale) return d;
        }
        return 0;
      });
      const depths = line.map((_, i) => {
        const near = hits.slice(Math.max(0, i - REACH), i + REACH + 1);
        const found = near.filter((d) => d > 0);
        if (found.length < 4) return 0;
        const m = median(found.slice());
        return near.filter((d) => Math.abs(d - m) < 0.3).length >= 0.4 * near.length ? m : 0;
      });
      for (let i = 0; i < line.length;) {
        if (!depths[i]) {
          i++;
          continue;
        }
        let j = i;
        while (j + 1 < line.length && depths[j + 1] && Math.abs(depths[j + 1]! - depths[i]!) < 0.6) j++;
        // The window reaches past both ends of the drawn line.
        let a = i;
        let b = j;
        while (a < b && !hits[a]) a++;
        while (b > a && !hits[b]) b--;
        if (line[b]!.s - line[a]!.s >= BAY.length)
          bands.push({
            way,
            sign,
            run: line.slice(a, b + 1),
            depth: median(depths.slice(a, b + 1)),
            kerb: kerb.slice(a, b + 1),
            lined: false,
          });
        i = j + 1;
      }
    }
  return bands;
}

/** Rows on streets whose spare width and tags allow them but where the map draws none. */
function plausibleBands(lines: Lines, mapped: Band[]): Band[] {
  const bands: Band[] = [];
  const DEPTH = 2.1;
  for (const [way, line] of lines) {
    if (!/^(residential|tertiary)$/.test(way.tags.highway!)) continue;
    const taken = new Set(mapped.filter((b) => b.way === way).map((b) => b.sign));
    const tag = (k: string) => way.tags[`parking:${k}`] ?? way.tags["parking:both"];
    const allowed = ([1, -1] as const).filter((s) => tag(s < 0 ? "left" : "right") !== "no");
    const travel = lanesOf(way) * (way.tags.oneway === "yes" ? 3.2 : 2.9);
    const width = median(line.map((p) => p.left.reach + p.right.reach));
    let spare = width - travel - taken.size * DEPTH;
    for (const sign of allowed) {
      const tagged = /^(lane|yes|street_side)$/.test(tag(sign < 0 ? "left" : "right") ?? "");
      if (taken.has(sign) || spare < (tagged ? DEPTH - 0.4 : DEPTH)) continue;
      spare -= DEPTH;
      const kerb = line.map((p) => sideOf(p, sign).reach);
      let from = 0;
      for (let i = 0; i <= line.length; i++) {
        const p = line[i];
        if (p && sideOf(p, sign).edge === "kerb" && Math.abs(sideOf(p, sign).local - kerb[i]!) < 0.5) continue;
        if (i - from > 3 * BAY.length)
          bands.push({ way, sign, run: line.slice(from, i), depth: DEPTH, kerb: kerb.slice(from, i), lined: false });
        from = i + 1;
      }
    }
  }
  return bands;
}

/** Points where one mapped way takes over from another at an angle: a bend like any other for a parked car. */
function bentJoints(lines: Lines): { x: number; z: number }[] {
  const ends = new Map<number, { x: number; z: number; out: [number, number][] }>();
  for (const [way, line] of lines) {
    const last = line.length - 1;
    const near = Math.min(BEND, last);
    for (const [id, p, q] of [
      [way.nodes[0]!, line[0]!, line[near]!],
      [way.nodes.at(-1)!, line[last]!, line[last - near]!],
    ] as const) {
      const length = Math.hypot(q.x - p.x, q.z - p.z) || 1;
      const end = ends.get(id) ?? { x: p.x, z: p.z, out: [] };
      end.out.push([(q.x - p.x) / length, (q.z - p.z) / length]);
      ends.set(id, end);
    }
  }
  return [...ends.values()].filter(({ out: [a, b, c] }) => a && b && !c && a[0] * b[0] + a[1] * b[1] > -STRAIGHT);
}

export interface Parking {
  parking: Placed[];
  bays: Marking[];
  corridors: Map<OsmWay, Corridor>;
}

export function buildParking(
  osm: Osm,
  lines: Lines,
  aisles: Lines,
  ink: Uint8Array,
  surface: { road: Mask; lot: Mask },
  crossings: Crossing[],
): Parking {
  const mapped = mappedBands(lines, ink);
  const strips = stripsFromBuildOuts(lines).filter(
    (s) => !mapped.some((m) => m.way === s.way && m.sign === s.sign && m.run.some((p) => s.run.includes(p))),
  );
  const evidence = [...mapped, ...strips];
  const bands = [...evidence, ...plausibleBands(lines, evidence)];
  const kerbs = corridorsOf(lines, strips, new Map());
  const busStops = [...osm.nodes.values()].filter((n) => n.tags.highway === "bus_stop");
  const junctions = junctionsOf(lines);
  const joints = bentJoints(lines);
  const parking: Placed[] = [];
  const bays: Marking[] = [];
  const used: Mask = new Uint8Array(GRID * GRID);

  /** Reserves the rectangle when every cell is drivable and still free. */
  const place = (
    ground: Mask,
    x: number,
    z: number,
    fx: number,
    fz: number,
    length: number,
    width: number,
  ): boolean => {
    const [l, w] = [length / 2, width / 2];
    const corner = (a: number, b: number) => [x + fx * a - fz * b, z + fz * a + fx * b];
    const cells: number[] = [];
    fillRings([[...corner(l, w), ...corner(-l, w), ...corner(-l, -w), ...corner(l, -w)]], (i) => cells.push(i));
    const lost = cells.filter((i) => !ground[i] || used[i]).length;
    if (!inSquare(x, z) || lost > cells.length * 0.04) return false;
    for (const i of cells) used[i] = 1;
    parking.push({ x: round(x), z: round(z), heading: headingOf(fx, fz) });
    return true;
  };

  // Right-hand rows first: where two do not fit, the left one gives way.
  bands.sort((a, b) => b.sign - a.sign);
  const occupied = new Map<OsmWay, Obstacle[]>();
  for (const band of bands) {
    const parallel = band.depth < 3.4;
    const taken = parallel ? PARKED : band.depth;
    const beside = occupied.get(band.way) ?? [];
    occupied.set(band.way, beside);
    const passage = band.way.tags.oneway === "yes" ? PASSAGE.oneway : PASSAGE.twoWay;
    const pitch = parallel ? BAY.length : BAY.width;
    const length = band.run[band.run.length - 1]!.s - band.run[0]!.s;
    const count = Math.floor(length / pitch);
    const lead = (length - count * pitch) / 2;
    const spot = (s: number) => {
      const i = Math.min(band.run.length - 1, Math.max(0, Math.round(s)));
      return { p: band.run[i]!, kerb: band.kerb[i]! };
    };
    const { sign, depth } = band;
    const heading = band.way.tags.oneway === "yes" ? 1 : sign;
    let row: Ring = [];
    const flush = () => {
      if (row.length >= 4 && !band.lined) bays.push({ kind: "bay", path: simplifyLine(row).map(round), width: 0.1 });
      row = [];
    };
    for (let k = 0; k < count; k++) {
      const { p, kerb } = spot(lead + (k + 0.5) * pitch);
      const inner = kerb - depth;
      const [x, z] = at(p, sign * (kerb - taken / 2));
      const facing = beside.reduce(
        (m, o) => (o.sign !== sign && Math.abs(o.s - p.s) < pitch + 4 ? Math.max(m, o.depth) : m),
        0,
      );
      // The narrowest spot beside the bay decides, and a bay needs one straight kerb behind it.
      const beam = band.run.filter((q) => Math.abs(q.s - p.s) <= pitch / 2 + 1);
      const own = beam.map((q) => sideOf(q, sign).local);
      const opposite = sign > 0 ? kerbs.get(band.way)!.left : kerbs.get(band.way)!.right;
      const line = lines.get(band.way)!;
      const across = Math.min(...beam.map((q) => opposite[line.indexOf(q)]!));
      const i = line.indexOf(p);
      const [before, after] = [line[Math.max(0, i - BEND)]!, line[Math.min(line.length - 1, i + BEND)]!];
      const blocked =
        before.tx * after.tx + before.tz * after.tz < STRAIGHT ||
        joints.some((j) => Math.hypot(j.x - x, j.z - z) < BEND + pitch / 2) ||
        Math.max(...own) - Math.min(...own) > 0.5 ||
        Math.min(kerb, ...own) + across - taken - facing < passage + 0.1 ||
        busStops.some((b) => Math.hypot(b.x - x, b.z - z) < 14) ||
        crossings.some(
          (c) =>
            Math.hypot(c.x - x, c.z - z) < c.length / 2 + c.width / 2 + 1 &&
            Math.abs((c.x - x) * p.tx + (c.z - z) * p.tz) < c.width / 2 + pitch / 2 + 1,
        ) ||
        junctions.some((j) => Math.hypot(j.x - x, j.z - z) < j.radius + CLEAR);
      const [fx, fz] = parallel ? [p.tx * heading, p.tz * heading] : [-p.tz * -sign, p.tx * -sign];
      const ok = !blocked && place(surface.road, x, z, fx, fz, parallel ? pitch : depth, parallel ? 1.9 : pitch);
      if (!ok) {
        flush();
        continue;
      }
      beside.push({ s: p.s, sign, depth: taken + 0.1, half: pitch / 2 + 0.5 });
      const start = spot(lead + k * pitch);
      const end = spot(lead + (k + 1) * pitch);
      if (!row.length) {
        row.push(...at(start.p, sign * inner));
        bays.push(tick(start, sign, depth));
      }
      row.push(...at(end.p, sign * (end.kerb - depth)));
      bays.push(tick(end, sign, depth));
    }
    flush();
    if (band.lined) bays.push(...edgeLines(band, junctions, crossings, surface.road));
  }

  for (const line of aisles.values())
    for (const sign of [-1, 1] as const)
      for (let s = BAY.width; s < line.length - BAY.width; s += BAY.width) {
        const p = line[Math.round(s)]!;
        const across = 2.9 + 2.4;
        const [x, z] = at(p, sign * across);
        const [fx, fz] = [-p.tz * sign, p.tx * sign];
        if (!place(surface.lot, x, z, fx, fz, 4.8, 2.4)) continue;
        for (const e of [-1, 1]) {
          const path = [...at(p, sign * 2.9, (e * BAY.width) / 2), ...at(p, sign * (2.9 + 4.8), (e * BAY.width) / 2)];
          bays.push({ kind: "bay", path: path.map(round), width: 0.1 });
        }
      }
  return { parking, bays: distinct(bays), corridors: corridorsOf(lines, strips, occupied) };
}

/** Around a point of an edge line, where a kerb would be too close: at the closed end of a street it cuts the strip. */
const BESIDE = Array.from({ length: 8 }, (_, k): [number, number] => [
  0.6 * Math.cos((k * Math.PI) / 4),
  0.6 * Math.sin((k * Math.PI) / 4),
]);

/** Continuous line that closes a side strip, open at crossings and junctions. */
function edgeLines(band: Band, junctions: Junction[], crossings: Crossing[], road: Mask): Marking[] {
  const out: Marking[] = [];
  let run: Ring = [];
  const flush = () => {
    if (run.length >= 12) out.push({ kind: "solid", path: simplifyLine(run).map(round), width: 0.1 });
    run = [];
  };
  band.run.forEach((p, i) => {
    const [x, z] = at(p, band.sign * (band.kerb[i]! - band.depth));
    const clear = BESIDE.every(([dx, dz]) => road[index(x + dx, z + dz)]);
    if (inSquare(x, z) && clear && !interrupted(p, x, z, junctions, crossings)) run.push(x, z);
    else flush();
  });
  flush();
  return out;
}

const interrupted = (p: Sample, x: number, z: number, junctions: Junction[], crossings: Crossing[]): boolean =>
  junctions.some((j) => Math.hypot(j.x - p.x, j.z - p.z) < j.radius + 5) ||
  crossings.some(
    (c) =>
      Math.abs((c.x - p.x) * p.tx + (c.z - p.z) * p.tz) < c.width / 2 + 1.5 && Math.hypot(c.x - x, c.z - z) < c.length,
  );

const tick = ({ p, kerb }: { p: Sample; kerb: number }, sign: Sign, depth: number): Marking => ({
  kind: "bay",
  path: [...at(p, sign * (kerb - depth)), ...at(p, sign * (kerb - 0.15))].map(round),
  width: 0.1,
});

/** Neighbouring bays share their dividing line. */
function distinct(marks: Marking[]): Marking[] {
  const seen = new Set<string>();
  return marks.filter((m) => {
    const key = m.path.map((v) => Math.round(v * 4)).join();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function buildLaneLines(lines: Lines, corridors: Map<OsmWay, Corridor>, crossings: Crossing[]): Marking[] {
  const out: Marking[] = [];
  const junctions = junctionsOf(lines);
  for (const [way, line] of lines) {
    const lanes = lanesOf(way);
    if (lanes < 2 || !/^(primary|secondary|tertiary|residential)$/.test(way.tags.highway!)) continue;
    if (way.tags.lane_markings === "no") continue;
    const twoWay = way.tags.oneway !== "yes";
    const { left, right } = corridors.get(way)!;
    if (clearWidth(line, corridors.get(way)!, junctions) < lanes * 2.6) continue;
    const forward = Number(way.tags["lanes:forward"] ?? Math.floor(lanes / 2));
    for (let k = 1; k < lanes; k++) {
      const divider = twoWay && k === lanes - forward;
      let run: Ring = [];
      const flush = () => {
        const length = Math.hypot(run[run.length - 2]! - run[0]!, run[run.length - 1]! - run[1]!);
        if (run.length >= 4 && length > 8)
          out.push({
            kind: divider && lanes > 2 ? "solid" : "dashed",
            path: simplifyLine(run).map(round),
            width: divider ? 0.15 : 0.1,
          });
        run = [];
      };
      line.forEach((p, i) => {
        const [x, z] = at(p, -left[i]! + ((left[i]! + right[i]!) * k) / lanes);
        const blocked = !inSquare(x, z) || interrupted(p, x, z, junctions, crossings);
        if (blocked) flush();
        else run.push(x, z);
      });
      flush();
    }
  }
  return out;
}

/** Open polyline: the closing edge of the ring version only adds one extra split. */
const simplifyLine = (line: Ring): Ring => (line.length > 4 ? simplify(line, 0.05) : line);
