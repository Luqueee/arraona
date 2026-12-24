import type { Ring } from "@arraona/shared";
import { CENTRE, REACH, WIDE } from "../cell";
import { CELL, GRID, Ink } from "./sources/btm";
import type { OsmArea, OsmWay } from "./sources/osm";
import { cellOf, dilate, fillRings, flood, type Mask, trace } from "./sources/raster";
import { type Region, regionOf, subtract, union, unionOf } from "./region";

/** How far each side of the carriageway reaches, measured every metre along a way. */
export interface Sample {
  x: number;
  z: number;
  /** Unit direction of travel along the path; its right-hand side is (-tz, tx). */
  tx: number;
  tz: number;
  /** Distance along the way. */
  s: number;
  left: Side;
  right: Side;
}
export interface Side {
  /** Usual distance from the centreline to the edge of the carriageway around here. */
  reach: number;
  /** Distance at this very sample: follows loading bays and kerb extensions, ignores symbols on the map. */
  local: number;
  /** flush: level with the paving beside it. none: a single platform where the edge is our own choice. */
  edge: "kerb" | "flush" | "none";
  /** Distance to the facade. */
  facade: number;
}

type Line = Omit<Sample, "left" | "right">[];

/** Longest dash gap to bridge in a kerb line, in cells to each side. */
const BRIDGE = 3;
const RAY = 14;
const WINDOW = 12;
/** Share of the window that has to agree on a distance before it counts as an edge. */
const AGREE = { street: 0.35, living: 0.6 };
/** A kerb may wander this far from its median before the excess has to prove it is not a leak. */
const SLACK = 0.45;
const LEAK_AREA = 500;
/** Beyond this distance a pedestrian way crosses a square instead of running between facades. */
const OPEN = 10;
/** Deepest widening a kerb line may show against its usual reach. */
const RECESS = 3.2;
/** Around a junction the traced outline replaces the ribbons, corner radii included. */
const CORNER = 8;
/** Traced widenings smaller than this are left to the ribbons. */
const WIDENING = 25;

export interface Roads {
  asphalt: Region;
  samples: Map<OsmWay, Sample[]>;
}

export function traceRoads(ink: Uint8Array, ways: OsmWay[], squares: OsmArea[]): Roads {
  const open: Mask = new Uint8Array(ink.length);
  const wall: Mask = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) {
    const v = ink[i];
    if (v === Ink.None || v === Ink.Pale || v === Ink.Green) open[i] = 1;
    else wall[i] = 1;
  }
  const walls = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) if (ink[i] === Ink.Building) walls[i] = 1;
  const facade = dilate(walls, 5);
  const inside = dilate(wall, BRIDGE);
  for (let i = 0; i < inside.length; i++) inside[i]! ^= 1;
  recentre(ways, inside, facade);
  const seeds: number[] = [];
  for (const way of ways)
    for (const p of resample(way.path)) {
      const i = index(p.x, p.z);
      if (i >= 0) seeds.push(i);
    }
  const filled = dilate(flood(inside, seeds), BRIDGE);
  const gaps = new Uint8Array(ink.length);
  for (let i = 0; i < filled.length; i++) {
    filled[i]! &= open[i]!;
    if (!filled[i] && ink[i] !== Ink.Building) gaps[i] = 1;
  }
  const centre = new Uint8Array(ink.length);
  for (const s of seeds) centre[s] = 1;
  // Manholes, spot heights and bollards punch holes; real traffic islands are larger.
  const islands = new Uint8Array(ink.length);
  components(
    gaps,
    (cells) => {
      const area = cells.length * CELL ** 2;
      // A kerb with open ground on both sides is a thin gap too, but a long one.
      if (area < 10 && spanOf(cells) < 4.5) for (const i of cells) filled[i] = 1;
      else if (area >= 10 && area < LEAK_AREA && !cells.some((i) => facade[i] || centre[i]))
        for (const i of cells) islands[i] = 1;
    },
    true,
  );

  const samples = new Map<OsmWay, Sample[]>();
  const core = new Uint8Array(ink.length);
  const reachable = new Uint8Array(ink.length);
  const lines = ways.map((way) => resample(way.path));
  const beside = besideOf(lines);
  for (const [w, way] of ways.entries()) {
    // With no kerb before the next street, the carriageway is shared and each one has its half.
    const half = (side: Side, next: number): Side =>
      side.reach < next ? side : { ...side, reach: next / 2, local: next / 2, edge: "none" };
    const line = measure(way, lines[w]!, filled, ink).map((p, i) => ({
      ...p,
      left: half(p.left, beside[w]![i]!.left),
      right: half(p.right, beside[w]![i]!.right),
    }));
    samples.set(way, line);
    for (let i = 0; i + 1 < line.length; i++) {
      const a = line[i]!;
      const b = line[i + 1]!;
      stamp(reachable, a, b, (side) => side.reach + (side.edge === "kerb" ? SLACK : 0));
      stamp(core, a, b, (side) => (side.edge === "kerb" ? Math.min(side.reach - 0.3, 1.5) : side.reach));
    }
  }

  const road = new Uint8Array(ink.length);
  const excess = new Uint8Array(ink.length);
  const traced = new Uint8Array(ink.length);
  for (let i = 0; i < road.length; i++) {
    if (ink[i] === Ink.Building) continue;
    if (core[i] || (reachable[i] && filled[i])) road[i] = 1;
    else if (filled[i]) excess[i] = 1;
  }
  const platform = new Uint8Array(ink.length);
  for (const a of squares) fillRings([a.ring, ...a.holes], (i) => (platform[i] = 1));
  components(excess, (cells) => {
    if (cells.length * CELL ** 2 > LEAK_AREA) return;
    if (cells.some((i) => facade[i] || platform[i])) return;
    const wide = cells.length * CELL ** 2 > WIDENING;
    for (const i of cells) {
      road[i] = 1;
      if (wide) traced[i] = 1;
    }
  });
  for (const j of junctionsOf(samples)) {
    const r = j.radius + CORNER;
    const disc: Ring = [];
    for (let a = 0; a < 24; a++)
      disc.push(j.x + r * Math.cos((a * Math.PI) / 12), j.z + r * Math.sin((a * Math.PI) / 12));
    fillRings([disc], (i) => {
      if (road[i]) traced[i] = 1;
    });
  }
  // The kerb line itself is one or two cells wide: meet it halfway.
  const outline = (mask: Mask) => {
    const grown = dilate(mask, 1);
    for (let i = 0; i < grown.length; i++) if (ink[i] === Ink.Building) grown[i] = 0;
    return regionOf(
      trace(grown)
        .map(smooth)
        .filter((r) => r.length >= 6),
    );
  };
  for (const b of BUILT_SINCE) {
    const [x, z] = [b.x - CENTRE.x, b.z - CENTRE.z];
    if (Math.max(Math.abs(x), Math.abs(z)) < REACH) extendKerb(samples, { ...b, x, z });
  }
  const ribbons = unionOf([...samples.values()].map((line) => ({ ring: ribbonOf(line), holes: [] })));
  const asphalt = subtract(
    union(ribbons, outline(traced)),
    regionOf(
      trace(islands)
        .map(smooth)
        .filter((r) => r.length >= 6),
    ),
  );
  return { asphalt, samples };
}

/**
 * Kerb build-outs that the orthophoto shows but the city map predates. Position is the middle of the build-out, in
 * map coordinates.
 * Calderón: boarding platform of the TUS stop "Mercat Central" (OSM node 7747552223), pale paving between the old kerb
 * and the white edge line of the stopping strip.
 */
const BUILT_SINCE: BuildOut[] = [{ x: -55.7, z: 11.3, length: 16, depth: 3 }];
interface BuildOut {
  x: number;
  z: number;
  length: number;
  depth: number;
}

function extendKerb(samples: Map<OsmWay, Sample[]>, { x, z, length, depth }: BuildOut): void {
  let best: { line: Sample[]; p: Sample; d: number } | null = null;
  for (const line of samples.values())
    for (const p of line) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (!best || d < best.d) best = { line, p, d };
    }
  if (!best) return;
  const { line, p } = best;
  const side = (x - p.x) * -p.tz + (z - p.z) * p.tx < 0 ? "left" : "right";
  for (const q of line) if (Math.abs(q.s - p.s) <= length / 2) q[side] = { ...q[side], local: q[side].reach - depth };
}

/** Pulls the measured edges in to the finished road, whose corners and straightened kerbs may lie closer. */
export function fitTo(road: Mask, samples: Map<OsmWay, Sample[]>): void {
  const reach = (p: Sample, sign: 1 | -1): number => {
    const { local } = sign < 0 ? p.left : p.right;
    for (let d = 0; d < local; d += CELL / 2) {
      const x = p.x - p.tz * sign * d;
      const z = p.z + p.tx * sign * d;
      if (Math.abs(x) > WIDE || Math.abs(z) > WIDE) return local;
      if (!road[index(x, z)]) return d || local;
    }
    return local;
  };
  for (const line of samples.values()) {
    const fitted = line.map((p) => ({ left: reach(p, -1), right: reach(p, 1) }));
    // A street that ends in a square ends across its lanes too: its last metres go by the width just before.
    const last = line.length - 1;
    line.forEach((p, i) => {
      const from = fitted[Math.max(Math.min(4, last >> 1), Math.min(Math.max(last - 4, last >> 1), i))]!;
      p.left = { ...p.left, local: Math.min(p.left.local, from.left) };
      p.right = { ...p.right, local: Math.min(p.right.local, from.right) };
    });
  }
}

/** Outline of a street between its two kerbs. */
function ribbonOf(line: Sample[]): Ring {
  const [first, last] = [line[0]!, line.at(-1)!];
  // The asphalt of a dead end runs on a little past the last point of its centreline; the ends of a loop overlap.
  const beyond = Math.hypot(first.x - last.x, first.z - last.z) < 0.1 ? 1.5 : 0.3;
  const edge = (sign: 1 | -1): Ring => {
    const out: Ring = [];
    line.forEach((p, i) => {
      const d = sign * ((sign < 0 ? p.left : p.right).local + CELL / 2);
      const past = i === 0 ? -beyond : i === line.length - 1 ? beyond : 0;
      out.push(p.x + p.tx * past - p.tz * d, p.z + p.tz * past + p.tx * d);
    });
    return out.length > 4 ? simplify(out, 0.07) : out;
  };
  const right = edge(1);
  const ring = edge(-1);
  for (let i = right.length - 2; i >= 0; i -= 2) ring.push(right[i]!, right[i + 1]!);
  return ring;
}

/** Where three or more carriageway arms meet; the radius is half the widest arm. */
export interface Junction {
  x: number;
  z: number;
  radius: number;
}

export function junctionsOf(lines: Map<OsmWay, Sample[]>): Junction[] {
  const arms = new Map<number, { x: number; z: number; degree: number; radius: number }>();
  for (const [way, line] of lines) {
    const width = median(line.map((p) => p.left.reach + p.right.reach));
    way.nodes.forEach((id, i) => {
      const j = arms.get(id) ?? { x: way.path[2 * i]!, z: way.path[2 * i + 1]!, degree: 0, radius: 0 };
      j.degree += i === 0 || i === way.nodes.length - 1 ? 1 : 2;
      j.radius = Math.max(j.radius, width / 2);
      arms.set(id, j);
    });
  }
  return [...arms.values()].filter((j) => j.degree > 2);
}

/** Facade-to-facade reach of ways that have no carriageway. */
export function measureWays(ways: OsmWay[], ink: Uint8Array): Map<OsmWay, Sample[]> {
  const nothing = new Uint8Array(ink.length);
  return new Map(
    ways.map((way) => {
      const line = measure(way, resample(way.path), nothing, ink);
      const reach = (k: "left" | "right", i: number): Side => {
        const near = line.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).map((p) => p[k].facade);
        const free = median(near);
        return { ...line[i]![k], reach: free < OPEN ? free + 0.5 : OPEN / 2, edge: "none" };
      };
      return [way, line.map((p, i) => ({ ...p, left: reach("left", i), right: reach("right", i) }))];
    }),
  );
}

export function index(x: number, z: number): number {
  const c = cellOf(x);
  const r = cellOf(z);
  return r >= 0 && c >= 0 && r < GRID && c < GRID ? r * GRID + c : -1;
}

/** One point per metre with a direction averaged over the neighbouring metre, so offsets do not cross in bends. */
function resample(path: Ring): Line {
  const pts: { x: number; z: number; s: number }[] = [];
  let s = 0;
  let carry = 0;
  for (let i = 2; i < path.length; i += 2) {
    const ax = path[i - 2]!;
    const az = path[i - 1]!;
    const length = Math.hypot(path[i]! - ax, path[i + 1]! - az);
    if (length === 0) continue;
    for (; carry < length; carry += 1) {
      const t = carry / length;
      pts.push({ x: ax + (path[i]! - ax) * t, z: az + (path[i + 1]! - az) * t, s: s + carry });
    }
    carry -= length;
    s += length;
  }
  pts.push({ x: path[path.length - 2]!, z: path[path.length - 1]!, s });
  return pts.map((p, i) => ({ ...p, ...direction(pts, i) }));
}

/** Distance to the nearest street that runs along on each side, Infinity where there is none. */
interface Beside {
  left: number;
  right: number;
}

/** Looks beside every point of every line. Streets that go on in the same line or part at a fork do not count. */
function besideOf(lines: Line[]): Beside[][] {
  const BOX = 4;
  const FAR = 16;
  const NEAR = 2.5;
  /** Two carriageways of one road run together at least this far, metres. */
  const TOGETHER = 30;
  const key = (x: number, z: number) => Math.floor(x / BOX) * 4096 + Math.floor(z / BOX);
  const grid = new Map<number, { line: Line; p: Line[number] }[]>();
  for (const line of lines)
    for (const p of line) {
      const k = key(p.x, p.z);
      const box = grid.get(k);
      if (box) box.push({ line, p });
      else grid.set(k, [{ line, p }]);
    }
  return lines.map((line) => {
    const found = line.map((p) => {
      const out: Beside = { left: Infinity, right: Infinity };
      for (let x = p.x - FAR; x <= p.x + FAR; x += BOX)
        for (let z = p.z - FAR; z <= p.z + FAR; z += BOX)
          for (const { line: other, p: q } of grid.get(key(x, z)) ?? []) {
            if (other === line || Math.abs(p.tx * q.tx + p.tz * q.tz) < 0.94) continue;
            const [dx, dz] = [q.x - p.x, q.z - p.z];
            if (Math.abs(dx * p.tx + dz * p.tz) > 0.8) continue;
            const d = dz * p.tx - dx * p.tz;
            if (d > NEAR) out.right = Math.min(out.right, d);
            else if (d < -NEAR) out.left = Math.min(out.left, -d);
          }
      return out;
    });
    for (const side of ["left", "right"] as const)
      for (let i = 0; i < found.length; i++) {
        const from = i;
        while (i < found.length && found[i]![side] < Infinity) i++;
        if (i - from < TOGETHER) for (let k = from; k < i; k++) found[k]![side] = Infinity;
      }
    return found;
  });
}

/** Nodes where ways meet; their position must survive any correction of the centreline. */
export function sharedNodes(ways: Iterable<OsmWay>): Set<number> {
  const seen = new Set<number>();
  const shared = new Set<number>();
  for (const way of ways)
    for (const id of new Set(way.nodes)) {
      if (seen.has(id)) shared.add(id);
      seen.add(id);
    }
  return shared;
}

/** Mapped vertices with their distance along the way. */
export function vertices(way: OsmWay): { id: number; s: number; x: number; z: number }[] {
  let s = 0;
  return way.nodes.map((id, i) => {
    const x = way.path[2 * i]!;
    const z = way.path[2 * i + 1]!;
    if (i > 0) s += Math.hypot(x - way.path[2 * i - 2]!, z - way.path[2 * i - 1]!);
    return { id, s, x, z };
  });
}

/**
 * Lines the orthophoto confirms where the city map misleads. Carrer de Manaut is a blind alley under two metres wide
 * between walls, next to an open plot that passes for a street.
 */
// On Carrer de la Cala the edge of the shared paving leads into parcel 4805033DG2040A.
const AS_MAPPED = new Set([663316342, 1233757058]);

/**
 * Slides centrelines that run on or beyond a kerb back onto the carriageway. Ways that meet keep meeting, and two that
 * share a carriageway without a kerb between them keep to their halves.
 * `open` is the ground more than BRIDGE cells away from any line, so kerbs split it into carriageway and sidewalks.
 */
function recentre(ways: OsmWay[], open: Mask, facade: Mask): void {
  const MARGIN = 1.5;
  const shiftsOf = (line: Line, beside: Beside[], single: boolean): [x: number, z: number][] => {
    const options = line.map((p, i) => {
      const { left, right } = beside[i]!;
      const cell = (d: number) => index(p.x - p.tz * d, p.z + p.tx * d);
      const found: { a: number; b: number; cost: number }[] = [];
      for (let d = -RAY; d <= RAY; d += CELL) {
        if (!open[cell(d)]) continue;
        const a = d;
        while (d <= RAY && open[cell(d + CELL)]) d += CELL;
        // On a shared platform only a clearly drawn lane says more than the mapped line.
        if (d - a < 0.9 || d - a > (single ? 7 : 1.5 * RAY)) continue;
        // Ground with a facade on one side only is a sidewalk; between two facades it is an alley.
        const sidewalk = facade[cell(a - 0.5)] !== facade[cell(d + 0.5)];
        const from = a < -left && d > -left ? -left / 2 : a - BRIDGE * CELL;
        const to = a < right && d > right ? right / 2 : d + BRIDGE * CELL;
        const away = Math.max(0, from + BRIDGE * CELL, BRIDGE * CELL - to);
        if (from < to && away < 5) found.push({ a: from, b: to, cost: away + (sidewalk ? 2.5 : 0) });
      }
      return found;
    });
    type Option = (typeof options)[number][number];
    const cheapest = (found: Option[], extra: (o: Option) => number): Option | null =>
      found.reduce<Option | null>((m, o) => (!m || o.cost + extra(o) < m.cost + extra(m) ? o : m), null);
    const first = options.map((found) => cheapest(found, () => 0));
    // Where the mapped line runs along a kerb both sides look alike: stay in the lane of the stretch around it.
    const wanted = options.map((found, i) => {
      const around = first.slice(Math.max(0, i - 30), i + 31).filter((o) => o !== null);
      if (!around.length) return null;
      const guide = median(around.map((o) => (o.a + o.b) / 2));
      const best = cheapest(found, (o) => Math.abs((o.a + o.b) / 2 - guide));
      if (!best) return null;
      const { a, b } = best;
      const room = Math.min(MARGIN, (b - a) / 2);
      return { needed: Math.max(a + room, Math.min(0, b - room)), centre: (a + b) / 2 };
    });
    // A line that hugs or leaves its lane anywhere for long is moved to the middle of it everywhere, so that it stays
    // parallel to the kerbs; any other line is left as mapped.
    const known = wanted.filter((d) => d !== null);
    const stray = known.filter((d) => Math.abs(d.needed) > 0.3).length > 0.2 * known.length;
    const vague = single && known.length < 0.7 * wanted.length;
    const steady = line.map((_, i) => {
      if (vague || !stray) return 0;
      const near = wanted.slice(Math.max(0, i - 10), i + 11).filter((d) => d !== null);
      return near.length ? median(near.map((d) => d.centre)) : 0;
    });
    return line.map((p, i) => {
      const near = steady.slice(Math.max(0, i - 10), i + 11);
      const d = near.reduce((a, b) => a + b, 0) / near.length;
      return [-p.tz * d, p.tx * d];
    });
  };

  const shared = sharedNodes(ways);
  const lines = ways.map((way) => resample(way.path));
  const beside = besideOf(lines);
  const plans = ways.map((way, i) => {
    const line = lines[i]!;
    const shifts = AS_MAPPED.has(way.id)
      ? line.map((): [number, number] => [0, 0])
      : shiftsOf(line, beside[i]!, way.tags.highway === "living_street");
    return { way, line, shifts, nodes: vertices(way) };
  });
  const joints = new Map<number, { x: number; z: number; n: number }>();
  for (const { line, shifts, nodes } of plans)
    for (const v of nodes) {
      if (!shared.has(v.id)) continue;
      const [x, z] = shifts[Math.min(line.length - 1, Math.round(v.s))]!;
      const j = joints.get(v.id) ?? { x: 0, z: 0, n: 0 };
      joints.set(v.id, { x: j.x + x, z: j.z + z, n: j.n + 1 });
    }

  let made = -1;
  for (const { way, line, shifts, nodes } of plans) {
    const fixed = nodes.filter((v) => shared.has(v.id)).map((v) => ({ s: v.s, ...joints.get(v.id)! }));
    const moved = line.map((p, i) => {
      let [x, z] = shifts[i]!;
      const near = fixed.reduce<(typeof fixed)[number] | null>(
        (a, b) => (a && Math.abs(a.s - p.s) < Math.abs(b.s - p.s) ? a : b),
        null,
      );
      if (near) {
        const w = Math.min(1, Math.abs(near.s - p.s) / 12);
        x = x * w + (near.x / near.n) * (1 - w);
        z = z * w + (near.z / near.n) * (1 - w);
      }
      return { s: p.s, x: p.x + x, z: p.z + z };
    });
    const mapped = nodes.map((v) => {
      const joint = joints.get(v.id);
      if (joint) return { ...v, x: v.x + joint.x / joint.n, z: v.z + joint.z / joint.n };
      const i = Math.min(line.length - 1, Math.round(v.s));
      return { ...v, x: v.x + moved[i]!.x - line[i]!.x, z: v.z + moved[i]!.z - line[i]!.z };
    });
    const bends = keepIndices(
      moved.flatMap((p) => [p.x, p.z]),
      0.1,
    ).map((i) => ({ id: made--, ...moved[i]! }));
    const all = [...mapped, ...bends.filter((p) => mapped.every((v) => Math.abs(v.s - p.s) > 1.5))].sort(
      (a, b) => a.s - b.s,
    );
    way.nodes = all.map((v) => v.id);
    way.path = all.flatMap((v) => [v.x, v.z]);
  }
}

function direction(points: { x: number; z: number }[], i: number): { tx: number; tz: number } {
  const a = points[Math.max(0, i - 1)]!;
  const b = points[Math.min(points.length - 1, i + 1)]!;
  const l = Math.hypot(b.x - a.x, b.z - a.z) || 1;
  return { tx: (b.x - a.x) / l, tz: (b.z - a.z) / l };
}

function measure(way: OsmWay, line: Line, filled: Mask, ink: Uint8Array): Sample[] {
  const cast = (p: { x: number; z: number; tx: number; tz: number }, sign: number) => {
    let edge = RAY;
    let facade = 40;
    // The centreline may start slightly off the road.
    let entered = false;
    for (let d = 0; d < 40; d += CELL) {
      const i = index(p.x - p.tz * sign * d, p.z + p.tx * sign * d);
      if (i < 0) break;
      if (filled[i]) entered = true;
      else if (edge === RAY && d < RAY && (entered || d > 2.5)) edge = d;
      if (ink[i] === Ink.Building) {
        facade = d;
        break;
      }
    }
    const drawn = [0, CELL, 2 * CELL].some(
      (d) => ink[index(p.x - p.tz * sign * (edge + d), p.z + p.tx * sign * (edge + d))] === Ink.Dark,
    );
    let kind: Side["edge"] = edge < RAY - 1 && (drawn || facade - edge > 0.35) ? "kerb" : "none";
    if (kind === "kerb")
      for (let d = edge; d < edge + 0.4; d += CELL) {
        const i = index(p.x - p.tz * sign * d, p.z + p.tx * sign * d);
        if (i >= 0 && ink[i] === Ink.Flush) kind = "flush";
      }
    return { reach: edge, facade, kind };
  };
  const casts = line.map((p) => [cast(p, -1), cast(p, 1)] as const);
  const lanes = Number(way.tags.lanes ?? (way.tags.oneway === "yes" ? 1 : 2));
  const platformHalf = Math.max(1.75, lanes * 1.5);
  const agree = way.tags.highway === "living_street" ? AGREE.living : AGREE.street;
  const single = way.tags.highway === "living_street";
  const side = (i: number, k: 0 | 1): Side => {
    const near = casts.slice(Math.max(0, i - WINDOW), i + WINDOW + 1).map((c) => c[k]);
    const { facade } = casts[i]![k];
    const hits = near.filter((c) => c.kind !== "none");
    if (hits.length >= 3) {
      const reach = median(hits.map((c) => c.reach));
      const agreed = hits.filter((c) => Math.abs(c.reach - reach) < 0.5);
      if (agreed.length >= agree * near.length) {
        const flush = agreed.filter((c) => c.kind === "flush").length > agreed.length / 3;
        return { reach, local: reach, edge: flush ? "flush" : "kerb", facade };
      }
    }
    const free = median(near.map((c) => c.facade));
    const reach = Math.min(platformHalf, Math.max(1, free - (single ? 0.8 : 0.3)));
    return { reach, local: reach, edge: "none", facade };
  };
  const track = (k: 0 | 1): Side[] => {
    const sides = casts.map((_, i) => side(i, k));
    const known = sides.filter((s) => s.edge !== "none").length;
    if (single && known < 0.6 * sides.length) {
      // Scattered furniture is no edge: keep one even strip down the platform.
      const free = sides.map((s) => s.facade).sort((a, b) => a - b)[Math.floor(sides.length * 0.2)]!;
      const reach = Math.min(platformHalf, Math.max(1.5, free - 0.6));
      return sides.map((s) => ({ ...s, reach, local: reach, edge: "none" }));
    }
    // A gap in the evidence elsewhere is still an edge: carry on from the nearest one.
    if (known)
      sides.forEach((s, i) => {
        if (s.edge !== "none") return;
        for (let d = 1; d < sides.length; d++) {
          const from = [sides[i - d], sides[i + d]].find((o) => o && o.edge !== "none");
          if (!from) continue;
          sides[i] = { ...s, reach: Math.min(from.reach, Math.max(1.5, s.facade - 0.3)), edge: from.edge };
          return;
        }
      });
    // Planters and benches along a shared platform are no change of its edge.
    const steps = sides.map((s, i) => {
      if (single) return s.reach;
      const near = casts
        .slice(Math.max(0, i - 4), i + 5)
        .map((c) => c[k])
        .filter((c) => c.kind !== "none" && c.reach < s.reach + RECESS);
      return s.edge !== "none" && near.length >= 5 ? median(near.map((c) => c.reach)) : s.reach;
    });
    return sides.map((s, i) => {
      // Average along the kerb, but not across a step.
      const near = steps.slice(Math.max(0, i - 6), i + 7).filter((d) => Math.abs(d - steps[i]!) < 0.3);
      return { ...s, local: near.reduce((a, b) => a + b, 0) / near.length };
    });
  };
  // A raised crossing also has level edges; only a street that is level for most of its length is one platform.
  const settle = (sides: Side[]): Side[] => {
    const level = sides.filter((s) => s.edge === "flush").length > sides.length / 2;
    return single || (level && !/^(primary|secondary)$/.test(way.tags.highway!))
      ? sides
      : sides.map((s) => (s.edge === "flush" ? { ...s, edge: "kerb" } : s));
  };
  const left = settle(track(0));
  const right = settle(track(1));
  return line.map((p, i) => ({ ...p, left: left[i]!, right: right[i]! }));
}

export const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!;

/** Marks the ribbon between two samples, `width` metres to each side. */
export function stamp(mask: Mask, a: Sample, b: Sample, width: (side: Side) => number): void {
  const at = (p: Sample, sign: number, d: number): [number, number] => [p.x - p.tz * sign * d, p.z + p.tx * sign * d];
  const quad = [
    ...at(a, -1, width(a.left)),
    ...at(b, -1, width(b.left)),
    ...at(b, 1, width(b.right)),
    ...at(a, 1, width(a.right)),
  ];
  fillRings([quad], (i) => (mask[i] = 1));
}

/** Longest side of the box around a group of cells, in metres. */
function spanOf(cells: Int32Array): number {
  let [c0, c1, r0, r1] = [GRID, 0, GRID, 0];
  for (const i of cells) {
    const c = i % GRID;
    const r = Math.floor(i / GRID);
    c0 = Math.min(c0, c);
    c1 = Math.max(c1, c);
    r0 = Math.min(r0, r);
    r1 = Math.max(r1, r);
  }
  return (Math.max(c1 - c0, r1 - r0) + 1) * CELL;
}

/**
 * Visits each connected group of 1-cells and clears the mask while doing so. Drawn lines one cell wide only hold
 * together through their corners, so groups made of lines need `corners`.
 */
export function components(mask: Mask, visit: (cells: Int32Array) => void, corners = false): void {
  const cells = new Int32Array(mask.length);
  let count = 0;
  const take = (i: number) => {
    if (!mask[i]) return;
    mask[i] = 0;
    cells[count++] = i;
  };
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start]) continue;
    count = 0;
    take(start);
    for (let k = 0; k < count; k++) {
      const i = cells[k]!;
      const c = i % GRID;
      if (c > 0) take(i - 1);
      if (c < GRID - 1) take(i + 1);
      if (i >= GRID) take(i - GRID);
      if (i < mask.length - GRID) take(i + GRID);
      if (!corners) continue;
      if (i >= GRID && c > 0) take(i - GRID - 1);
      if (i >= GRID && c < GRID - 1) take(i - GRID + 1);
      if (i < mask.length - GRID && c > 0) take(i + GRID - 1);
      if (i < mask.length - GRID && c < GRID - 1) take(i + GRID + 1);
    }
    visit(cells.subarray(0, count));
  }
}

/** Turns a staircase of cell edges into a line: 0.7 m moving average, then Douglas-Peucker. */
function smooth(ring: Ring): Ring {
  const dense: Ring = [];
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const n = Math.max(1, Math.round((Math.abs(ring[j]! - ring[i]!) + Math.abs(ring[j + 1]! - ring[i + 1]!)) / CELL));
    for (let k = 0; k < n; k++)
      dense.push(ring[i]! + ((ring[j]! - ring[i]!) * k) / n, ring[i + 1]! + ((ring[j + 1]! - ring[i + 1]!) * k) / n);
  }
  const n = dense.length / 2;
  const r = 4;
  if (n < 6 * r) return [];
  const soft: Ring = [];
  for (let i = 0; i < n; i++) {
    let x = 0;
    let z = 0;
    for (let k = -r; k <= r; k++) {
      const j = 2 * ((i + k + n) % n);
      x += dense[j]!;
      z += dense[j + 1]!;
    }
    soft.push(x / (2 * r + 1), z / (2 * r + 1));
  }
  return simplify(soft, 0.06);
}

/** Closed-ring Douglas-Peucker split at two far-apart vertices; indices of the vertices to keep, ascending. */
export function keepIndices(ring: Ring, tolerance: number): number[] {
  const n = ring.length / 2;
  let far = 0;
  let best = -1;
  for (let i = 1; i < n; i++) {
    const d = Math.hypot(ring[2 * i]! - ring[0]!, ring[2 * i + 1]! - ring[1]!);
    if (d > best) {
      best = d;
      far = i;
    }
  }
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[far] = 1;
  const stack: [number, number][] = [
    [0, far],
    [far, n],
  ];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const ax = ring[2 * a]!;
    const az = ring[2 * a + 1]!;
    const dx = ring[2 * (b % n)]! - ax;
    const dz = ring[2 * (b % n) + 1]! - az;
    const l = Math.hypot(dx, dz) || 1;
    let worst = tolerance;
    let at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((ring[2 * i]! - ax) * dz - (ring[2 * i + 1]! - az) * dx) / l;
      if (d > worst) {
        worst = d;
        at = i;
      }
    }
    if (at < 0) continue;
    keep[at] = 1;
    stack.push([a, at], [at, b]);
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(i);
  return out;
}

export const simplify = (ring: Ring, tolerance: number): Ring =>
  keepIndices(ring, tolerance).flatMap((i) => [ring[2 * i]!, ring[2 * i + 1]!]);
