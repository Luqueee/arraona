import type { Placed } from "../../../app/game/contracts";
import { bounds } from "../buildings/geom";
import {
  type Arm,
  armsOf,
  around,
  beside,
  type City,
  type Crossing,
  type Edge,
  facing,
  inBox,
  kerbAt,
  mouthOf,
  project,
  type Station,
  stationAt,
  turnedBack,
} from "./map";

export type Source = "photo" | "osm" | "city" | "rule";
export type Rule = "stop" | "yield";

/** One way into a junction. Distances run from the junction outwards. */
export interface Approach {
  arm: Arm;
  /** Where the street proper begins. */
  mouth: number;
  /** Zebra across it close to the junction. */
  zebra: { crossing: Crossing; s: number } | null;
  /** Where cars wait. */
  line: number;
  /** A short piece between two nodes of what is one junction to a driver: nothing is signed there. */
  inner: boolean;
  signal: Source | null;
  rule: { kind: Rule; source: Source } | null;
}

export interface Junction {
  node: string;
  x: number;
  z: number;
  arms: Arm[];
  approaches: Approach[];
  round: boolean;
}

/** From the edge of a zebra to the line before it. */
const BEFORE_ZEBRA = 1;
/** A zebra further than this from the mouth belongs to the street, not to its junction. */
const ZEBRA_REACH = 9;
const SERVICE = /^service/;
/** Junctions closer than this along a street are one to a driver; the legs of a roundabout are short. */
const INNER = { street: 24, round: 10 };

const RANK: Record<string, number> = {
  primary: 5,
  secondary: 4,
  tertiary: 3,
  unclassified: 2,
  residential: 2,
  living_street: 1,
  service: 0,
};
export const rankOf = (arm: Arm): number => {
  const { highway } = arm.edge.way;
  return RANK[highway.replace("_link", "")]! - (highway.endsWith("_link") ? 0.5 : 0);
};

/** From the middle of a zebra to its farthest corner at most, metres. */
export const LONGEST = 16;

/** Zebras across a street, with the distance along it. */
export function zebrasOn(city: City, path: number[], reach: number): { crossing: Crossing; s: number }[] {
  const found: { crossing: Crossing; s: number }[] = [];
  for (const crossing of inBox(city.crossings, bounds(path), LONGEST)) {
    const p = project(path, crossing.x, crossing.z);
    if (p.s <= 0 || p.s > reach || p.d > crossing.length / 2) continue;
    const across = Math.abs(p.station.dx * -Math.sin(crossing.heading) + p.station.dz * -Math.cos(crossing.heading));
    if (across < 0.6) found.push({ crossing, s: p.s });
  }
  return found.sort((a, b) => a.s - b.s);
}

export function junctionsOf(city: City): Junction[] {
  const out: Junction[] = [];
  for (const [node, { x, z }] of city.at) {
    const arms = armsOf(city, node);
    const streets = arms.filter((a) => !SERVICE.test(a.edge.way.highway));
    if (streets.length < 3) continue;
    const round = arms.some((a) => a.edge.way.roundabout);
    const approaches = streets
      .filter((a) => a.arrives)
      .map((arm): Approach => {
        const mouth = mouthOf(city, arm);
        const zebra = zebrasOn(city, arm.path, Math.min(arm.length, mouth + ZEBRA_REACH))[0] ?? null;
        const line = zebra ? zebra.s + zebra.crossing.width / 2 + BEFORE_ZEBRA : mouth + 0.6;
        const inner =
          !!arm.edge.way.roundabout ||
          arm.length < line + 2 ||
          (city.at.get(arm.far)!.edges.length > 2 && arm.length < (round ? INNER.round : INNER.street));
        return { arm, mouth, zebra, line, inner, signal: null, rule: null };
      });
    out.push({ node, x, z, arms: streets, approaches, round });
  }
  return out;
}

/** The place at `s` metres from the junction, looking the way of those who drive towards it. */
export function driverAt(a: Approach, s = a.line): Station {
  const p = stationAt(a.arm.path, s);
  // Middle lines wobble where ways meet: the direction is that of eight metres of street.
  const [from, to] = [stationAt(a.arm.path, s - 2), stationAt(a.arm.path, Math.min(a.arm.length, s + 6))];
  const l = Math.hypot(to.x - from.x, to.z - from.z);
  return turnedBack(l > 3 ? { x: p.x, z: p.z, dx: (to.x - from.x) / l, dz: (to.z - from.z) / l } : p);
}

/** Distance from a point to the box of a zebra. */
function awayFrom(c: Crossing, x: number, z: number): number {
  const [ax, az] = [-Math.sin(c.heading), -Math.cos(c.heading)];
  const [dx, dz] = [x - c.x, z - c.z];
  return Math.hypot(
    Math.max(0, Math.abs(dx * ax + dz * az) - c.length / 2),
    Math.max(0, Math.abs(dx * -az + dz * ax) - c.width / 2),
  );
}

/** Roundabouts, each as the junctions around it. */
function ringsOf(junctions: Junction[]): Junction[][] {
  const at = new Map(junctions.map((j) => [j.node, j]));
  const rings: Junction[][] = [];
  const seen = new Set<Junction>();
  for (const start of junctions) {
    if (!start.round || seen.has(start)) continue;
    const ring: Junction[] = [];
    const stack = [start];
    for (let j = stack.pop(); j; j = stack.pop()) {
      if (seen.has(j)) continue;
      seen.add(j);
      ring.push(j);
      for (const arm of j.arms) {
        const next = at.get(arm.far);
        if (arm.edge.way.roundabout && next?.round) stack.push(next);
      }
    }
    rings.push(ring);
  }
  return rings;
}

/** A place away from the junctions where a light stops the traffic of a street. */
export interface Halt {
  station: Station;
  way: Edge;
}

/** Marks the approaches that lights rule: those of the streets file, then those that have a post of the city's map. */
export function applySignals(
  city: City,
  junctions: Junction[],
  known: Placed[],
  posts: { x: number; z: number }[],
): { lights: Placed[]; halts: Halt[] } {
  for (const s of known) {
    const [fx, fz] = [-Math.sin(s.heading), -Math.cos(s.heading)];
    let best: { a: Approach; d: number } | null = null;
    for (const j of around(junctions, s.x, s.z, 45)) {
      for (const a of j.approaches) {
        const p = project(a.arm.path, s.x, s.z);
        // Its front looks at those who come: away from the junction.
        if (p.station.dx * fx + p.station.dz * fz < 0.7 || p.s > a.line + 14 || p.d > a.arm.edge.way.width / 2 + 5)
          continue;
        if (!best || p.d + p.s * 0.2 < best.d) best = { a, d: p.d + p.s * 0.2 };
      }
    }
    if (best) best.a.signal = "osm";
  }
  const free = posts.filter((p) => !known.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < 8));
  const lit = new Set(
    city.crossings.filter((c) => [...around(free, c.x, c.z, LONGEST)].some((p) => awayFrom(c, p.x, p.z) < 3.5)),
  );
  for (const j of junctions)
    for (const a of j.approaches) {
      if (a.signal || a.inner) continue;
      const half = a.arm.edge.way.width / 2;
      const beside = [...around(free, j.x, j.z, a.line + 30)]
        .map((p) => project(a.arm.path, p.x, p.z))
        .filter((at) => at.s > 1.5 && at.s < a.arm.length && at.d > half * 0.6 && at.d < half + 4.5);
      if (a.zebra ? lit.has(a.zebra.crossing) : beside.some((at) => at.s > a.mouth - 3 && at.s < a.line + 5))
        a.signal = "city";
      if (a.zebra) continue;
      // Two posts face to face stand at a crossing that no map has: cars wait before it.
      const pair = beside.find(
        (r) => r.side > 0 && r.s < a.line + 14 && beside.some((l) => l.side < 0 && Math.abs(l.s - r.s) < 4),
      );
      if (!pair) continue;
      a.signal = "city";
      a.line = Math.min(pair.s + 2.5, a.arm.length - 1);
    }
  // Where most ways in have a light, the city's map lacks the post of the others.
  const fill = (approaches: Approach[]) => {
    const open = approaches.filter((a) => !a.signal && !a.inner);
    const n = approaches.filter((a) => a.signal === "city").length;
    if (n >= 2 && n >= open.length) for (const a of open) a.signal = "rule";
  };
  for (const ring of ringsOf(junctions)) fill(ring.flatMap((j) => j.approaches));
  for (const j of junctions) if (!j.round) fill(j.approaches);

  const added: Placed[] = [];
  const halts: Halt[] = [];
  const put = (p: Station, width: number): boolean => {
    const [ax, az] = beside(p, Math.min(kerbAt(city, p, 1) ?? Infinity, width / 2 + 2.5) + 0.5);
    // Where the city's map has the very post, there.
    const post = free
      .filter((o) => Math.hypot(o.x - ax, o.z - az) < 5 && (o.x - p.x) * -p.dz + (o.z - p.z) * p.dx > 1)
      .sort((a, b) => Math.hypot(a.x - ax, a.z - az) - Math.hypot(b.x - ax, b.z - az))[0];
    const [x, z] = post ? [post.x, post.z] : [ax, az];
    const near = (s: Placed) => Math.hypot(s.x - x, s.z - z) < 7 && Math.cos(s.heading - facing(-p.dx, -p.dz)) > 0.5;
    if (known.some(near) || added.some(near)) return false;
    added.push({ x: Math.round(x * 100) / 100, z: Math.round(z * 100) / 100, heading: facing(-p.dx, -p.dz) });
    return true;
  };
  for (const j of junctions)
    for (const a of j.approaches) if (a.signal && a.signal !== "osm") put(driverAt(a), a.arm.edge.way.width);

  // Crossings with a light where none of the ways into a junction has stopped the traffic yet.
  const ruled = junctions.filter((j) => j.approaches.some((a) => a.signal));
  const halt = (edge: Edge, at: Station, before: number) => {
    for (const way of edge.way.oneway ? [at] : [at, turnedBack(at)]) {
      const behind = (j: Junction) => {
        const [dx, dz] = [j.x - at.x, j.z - at.z];
        if (Math.hypot(dx, dz) > 24 || dx * way.dx + dz * way.dz > 0) return false;
        // The street itself may cross that junction without a light.
        const same = j.approaches.find((a) => {
          const there = driverAt(a);
          return there.dx * way.dx + there.dz * way.dz > 0.85;
        });
        return !same || same.signal !== null;
      };
      if ([...around(ruled, at.x, at.z, 24)].some(behind)) continue;
      const [x, z] = beside(way, 0, -before);
      const station = { ...way, x, z };
      if (put(station, edge.way.width)) halts.push({ station, way: edge });
    }
  };
  for (const c of lit)
    for (const edge of city.near(c.x, c.z, 2)) {
      const p = project(edge.path, c.x, c.z);
      if (p.d > 2 || Math.abs(p.station.dx * -Math.sin(c.heading) + p.station.dz * -Math.cos(c.heading)) > 0.6)
        continue;
      halt(edge, p.station, c.width / 2 + BEFORE_ZEBRA);
      break;
    }
  // Posts face to face away from any crossing that the maps have.
  for (const right of free)
    for (const edge of city.near(right.x, right.z, 12)) {
      const half = edge.way.width / 2;
      const flanks = (side: number) => side > half * 0.6 && side < half + 4.5;
      const r = project(edge.path, right.x, right.z);
      if (edge.way.roundabout || !flanks(r.side) || r.d > Math.abs(r.side) + 0.1) continue;
      const faced = [...around(free, right.x, right.z, 40)].some((o) => {
        const l = project(edge.path, o.x, o.z);
        return flanks(-l.side) && Math.abs(l.s - r.s) < 4;
      });
      if (!faced || zebrasOn(city, edge.path, Infinity).some((o) => lit.has(o.crossing) && Math.abs(o.s - r.s) < 8))
        continue;
      if (halts.some((h) => Math.hypot(h.station.x - r.station.x, h.station.z - r.station.z) < 14)) continue;
      if (
        [...around(junctions, right.x, right.z, 60)].some((j) =>
          j.approaches.some(
            (a) =>
              a.signal &&
              a.arm.edge === edge &&
              Math.hypot(driverAt(a).x - r.station.x, driverAt(a).z - r.station.z) < 14,
          ),
        )
      )
        continue;
      halt(edge, r.station, 2.5);
    }
  return { lights: added, halts };
}
