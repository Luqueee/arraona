import { CAR, type Ring, type StreetWay, type Turn } from "@arraona/shared";
import { Road, type RoadMask } from "../roads";

/** Polyline sampled about every metre; `s` is the distance from its start. */
export interface Path {
  x: number[];
  z: number[];
  s: number[];
}

interface Street {
  from: number;
  to: number;
  pts: Ring;
  /** Ids of the ways at both of its ends: it may be several joined together. */
  ways: [first: number, last: number];
  oneway: boolean;
  /** Lanes for cars, and those for buses along it and against it. */
  lanes: number;
  bus: [forward: number, backward: number];
  width: number;
  maxspeed: number;
  highway: string;
  roundabout: boolean;
}

/** Why a street stops at the side of a cell: the next cell has yet to be loaded, or the map ends there. */
export type Border = "cell" | "map";

/** The cells the lanes are laid on. */
export interface Land {
  mask: RoadMask;
  borderAt(x: number, z: number): Border | null;
  /** Names the cells that a rectangle touches, to tell when the ground around a street has changed. */
  cellsIn(x0: number, z0: number, x1: number, z1: number): string;
}

export interface Node {
  x: number;
  z: number;
  border: Border | null;
  arms: number;
}

export interface Lane {
  street: number;
  /** True when it runs against the digitised direction. */
  backward: boolean;
  /** 0 is the rightmost lane of its direction. */
  index: number;
  /** Roundabout it goes round, -1 for none. */
  ring: number;
  from: number;
  to: number;
  /** Ids of the ways it begins and ends on. */
  ways: [first: number, last: number];
  path: Path;
  highway: string;
  maxspeed: number;
  links: Link[];
}

/** Curve from the end of one lane to the start of the next. */
export interface Link {
  to: Lane;
  path: Path;
}

export interface LaneGraph {
  nodes: Node[];
  lanes: Lane[];
}

type LaidLane = Pick<Lane, "backward" | "index" | "path">;

/** Work of earlier builds that is still good: most streets stay as they are when a cell comes or goes. */
export class LaneCache {
  streets = new Map<string, LaidLane[]>();
  readonly bends = new WeakMap<Path, WeakMap<Path, { path: Path | null }>>();
}

const DRIVEN = /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street)(_link)?$/;
/** Narrowest pair of opposite lanes on which two cars pass each other. */
const PASSING = 2.4;

export const lengthOf = (p: Path) => p.s[p.s.length - 1]!;

export function pathOf(x: number[], z: number[]): Path {
  const s = [0];
  for (let i = 1; i < x.length; i++) s.push(s[i - 1]! + Math.hypot(x[i]! - x[i - 1]!, z[i]! - z[i - 1]!));
  return { x, z, s };
}

/** Centre lines closer than this cannot carry two cars at once. */
const CLEARANCE = 2.25;

/** Whether a car at this point would touch one on the path. */
export function near(x: number, z: number, p: Path): boolean {
  // Samples are a metre apart, so a path is never closer than its length allows.
  const last = p.x.length - 1;
  const ends = Math.hypot(p.x[0]! - x, p.z[0]! - z) + Math.hypot(p.x[last]! - x, p.z[last]! - z);
  if (ends > lengthOf(p) + 2 * CLEARANCE) return false;
  for (let i = 0; i < p.x.length; i++) {
    const dx = p.x[i]! - x;
    const dz = p.z[i]! - z;
    if (dx * dx + dz * dz < CLEARANCE * CLEARANCE) return true;
  }
  return false;
}

/** The stretch between two distances, resampled evenly. */
export function slice(p: Path, from: number, to: number, step: number): Path {
  const n = Math.max(1, Math.round((to - from) / step));
  const x: number[] = [];
  const z: number[] = [];
  let k = 0;
  for (let i = 0; i <= n; i++) {
    const d = Math.min(lengthOf(p), Math.max(0, from + ((to - from) * i) / n));
    while (k < p.s.length - 2 && p.s[k + 1]! < d) k++;
    const span = p.s[k + 1]! - p.s[k]!;
    const f = span > 0 ? (d - p.s[k]!) / span : 0;
    x.push(p.x[k]! + (p.x[k + 1]! - p.x[k]!) * f);
    z.push(p.z[k]! + (p.z[k + 1]! - p.z[k]!) * f);
  }
  return pathOf(x, z);
}

/** Joins paths that touch end to start. */
export function join(paths: Path[]): Path {
  const x: number[] = [];
  const z: number[] = [];
  for (const p of paths)
    p.x.forEach((px, i) => {
      const last = x.length - 1;
      if (last >= 0 && Math.hypot(px - x[last]!, p.z[i]! - z[last]!) < 0.02) return;
      x.push(px);
      z.push(p.z[i]!);
    });
  return pathOf(x, z);
}

/** Unit direction of travel around sample i. */
export function tangent(p: Pick<Path, "x" | "z">, i: number, reach = 1): [x: number, z: number] {
  const a = Math.max(0, i - reach);
  const b = Math.min(p.x.length - 1, i + reach);
  const dx = p.x[b]! - p.x[a]!;
  const dz = p.z[b]! - p.z[a]!;
  const l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}

const median = (v: number[]) => v.toSorted((a, b) => a - b)[v.length >> 1]!;

/** Centred moving average whose window shrinks towards both ends, so the ends stay put. */
function smooth(v: number[], reach: number): number[] {
  return v.map((_, i) => {
    const r = Math.min(reach, i, v.length - 1 - i);
    let sum = 0;
    for (let k = i - r; k <= i + r; k++) sum += v[k]!;
    return sum / (2 * r + 1);
  });
}

function reversed(r: Ring): Ring {
  const out: Ring = [];
  for (let i = r.length - 2; i >= 0; i -= 2) out.push(r[i]!, r[i + 1]!);
  return out;
}

/** The same street digitised the other way. */
const turned = (s: Street): Street => ({
  ...s,
  from: s.to,
  to: s.from,
  ways: [s.ways[1], s.ways[0]],
  bus: [s.bus[1], s.bus[0]],
  pts: reversed(s.pts),
});

/** Ways and rules that name the same place, within some 5 cm, meet there. */
const keyAt = (x: number, z: number) => `${Math.round(x * 20)},${Math.round(z * 20)}`;

/** Cuts the ways at junctions and rejoins the pieces of one street that were digitised apart or cut between cells. */
function connect(ways: StreetWay[], land: Land): { nodes: Node[]; streets: Street[] } {
  const nodes: Node[] = [];
  const ids = new Map<string, number>();
  const nodeAt = (x: number, z: number): number => {
    const key = keyAt(x, z);
    let id = ids.get(key);
    if (id === undefined) {
      id = nodes.length;
      ids.set(key, id);
      nodes.push({ x, z, border: land.borderAt(x, z), arms: 0 });
    }
    return id;
  };
  const driven = ways.filter((w) => DRIVEN.test(w.highway) && w.path.length >= 4);
  for (const { path } of driven)
    for (let i = 0; i < path.length; i += 2)
      nodes[nodeAt(path[i]!, path[i + 1]!)]!.arms += i === 0 || i === path.length - 2 ? 1 : 2;

  const streets = new Set<Street>();
  const around = new Map<number, Set<Street>>();
  const put = (s: Street) => {
    streets.add(s);
    for (const node of [s.from, s.to]) {
      const there = around.get(node);
      if (there) there.add(s);
      else around.set(node, new Set([s]));
    }
  };
  for (const w of driven) {
    let start = 0;
    for (let i = 2; i < w.path.length; i += 2) {
      const to = nodeAt(w.path[i]!, w.path[i + 1]!);
      if (nodes[to]!.arms < 3 && i < w.path.length - 2) continue;
      const { id, oneway, width, maxspeed, highway, bus = [0, 0] } = w;
      const lanes = w.lanes - bus[0] - bus[1];
      const from = nodeAt(w.path[start]!, w.path[start + 1]!);
      const roundabout = oneway && w.roundabout === true;
      const pts = w.path.slice(start, i + 2);
      put({ from, to, ways: [id, id], pts, oneway, lanes, bus, width, maxspeed, highway, roundabout });
      start = i;
    }
  }

  for (let node = 0; node < nodes.length; node++) {
    if (nodes[node]!.arms !== 2) continue;
    const [p, q] = around.get(node) ?? [];
    if (!p || !q || p.oneway !== q.oneway || p.roundabout !== q.roundabout) continue;
    let [a, b] = p.to === node ? [p, q] : [q, p];
    if (!a.oneway) {
      if (a.to !== node) a = turned(a);
      if (b.from !== node) b = turned(b);
    }
    if (a.to !== node || b.from !== node) continue;
    const main = a.pts.length > b.pts.length ? a : b;
    const joined: Street = {
      ...main,
      from: a.from,
      to: b.to,
      pts: [...a.pts, ...b.pts.slice(2)],
      ways: [a.ways[0], b.ways[1]],
      lanes: Math.min(a.lanes, b.lanes),
      bus: [Math.max(a.bus[0], b.bus[0]), Math.max(a.bus[1], b.bus[1])],
      maxspeed: Math.min(a.maxspeed, b.maxspeed),
    };
    for (const s of [p, q]) {
      streets.delete(s);
      around.get(s.from)!.delete(s);
      around.get(s.to)!.delete(s);
    }
    put(joined);
    nodes[node]!.arms = 0;
  }
  return { nodes, streets: [...streets] };
}

function boxOf(pts: Ring): [x0: number, z0: number, x1: number, z1: number] {
  const box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pts.length; i += 2) {
    box[0] = Math.min(box[0], pts[i]!);
    box[1] = Math.min(box[1], pts[i + 1]!);
    box[2] = Math.max(box[2], pts[i]!);
    box[3] = Math.max(box[3], pts[i + 1]!);
  }
  return box;
}

/** Farthest that the opposite carriageway of the same road is looked for. */
const APART = 12;

/** Other one-way streets close to each one-way street: one of them may be its opposite carriageway. */
function besides(streets: Street[]): Map<Street, Ring[]> {
  const boxes = streets.filter((s) => s.oneway && !s.roundabout).map((street) => ({ street, box: boxOf(street.pts) }));
  const found = new Map<Street, Ring[]>();
  for (const a of boxes) {
    const [x0, z0, x1, z1] = a.box;
    const close = boxes.filter(
      (b) =>
        a !== b && b.box[0] < x1 + APART && b.box[2] > x0 - APART && b.box[1] < z1 + APART && b.box[3] > z0 - APART,
    );
    found.set(
      a.street,
      close.map((b) => b.street.pts),
    );
  }
  return found;
}

/** Distance to the left of a point, seen along (tx, tz), of the line halfway to the opposite carriageway. */
function medianAt(x: number, z: number, tx: number, tz: number, beside: Ring[]): number {
  let least = APART;
  for (const pts of beside)
    for (let i = 2; i < pts.length; i += 2) {
      const ax = pts[i - 2]! - x;
      const az = pts[i - 1]! - z;
      const dx = pts[i]! - pts[i - 2]!;
      const dz = pts[i + 1]! - pts[i - 1]!;
      const along = dx * tx + dz * tz;
      if (along > -0.8 * Math.hypot(dx, dz)) continue;
      const f = -(ax * tx + az * tz) / along;
      if (!(f >= 0 && f <= 1)) continue;
      const left = (ax + dx * f) * tz - (az + dz * f) * tx;
      if (left > 0 && left < least) least = left;
    }
  return least < APART ? least / 2 : Infinity;
}

/** Traffic islands up to this wide lie between the lanes instead of ending the carriageway. */
const ISLAND = 2.2;

/**
 * Free carriageway left and right of a point, negative to the left, up to the kerbs or the bays along them and no
 * farther to the left than `middle`.
 */
function corridor(
  mask: RoadMask,
  x: number,
  z: number,
  nx: number,
  nz: number,
  width: number,
  middle: number,
): [number, number] {
  const free = (d: number) => mask.at(x + nx * d, z + nz * d) === Road.Free;
  let start = 0;
  for (let d = 0; d < 3 && !free(start); d += 0.25) start = free(d) ? d : -d;
  if (!free(start)) return [-width / 2, width / 2];
  const reach = (sign: -1 | 1): number => {
    let end = start;
    let gap = 0;
    for (let d = start + sign * 0.25; Math.abs(d) < 10 && gap <= ISLAND && -d < middle; d += sign * 0.25) {
      const cell = mask.at(x + nx * d, z + nz * d);
      if (cell === Road.Bay) break;
      if (cell === Road.Off) {
        gap += 0.25;
        continue;
      }
      // Beyond an island there has to be room for a lane.
      if (gap > 0 && !(free(d + sign) && free(d + sign * 2))) break;
      gap = 0;
      end = d;
    }
    return end;
  };
  return [reach(-1), reach(1)];
}

/** Lane centre lines of a whole street, still reaching into its junctions. */
function lanesOf(street: Street, beside: Ring[], mask: RoadMask): LaidLane[] {
  const raw = pathOf(
    street.pts.filter((_, i) => i % 2 === 0),
    street.pts.filter((_, i) => i % 2 === 1),
  );
  const even = slice(raw, 0, lengthOf(raw), 1);
  const x = smooth(even.x, 3);
  const z = smooth(even.z, 3);
  const n = x.length;
  const centre = pathOf(x, z);
  const nx: number[] = [];
  const nz: number[] = [];
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < n; i++) {
    const [tx, tz] = tangent(centre, i, 2);
    nx.push(-tz);
    nz.push(tx);
    const [l, r] = corridor(mask, x[i]!, z[i]!, -tz, tx, street.width, medianAt(x[i]!, z[i]!, tx, tz, beside));
    left.push(l);
    // The arms of a roundabout open its outer kerb; the island is always there to measure from.
    right.push(street.roundabout ? Math.min(r, l + street.width) : r);
  }
  // Neither a side street nor a planter changes the course of a lane, so both kerbs are the usual ones around.
  const from = left.map((_, i) => median(left.slice(Math.max(0, i - 12), i + 13)));
  const to = right.map((_, i) => median(right.slice(Math.max(0, i - 12), i + 13)));
  const room = median(to.map((b, i) => b - from[i]!));
  const twoWay = !street.oneway && room / 2 >= PASSING;
  let perSide = twoWay ? Math.max(1, Math.floor(street.lanes / 2)) : street.oneway ? street.lanes : 1;
  if (perSide < 1) return [];
  // Lanes for buses take their room and stay empty.
  const busForward = twoWay || street.oneway ? street.bus[0] : 0;
  const busBackward = twoWay ? street.bus[1] : 0;
  const across = () => perSide * (twoWay ? 2 : 1) + busForward + busBackward;
  while (perSide > 1 && room / across() < 2.7) perSide--;

  const middle = smooth(
    from.map((a, i) => (a + to[i]!) / 2),
    10,
  );
  for (; ; perSide--) {
    const lanes = layLanes();
    // Short streets measure too wide between two open junctions: better one lane less than one on the kerb.
    if (perSide === 1 || lanes.every((l) => trespass(mask, l.path).kerb < l.path.x.length * 0.2)) return lanes;
  }

  function layLanes(): LaidLane[] {
    const total = across();
    const spacing = smooth(
      from.map((a, i) => Math.max(PASSING, Math.min(3.3, (to[i]! - a) / total))),
      8,
    );
    const courses = Array.from({ length: total }, (_, rank) =>
      middle.map((m, i) => m + spacing[i]! * (rank - (total - 1) / 2)),
    );
    const bent = dodge(courses, (i, d) => mask.at(x[i]! + nx[i]! * d, z[i]! + nz[i]! * d) === Road.Free);
    const lanes: LaidLane[] = [];
    for (const backward of twoWay ? [false, true] : [false])
      for (let index = 0; index < perSide; index++) {
        // Position counted from the left kerb, seen along the digitised direction.
        const line = bent[backward ? busBackward + index : total - 1 - busForward - index]!;
        const px = x.map((v, i) => v + nx[i]! * line[i]!);
        const pz = z.map((v, i) => v + nz[i]! * line[i]!);
        if (backward) {
          px.reverse();
          pz.reverse();
        }
        lanes.push({ backward, index, path: pathOf(px, pz) });
      }
    return lanes;
  }
}

/** Room kept between a car and the kerb or a parked car where the street allows it. */
const MARGIN = 0.2;

/**
 * Bends the courses of a street, ordered across it, around whatever sticks into them.
 * A lane pushed by the kerb pushes its neighbours, so two cars always have room side by side.
 */
function dodge(courses: number[][], free: (i: number, across: number) => boolean): number[][] {
  const bounds = courses.map((course) => clearOf(course, free));
  let bent = courses;
  for (let pass = 0; pass < 40; pass++) {
    bent = bent.map((line, lane) => {
      const course = courses[lane]!;
      const { low, high } = bounds[lane]!;
      const shift = smooth(
        line.map((v, i) => v - course[i]!),
        3,
      );
      return shift.map((d, i) => course[i]! + Math.max(low[i]!, Math.min(high[i]!, d)));
    });
    for (let lane = 1; lane < bent.length; lane++) {
      const a = bent[lane - 1]!;
      const b = bent[lane]!;
      for (let i = 0; i < a.length; i++) {
        const lack = PASSING - (b[i]! - a[i]!);
        if (lack <= 0) continue;
        a[i]! -= lack / 2;
        b[i]! += lack / 2;
      }
    }
  }
  return bent.map((line, lane) => {
    const course = courses[lane]!;
    return smooth(
      line.map((v, i) => v - course[i]!),
      1,
    ).map((d, i) => course[i]! + d);
  });
}

/** How far a course may shift to each side, sample by sample, with the whole car on free road. */
function clearOf(course: number[], free: (i: number, across: number) => boolean): { low: number[]; high: number[] } {
  const half = CAR.width / 2 + MARGIN;
  const low: number[] = [];
  const high: number[] = [];
  course.forEach((at, i) => {
    let start = 0;
    for (let d = 0; d <= 2 && !free(i, at + start); d += 0.1) start = free(i, at + d) ? d : -d;
    let a = start;
    let b = start;
    if (free(i, at + start)) {
      while (a > -4 && free(i, at + a - 0.1)) a -= 0.1;
      while (b < 4 && free(i, at + b + 0.1)) b += 0.1;
    }
    const centre = (a + b) / 2;
    low.push(b - a < 1.5 ? -4 : Math.min(centre, a + half));
    high.push(b - a < 1.5 ? 4 : Math.max(centre, b - half));
  });
  // The whole length of the car has to fit, not just its middle.
  const from = low.map((_, i) => Math.max(...low.slice(Math.max(0, i - 3), i + 4)));
  const to = high.map((_, i) => Math.min(...high.slice(Math.max(0, i - 3), i + 4)));
  const fits = from.map((a, i) => a <= to[i]!);
  return { low: from.map((a, i) => (fits[i] ? a : low[i]!)), high: to.map((b, i) => (fits[i] ? b : high[i]!)) };
}

/** Unit direction in which a street leaves one of its ends. */
function away(s: Street, atEnd: boolean): [x: number, z: number] {
  const p = atEnd ? reversed(s.pts) : s.pts;
  let i = 2;
  while (i < p.length - 2 && Math.hypot(p[i]! - p[0]!, p[i + 1]! - p[1]!) < 8) i += 2;
  const l = Math.hypot(p[i]! - p[0]!, p[i + 1]! - p[1]!) || 1;
  return [(p[i]! - p[0]!) / l, (p[i + 1]! - p[1]!) / l];
}

/** Room each street needs at a node so that turning cars have a curve to drive. */
function setback(node: number, street: Street, there: Street[]): number {
  const [ax, az] = away(street, street.to === node);
  let need = 2;
  for (const other of there) {
    if (other === street) continue;
    const [bx, bz] = away(other, other.to === node);
    const sine = Math.abs(ax * bz - az * bx);
    if (sine > 0.35) need = Math.max(need, other.width / 2 / Math.max(0.6, sine) + 2.6);
  }
  return Math.min(13, need);
}

/** Wheels off the carriageway and body corners inside a parking bay, counted over the samples of a path. */
export function trespass(mask: RoadMask, p: Path): { kerb: number; bay: number } {
  const bad = { kerb: 0, bay: 0 };
  for (let i = 0; i < p.x.length; i++) {
    const [tx, tz] = tangent(p, i);
    for (const along of [-1, 1])
      for (const across of [-1, 1]) {
        const at = (a: number, c: number) =>
          mask.at(p.x[i]! + tx * a * along - tz * c * across, p.z[i]! + tz * a * along + tx * c * across);
        if (at(CAR.wheelbase / 2, CAR.track / 2) === Road.Off) bad.kerb++;
        if (at(CAR.length / 2 - 0.1, CAR.width / 2 - 0.05) === Road.Bay) bad.bay++;
      }
  }
  return bad;
}

/** Tightest turn a path asks for, in 1/m. */
function curvature(p: Path): number {
  let k = 0;
  for (let i = 2; i < p.x.length - 2; i++) {
    const [ax, az] = tangent(p, i - 1);
    const [bx, bz] = tangent(p, i + 1);
    k = Math.max(k, Math.abs(Math.asin(Math.max(-1, Math.min(1, ax * bz - az * bx)))) / (p.s[i + 1]! - p.s[i - 1]!));
  }
  return k;
}

const TIGHTEST = 1 / 4;

/** Best cubic between two lane ends, or null when no curve stays on the road. */
function bend(a: Path, b: Path, mask: RoadMask): Path | null {
  const end = a.x.length - 1;
  const [ax, az, bx, bz] = [a.x[end]!, a.z[end]!, b.x[0]!, b.z[0]!];
  const [ux, uz] = tangent(a, end, 2);
  const [vx, vz] = tangent(b, 0, 2);
  const d = Math.hypot(bx - ax, bz - az);
  let best: Path | null = null;
  let least = Infinity;
  for (const h1 of [0.38, 0.3, 0.5, 0.65])
    for (const h2 of [0.38, 0.3, 0.5, 0.65]) {
      const x: number[] = [];
      const z: number[] = [];
      const n = Math.max(2, Math.ceil(d / 0.4));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const m = 1 - t;
        const [c0, c1, c2, c3] = [m * m * m, 3 * m * m * t, 3 * m * t * t, t * t * t];
        x.push(c0 * ax + c1 * (ax + ux * d * h1) + c2 * (bx - vx * d * h2) + c3 * bx);
        z.push(c0 * az + c1 * (az + uz * d * h1) + c2 * (bz - vz * d * h2) + c3 * bz);
      }
      const p = pathOf(x, z);
      const k = curvature(p);
      const { kerb, bay } = trespass(mask, p);
      const cost = (kerb + bay) * 5 + Math.max(0, k - TIGHTEST) * 200 + k * 4;
      if (cost < least) {
        least = cost;
        best = p;
      }
      // Nothing to gain from other shapes.
      if (kerb + bay === 0 && k < 0.16) return p;
    }
  return least < 45 ? best : null;
}

/** Signed change of heading in radians, positive to the left. */
export function turnOf(a: Path, b: Path): number {
  const [ux, uz] = tangent(a, a.x.length - 1, 3);
  const [vx, vz] = tangent(b, 0, 3);
  return Math.atan2(uz * vx - ux * vz, ux * vx + uz * vz);
}

const STRAIGHT = 0.55;

/** Whether a lane goes on into another one across a junction, with `mine` and `theirs` lanes side by side. */
function matches(lane: Lane, next: Lane, turn: number, mine: number, theirs: number): boolean {
  if (next.ring >= 0 && lane.ring === next.ring) return next.index === lane.index || next.index === lane.index - 1;
  // The outer lane is the only way out of a roundabout; on the way in, each lane keeps to its own.
  if (lane.ring >= 0) return lane.index === 0 && next.index === 0;
  if (next.ring >= 0) return next.index === Math.min(lane.index, theirs - 1);
  // Turns keep to the outer lanes, everyone else to their own.
  if (turn < -STRAIGHT) return lane.index === 0 && next.index === 0;
  if (turn > STRAIGHT) return lane.index === mine - 1 && next.index === theirs - 1;
  return next.index === Math.min(lane.index, theirs - 1);
}

/** Whether the rules at a junction let cars go from one lane into another. */
function allowed(turns: Turn[], lane: Lane, next: Lane): boolean {
  const own = turns.filter((t) => t.from === lane.ways[1]);
  const only = own.filter((t) => t.only);
  if (only.length > 0) return only.some((t) => t.to === next.ways[0]);
  return !own.some((t) => t.to === next.ways[0]);
}

function linkLanes(lanes: Lane[], nodes: Node[], rules: Turn[], mask: RoadMask, { bends }: LaneCache) {
  const rulesAt = Map.groupBy(rules, (t) => keyAt(t.x, t.z));
  const leaving = Map.groupBy(lanes, (l) => l.from);
  const group = Map.groupBy(lanes, (l) => `${l.street}${l.backward}`);
  const widthOf = (l: Lane) => group.get(`${l.street}${l.backward}`)!.length;
  for (const lane of lanes) {
    const node = nodes[lane.to]!;
    if (node.border) continue;
    const turns = rulesAt.get(keyAt(node.x, node.z)) ?? [];
    for (const next of leaving.get(lane.to) ?? []) {
      if (next.street === lane.street || !allowed(turns, lane, next)) continue;
      const turn = turnOf(lane.path, next.path);
      if (Math.abs(turn) > 2.6) continue;
      if (!matches(lane, next, turn, widthOf(lane), widthOf(next))) continue;
      let known = bends.get(lane.path);
      if (!known) bends.set(lane.path, (known = new WeakMap()));
      let link = known.get(next.path);
      if (!link) known.set(next.path, (link = { path: bend(lane.path, next.path, mask) }));
      if (link.path) lane.links.push({ to: next, path: link.path });
    }
  }
}

/** Removes lanes that lead nowhere until every remaining one can go on for ever or into the next cell. */
function prune(lanes: Lane[], nodes: Node[]): Lane[] {
  let alive = lanes;
  for (;;) {
    const set = new Set(alive);
    for (const l of alive) l.links = l.links.filter((k) => set.has(k.to));
    const next = alive.filter((l) => l.links.length > 0 || nodes[l.to]!.border);
    if (next.length === alive.length) return alive;
    alive = next;
  }
}

/** Leaves out the lanes that cross the end of the map, and those that one could only reach from outside. */
function insideMap(lanes: Lane[], nodes: Node[]): Lane[] {
  const arriving = Map.groupBy(lanes, (l) => l.to);
  const closed = new Set(lanes.filter((l) => nodes[l.from]!.border === "map" || nodes[l.to]!.border === "map"));
  for (let before = -1; before !== closed.size;) {
    before = closed.size;
    for (const lane of lanes) {
      const into = (arriving.get(lane.from) ?? []).filter((l) => l.street !== lane.street);
      if (into.length > 0 && into.every((l) => closed.has(l))) closed.add(lane);
    }
  }
  return lanes.filter((l) => !closed.has(l));
}

/** Numbers the roundabouts: pieces that follow each other are the same one. */
function ringsOf(streets: Street[]): Map<Street, number> {
  const rings = new Map<Street, number>();
  const round = streets.filter((s) => s.roundabout);
  const leaving = Map.groupBy(round, (s) => s.from);
  let ring = 0;
  for (const first of round) {
    if (rings.has(first)) continue;
    const queue = [first];
    for (const s of queue) {
      if (rings.has(s)) continue;
      rings.set(s, ring);
      queue.push(...(leaving.get(s.to) ?? []));
    }
    ring++;
  }
  return rings;
}

/** How far around a street its lanes depend on the ground. */
const REACH = 20;

export function buildLanes(ways: StreetWay[], turns: Turn[], land: Land, cache: LaneCache): LaneGraph {
  const { mask } = land;
  const { nodes, streets } = connect(ways, land);
  const around = new Map<number, Street[]>();
  for (const s of streets)
    for (const node of new Set([s.from, s.to])) {
      const there = around.get(node);
      if (there) there.push(s);
      else around.set(node, [s]);
    }
  const rings = ringsOf(streets);
  const beside = besides(streets);
  const used: LaneCache["streets"] = new Map();

  /** Lanes of a street between its junctions. */
  const lay = (street: Street): LaidLane[] => {
    const { pts, oneway, lanes, bus, width, roundabout } = street;
    const cut = [street.from, street.to].map((n) => (nodes[n]!.border ? 0 : setback(n, street, around.get(n)!)));
    const close = beside.get(street) ?? [];
    const [x0, z0, x1, z1] = boxOf(pts);
    const ground = land.cellsIn(x0 - REACH, z0 - REACH, x1 + REACH, z1 + REACH);
    const key = [pts, oneway, lanes, bus, width, roundabout, cut, ground, ...close].join(";");
    let laid = cache.streets.get(key);
    if (!laid) {
      laid = [];
      for (const { path, backward, index } of lanesOf(street, close, mask)) {
        const length = lengthOf(path);
        const [head, tail] = backward ? [cut[1]!, cut[0]!] : [cut[0]!, cut[1]!];
        const scale = Math.min(1, (length * 0.8) / Math.max(0.01, head + tail));
        if (length < 1) continue;
        const between = slice(path, head * scale, length - tail * scale, 1);
        // Bays that leave no gap close the street, exactly as the parked cars in them would.
        if (trespass(mask, between).bay <= 2) laid.push({ backward, index, path: between });
      }
    }
    used.set(key, laid);
    return laid;
  };

  const lanes = streets.flatMap((street, id) =>
    lay(street).map(({ backward, index, path }): Lane => {
      const [from, to] = backward ? [street.to, street.from] : [street.from, street.to];
      return {
        street: id,
        backward,
        index,
        ring: rings.get(street) ?? -1,
        from,
        to,
        ways: backward ? [street.ways[1], street.ways[0]] : street.ways,
        path,
        highway: street.highway,
        maxspeed: street.maxspeed,
        links: [],
      };
    }),
  );
  cache.streets = used;
  const kept = insideMap(lanes, nodes);
  linkLanes(kept, nodes, turns, mask, cache);
  return { nodes, lanes: prune(kept, nodes) };
}
