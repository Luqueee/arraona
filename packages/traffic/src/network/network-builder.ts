import {
  CAR,
  CELL,
  type CellId,
  cellAt,
  cellCentre,
  type Deck,
  HALF,
  type Placed,
  type Ring,
  type StreetWay,
  type Turn,
} from "@arraona/shared";
import { RoadMask } from "../roads";
import type { TrafficSource } from "./traffic-source";
import {
  buildLanes,
  type Border,
  join,
  type Lane,
  LaneCache,
  type Land,
  lengthOf,
  near,
  type Path,
  slice,
  tangent,
  turnOf,
} from "./streets";

/** Shortest lane that holds a waiting car clear of the junctions at both ends. */
const STORAGE = CAR.length + 2.5;
/** How far from its junction a lane may already be swept by others. */
const SWEPT = 40;
const LATERAL = 2.9;
const BRAKING = 1.6;
const SLOWEST = 2.2;
/** Roads as fast as this do not give way to whoever comes from the right out of a lesser one, km/h. */
const FAST = 60;

export const Yield = { No: 0, StopLine: 1, Always: 2 } as const;

/**
 * Lanes and the movements that join them across the junctions, of all the loaded cells together and in map
 * coordinates. Everything lies in typed arrays, so it moves between threads without a copy.
 *
 * An edge is a lane or a movement, one way through a junction. Whoever drives a movement holds it, which keeps every
 * conflicting one empty. Lists of an edge e run from `xxxAt[e]` to `xxxAt[e + 1]`.
 */
export interface Network {
  /** Points of all edges: those of an edge are `count` from `first` on, `step` metres apart. */
  x: Float32Array;
  z: Float32Array;
  /** Height of the road on a bridge, NaN on the ground. */
  y: Float32Array;
  /** Highest comfortable speed, slowing ahead of bends. */
  v: Float32Array;

  first: Int32Array;
  count: Int32Array;
  step: Float64Array;
  length: Float64Array;
  /** Signed change of heading along the edge, positive to the left. */
  sweep: Float32Array;
  movement: Uint8Array;
  /** Junction of a movement or at the end of a lane; -1 where the lane leaves the loaded cells. */
  junction: Int32Array;
  /** Zebras: distance to the centre and index in `zebras`. */
  crossingAt: Int32Array;
  crossingS: Float32Array;
  crossing: Int32Array;
  /** Lane of a roundabout, all the way round, that a lane is part of or a movement leads into; -1 for none. */
  ring: Int32Array;

  // Movements only.
  source: Int32Array;
  target: Int32Array;
  /** Row and column in the conflict table of its junction. */
  index: Int32Array;
  turn: Float32Array;

  // Lanes only.
  /** Movements that start at its end; none where it leaves the loaded cells. */
  nextAt: Int32Array;
  next: Int32Array;
  weight: Float32Array;
  /** Signals along it, nearest first: distance to the stop line and index in `signalGroup`. */
  signalAt: Int32Array;
  signalS: Float32Array;
  signal: Int32Array;
  yields: Uint8Array;
  /** Heading of travel at its end. */
  heading: Float32Array;
  /** Place among the lanes of its direction, 0 for the rightmost. */
  lane: Uint8Array;
  /** Lanes beside it in the same direction, -1 for none, and none inside a roundabout. */
  left: Int32Array;
  right: Int32Array;

  /**
   * conflicts[conflictAt[j] + a * size[j] + b]: distance along movement a after which it no longer touches movement b,
   * or -1 when they never meet. For two movements out of the same lane it is where they separate.
   */
  conflictAt: Int32Array;
  size: Int32Array;
  conflicts: Float32Array;
  /** Junctions that belong to a roundabout. */
  round: Uint8Array;
  /** Cars that each lane of a roundabout takes without blocking itself. */
  ringRoom: Int32Array;

  /** Signals of one junction share a group and with it a cycle, which starts at `groupStart` seconds. */
  signalGroup: Int32Array;
  signalPhase: Uint8Array;
  groupPhases: Uint8Array;
  groupStart: Float32Array;
  /** Index of the first signal of each cell. */
  signalsOf: Map<CellId, number>;
  zebras: (Placed & { length: number; width: number })[];

  /** Places where a car may appear, with the running total of how much traffic they get. */
  spotEdge: Int32Array;
  spotS: Float32Array;
  spotSum: Float64Array;
  /** The spots of one cell follow each other. */
  spotCells: { x: number; z: number; from: number; to: number }[];

  /** Where every edge of the previous network is in this one, -1 for those that are gone. */
  carried: Int32Array;
}

const CLASS: Record<string, number> = {
  motorway: 4,
  trunk: 3.5,
  primary: 3,
  secondary: 2.6,
  tertiary: 2,
  residential: 1,
  unclassified: 1,
  living_street: 0.35,
};
const classOf = (highway: string) => CLASS[highway.replace("_link", "")] ?? 1;

interface Route {
  source: Lane;
  target: Lane;
  middle: Path;
}

interface Layout {
  /** Lanes a car may wait on; the others are passed without stopping. */
  open: Lane[];
  routes: Route[];
  /** Usable stretch of each open lane. */
  from: Map<Lane, number>;
  to: Map<Lane, number>;
  junctionOf: Map<number, number>;
}

/** Widens junctions until every lane between two of them has room for a waiting car. */
function layOut(lanes: Lane[], leaves: (lane: Lane) => boolean): Layout {
  const through = new Set<Lane>();
  /** Lanes from which the way on only leads back to themselves. */
  const dead = new Set<Lane>();
  for (;;) {
    const parent = new Map<number, number>();
    const find = (n: number): number => {
      let root = n;
      while (parent.has(root)) root = parent.get(root)!;
      return root;
    };
    for (const l of through) if (find(l.from) !== find(l.to)) parent.set(find(l.from), find(l.to));

    const open = lanes.filter((l) => !through.has(l) && !dead.has(l));
    const routes: Route[] = [];
    for (const source of open) {
      const found = new Map<Lane, Path[]>();
      const visit = (lane: Lane, trail: Path[], depth: number) => {
        for (const link of lane.links) {
          if (dead.has(link.to)) continue;
          const path = [...trail, link.path];
          if (!through.has(link.to)) {
            const known = found.get(link.to);
            if (link.to !== source && (!known || known.length > path.length)) found.set(link.to, path);
          } else if (depth < 5) visit(link.to, [...path, link.to.path], depth + 1);
        }
      };
      visit(source, [], 0);
      for (const [target, path] of found) routes.push({ source, target, middle: join(path) });
      if (found.size === 0 && !leaves(source)) dead.add(source);
    }
    if (open.some((l) => dead.has(l))) continue;

    const arriving = Map.groupBy(open, (l) => find(l.to));
    const leaving = Map.groupBy(open, (l) => find(l.from));
    const crossing = Map.groupBy(routes, (r) => find(r.source.to));
    const from = new Map<Lane, number>();
    const to = new Map<Lane, number>();
    for (const lane of open) {
      const { path } = lane;
      const swept = (others: Path[], order: number[]): number => {
        let reach = 0;
        let quiet = 0;
        for (const i of order) {
          const d = Math.abs(path.s[i]! - path.s[order[0]!]!);
          if (d > SWEPT || quiet > 4) break;
          if (others.some((o) => near(path.x[i]!, path.z[i]!, o))) {
            reach = d + 0.5;
            quiet = 0;
          } else quiet++;
        }
        return reach;
      };
      const aside = (l: Lane) => l.street !== lane.street;
      const lanesAt = (node: number) =>
        [...(arriving.get(node) ?? []), ...(leaving.get(node) ?? [])].filter(aside).map((l) => l.path);
      const order = path.x.map((_, i) => i);
      const start = find(lane.from);
      const end = find(lane.to);
      const same = (l: Lane) => l.street === lane.street && l.backward === lane.backward;
      const into = (crossing.get(start) ?? []).filter((r) => !same(r.target)).map((r) => r.middle);
      const out = (crossing.get(end) ?? []).filter((r) => !same(r.source)).map((r) => r.middle);
      from.set(lane, swept([...lanesAt(start), ...into], order));
      to.set(lane, lengthOf(path) - (leaves(lane) ? 0 : swept([...lanesAt(end), ...out], order.toReversed())));
    }
    const short = open.filter((l) => to.get(l)! - from.get(l)! < STORAGE);
    if (short.length === 0) {
      const junctionOf = new Map<number, number>();
      const ids = new Map<number, number>();
      for (const l of lanes)
        for (const node of [l.from, l.to]) {
          const root = find(node);
          if (!ids.has(root)) ids.set(root, ids.size);
          junctionOf.set(node, ids.get(root)!);
        }
      return { open, routes, from, to, junctionOf };
    }
    for (const l of short) through.add(l);
  }
}

/** Points of an edge before they join the common arrays. */
interface Baked {
  x: number[];
  z: number[];
  v: number[];
  step: number;
  length: number;
  sweep: number;
}

function bake(path: Path, maxspeed: number, step: number): Baked {
  const even = slice(path, 0, lengthOf(path), step);
  const { x, z } = even;
  const count = x.length;
  const length = lengthOf(even);
  const span = length / (count - 1);
  const reach = Math.max(1, Math.round(1.5 / span));
  let sweep = 0;
  const v = x.map((_, i) => {
    const [ax, az] = tangent(even, Math.max(0, i - reach), reach);
    const [bx, bz] = tangent(even, Math.min(count - 1, i + reach), reach);
    const turn = Math.atan2(az * bx - ax * bz, ax * bx + az * bz);
    const samples = Math.min(count - 1, i + reach) - Math.max(0, i - reach);
    sweep += turn / samples;
    const bend = Math.abs(turn) / samples / span;
    return Math.max(SLOWEST, Math.min(maxspeed / 3.6, Math.sqrt(LATERAL / Math.max(1e-5, bend))));
  });
  for (let i = count - 2; i >= 0; i--) v[i] = Math.min(v[i]!, Math.sqrt(v[i + 1]! ** 2 + 2 * BRAKING * span));
  return { x, z, v, step: span, length, sweep };
}

type Box = [x0: number, z0: number, x1: number, z1: number];

interface Shape extends Baked {
  box: Box;
}

const inside = ([x0, z0, x1, z1]: Box, x: number, z: number, margin: number) =>
  x > x0 - margin && x < x1 + margin && z > z0 - margin && z < z1 + margin;

const boxOf = ({ x, z }: Baked): Box => {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < x.length; i++) {
    box[0] = Math.min(box[0], x[i]!);
    box[1] = Math.min(box[1], z[i]!);
    box[2] = Math.max(box[2], x[i]!);
    box[3] = Math.max(box[3], z[i]!);
  }
  return box;
};

/** Zebras across an edge, nearest first. */
function crossingsOn(e: Shape, zebras: Network["zebras"]): { s: number; index: number }[] {
  const found: { s: number; index: number }[] = [];
  zebras.forEach((c, index) => {
    if (!inside(e.box, c.x, c.z, c.length)) return;
    let best = c.length / 2;
    let s = -1;
    for (let i = 0; i < e.x.length; i++) {
      const dx = e.x[i]! - c.x;
      const dz = e.z[i]! - c.z;
      // Distance along the way pedestrians drive across: the band's short side.
      const along = Math.abs(dx * Math.cos(c.heading) - dz * Math.sin(c.heading));
      const across = Math.abs(dx * Math.sin(c.heading) + dz * Math.cos(c.heading));
      if (across > c.length / 2 || along >= Math.min(best, 1)) continue;
      best = along;
      s = i * e.step;
    }
    if (s >= 0) found.push({ s, index });
  });
  return found.sort((a, b) => a.s - b.s);
}

/** Heights of the points of an edge that run along a bridge, NaN for the rest. Roads below cross it at an angle. */
function deckHeights(e: Shape, decks: Deck[]): number[] {
  const y = e.x.map(() => NaN);
  if (decks.length === 0) return y;
  const near = e.x.map(() => Infinity);
  for (const { path, width } of decks)
    for (let i = 3; i < path.length; i += 3) {
      const [ax, ay, az] = [path[i - 3]!, path[i - 2]!, path[i - 1]!];
      const [dx, dy, dz] = [path[i]! - ax, path[i + 1]! - ay, path[i + 2]! - az];
      const l = Math.hypot(dx, dz);
      if (l === 0 || !inside(e.box, ax + dx / 2, az + dz / 2, l / 2 + width)) continue;
      e.x.forEach((x, k) => {
        const [tx, tz] = tangent(e, k, 2);
        const z = e.z[k]!;
        const along = ((x - ax) * dx + (z - az) * dz) / (l * l);
        // Between two stretches of a bend there is road as well; only the ends of the bridge are square.
        if ((along < 0 && i === 3) || (along > 1 && i === path.length - 3)) return;
        const f = Math.max(0, Math.min(1, along));
        const away = Math.hypot(x - ax - dx * f, z - az - dz * f);
        if (away > Math.min(width / 2, near[k]!) || Math.abs(tx * dx + tz * dz) < 0.8 * l) return;
        near[k] = away;
        y[k] = ay + dy * f;
      });
    }
  return y;
}

interface LaneFacts {
  lane: Lane;
  shape: Shape;
  next: number[];
  weights: number[];
  signals: { s: number; index: number }[];
  yields: number;
  /** Junction at its end, -1 for none. */
  junction: number;
}

interface MovementFacts {
  shape: Shape;
  path: Path;
  source: number;
  target: number;
  junction: number;
  index: number;
  turn: number;
}

/** Lanes governed by something that stands beside them, with the distance along each. */
function governed(lanes: LaneFacts[], { x, z, heading }: Placed, sideways: number): { lane: LaneFacts; s: number }[] {
  const fx = -Math.sin(heading);
  const fz = -Math.cos(heading);
  const found: { lane: LaneFacts; s: number }[] = [];
  for (const lane of lanes) {
    const { shape } = lane;
    if (!inside(shape.box, x, z, 20)) continue;
    const last = shape.x.length - 1;
    let best = Infinity;
    let s = 0;
    for (let i = 0; i <= last; i++) {
      const a = Math.min(last - 1, i);
      const [dx, dz] = [shape.x[i]! - x, shape.z[i]! - z];
      const [tx, tz] = [shape.x[a + 1]! - shape.x[a]!, shape.z[a + 1]! - shape.z[a]!];
      const facing = (tx * fx + tz * fz) / Math.hypot(tx, tz);
      const side = Math.abs(dx * fz - dz * fx);
      const along = dx * fx + dz * fz;
      // The stop line may have moved back with the end of the lane.
      const late = i === last && along < 0 ? Math.max(0, -along - 14) : Math.abs(along);
      if (facing < 0.8 || side > sideways || late > 1.5) continue;
      if (side + late < best) {
        best = side + late;
        s = i * shape.step;
      }
    }
    if (best < Infinity) found.push({ lane, s });
  }
  return found;
}

const STOP_REACH = 45;

interface SignalGroup {
  id: number;
  /** Headings of travel that get green in turn. */
  axes: number[];
  start: number;
}

/** Gives every signal its lanes, its group and its phase in it. */
function placeSignals(lanes: LaneFacts[], signals: Placed[], firsts: number[]) {
  const groups = new Map<string, SignalGroup>();
  const sites = signals.map((signal, index) => {
    // The head faces the traffic, so travel goes the other way.
    const travel = signal.heading + Math.PI;
    const found = governed(lanes, { ...signal, heading: travel }, 9);
    const nearest = found.toSorted((a, b) => b.s - b.lane.shape.length - (a.s - a.lane.shape.length))[0];
    const own = !nearest || nearest.lane.junction < 0 || nearest.lane.shape.length - nearest.s > STOP_REACH;
    const key = own ? `signal ${index}` : `junction ${nearest.lane.junction}`;
    let group = groups.get(key);
    if (!group) {
      // The number within its cell, so that signals keep their beat when other cells come and go.
      const number = index - firsts.findLast((first) => first <= index)!;
      groups.set(key, (group = { id: groups.size, axes: [], start: number * 7.3 }));
    }
    let phase = group.axes.findIndex((axis) => Math.abs(Math.sin(axis - travel)) < 0.7);
    if (phase < 0) phase = group.axes.push(travel) - 1;
    for (const { lane, s } of found) lane.signals.push({ s, index });
    return { group: group.id, phase };
  });
  for (const { signals: along } of lanes) along.sort((a, b) => a.s - b.s);
  return { sites, groups: [...groups.values()] };
}

/** Decides which lanes give way to the rest at the junction they lead to. */
function placeYields(lanes: LaneFacts[], lines: { path: Ring; rule: number }[], round: Uint8Array) {
  for (const { path, rule } of lines) {
    const [ax, az, bx, bz] = [path[0]!, path[1]!, path.at(-2)!, path.at(-1)!];
    // A line runs from the middle of the road to the right-hand kerb.
    const heading = Math.atan2(-(bz - az), bx - ax);
    for (const { lane, s } of governed(lanes, { x: (ax + bx) / 2, z: (az + bz) / 2, heading }, 2.2))
      if (lane.signals.length === 0 && lane.shape.length - s < STOP_REACH) lane.yields = Math.max(lane.yields, rule);
  }
  const rank = ({ highway }: Lane) => classOf(highway) - (highway.endsWith("_link") ? 0.3 : 0);
  for (const [junction, arriving] of Map.groupBy(lanes, (l) => l.junction)) {
    if (junction < 0) continue;
    const free = arriving.filter((l) => l.signals.length === 0);
    if (round[junction]) {
      for (const l of free) if (l.lane.ring < 0) l.yields = Yield.Always;
      continue;
    }
    const main = Math.max(...free.map((l) => (l.lane.maxspeed >= FAST && l.yields === Yield.No ? rank(l.lane) : 0)));
    for (const l of free) if (rank(l.lane) < main) l.yields = Yield.Always;
  }
}

/** Lists of numbers one after another, with where each begins. */
function flatten(lists: number[][]): { at: Int32Array; all: number[] } {
  const at = new Int32Array(lists.length + 1);
  lists.forEach((list, i) => (at[i + 1] = at[i]! + list.length));
  return { at, all: lists.flat() };
}

/** What the network is built from: everything but the buildings. */
export type RoadSource = Omit<TrafficSource, "sight" | "buffers">;

interface LoadedSource {
  source: RoadSource;
  ways: StreetWay[];
}

const moved = <T extends Placed>(p: T, x: number, z: number): T => ({ ...p, x: p.x + x, z: p.z + z });
const movedPath = (path: Ring, x: number, z: number): Ring => path.map((v, i) => v + (i % 2 === 0 ? x : z));

/** Keeps the loaded cells and builds one network over all of them, so that a border between two leaves no trace. */
export class NetworkBuilder implements Land {
  private readonly cells = new Map<CellId, LoadedSource>();
  private readonly cache = new LaneCache();
  mask = new RoadMask((id) => this.cells.get(id)?.source.road);
  /** Edges of the last network by their shape. */
  private known = new Map<string, number>();

  /** `exists` tells whether the map has a cell at all, loaded or not. */
  constructor(private readonly exists: (id: CellId) => boolean) {}

  add(id: CellId, source: RoadSource) {
    const { x, z } = cellCentre(id);
    this.cells.set(id, { source, ways: source.ways.map((w) => ({ ...w, path: movedPath(w.path, x, z) })) });
    this.mask.forget();
  }

  remove(id: CellId) {
    this.cells.delete(id);
    this.mask.forget();
  }

  borderAt(x: number, z: number): Border | null {
    const id = cellAt(x, z);
    const centre = cellCentre(id);
    const dx = x - centre.x;
    const dz = z - centre.z;
    if (Math.max(Math.abs(dx), Math.abs(dz)) < HALF - 0.05) return null;
    const alongX = Math.abs(dx) > Math.abs(dz);
    const sx = alongX ? 1 : 0;
    const sz = 1 - sx;
    // One of the two cells that share this side holds the street; the other one may be missing.
    for (const sign of [1, -1]) {
      const beyond = cellAt(x + sx * sign, z + sz * sign);
      if (this.cells.has(beyond)) continue;
      return this.exists(beyond) ? "cell" : "map";
    }
    return null;
  }

  cellsIn(x0: number, z0: number, x1: number, z1: number): string {
    const found: CellId[] = [];
    for (let x = x0; x < x1 + CELL; x += CELL)
      for (let z = z0; z < z1 + CELL; z += CELL) {
        const id = cellAt(Math.min(x, x1), Math.min(z, z1));
        if (this.cells.has(id) && !found.includes(id)) found.push(id);
      }
    return found.join();
  }

  build(): Network {
    const ways: StreetWay[] = [];
    const signals: Placed[] = [];
    const signalsOf: Network["signalsOf"] = new Map();
    const lines: { path: Ring; rule: number }[] = [];
    const turns: Turn[] = [];
    const decks: Deck[] = [];
    // Zebras close to a border are listed in both cells.
    const zebraAt = new Map<string, Network["zebras"][number]>();
    for (const id of [...this.cells.keys()].sort()) {
      const { source, ways: own } = this.cells.get(id)!;
      const { x, z } = cellCentre(id);
      ways.push(...own);
      signalsOf.set(id, signals.length);
      signals.push(...source.signals.map((s) => moved(s, x, z)));
      lines.push(
        ...source.stops.map((path) => ({ path: movedPath(path, x, z), rule: Yield.StopLine })),
        ...source.gives.map((path) => ({ path: movedPath(path, x, z), rule: Yield.Always })),
      );
      turns.push(...source.turns.map((t) => ({ ...t, x: t.x + x, z: t.z + z })));
      decks.push(
        ...source.decks.map((d) => ({ ...d, path: d.path.map((v, i) => v + (i % 3 === 0 ? x : i % 3 === 2 ? z : 0)) })),
      );
      for (const c of source.crossings) {
        const zebra = moved(c, x, z);
        zebraAt.set(`${Math.round(zebra.x * 100)},${Math.round(zebra.z * 100)}`, zebra);
      }
    }
    const zebras = [...zebraAt.values()];

    const graph = buildLanes(ways, turns, this, this.cache);
    const leaves = (l: Lane) => graph.nodes[l.to]!.border !== null;
    const { open, routes, from, to, junctionOf } = layOut(graph.lanes, leaves);
    const shapeOf = (path: Path, maxspeed: number, step: number): Shape => {
      const baked = bake(path, maxspeed, step);
      return { ...baked, box: boxOf(baked) };
    };

    const ids = new Map<Lane, number>();
    const lanes = open.map((lane, id): LaneFacts => {
      ids.set(lane, id);
      return {
        lane,
        shape: shapeOf(slice(lane.path, from.get(lane)!, to.get(lane)!, 1), lane.maxspeed, 1),
        next: [],
        weights: [],
        signals: [],
        yields: Yield.No,
        junction: leaves(lane) ? -1 : junctionOf.get(lane.to)!,
      };
    });

    const members: MovementFacts[][] = Array.from({ length: new Set(junctionOf.values()).size }, () => []);
    const movements = routes.map(({ source, target, middle }, i): MovementFacts => {
      const junction = junctionOf.get(source.to)!;
      const path = join([
        slice(source.path, to.get(source)!, lengthOf(source.path), 0.5),
        middle,
        slice(target.path, 0, from.get(target)!, 0.5),
      ]);
      const turn = turnOf(source.path, target.path);
      const lane = lanes[ids.get(source)!]!;
      const side = Math.abs(turn) < 0.55 ? 1 : turn < 0 ? 0.55 : 0.45;
      lane.next.push(lanes.length + i);
      // Few go so far round that the inner lane of a roundabout serves them.
      const inner = target.ring >= 0 && source.ring < 0 && target.index > 0 ? 0.4 : 1;
      lane.weights.push(side * inner * classOf(target.highway));
      const movement: MovementFacts = {
        shape: shapeOf(path, Math.min(source.maxspeed, target.maxspeed), 0.5),
        path,
        source: ids.get(source)!,
        target: ids.get(target)!,
        junction,
        index: members[junction]!.length,
        turn,
      };
      members[junction]!.push(movement);
      return movement;
    });

    const conflicts = flatten(
      members.map((list) => {
        const { length: size } = list;
        const table = new Array<number>(size * size).fill(-1);
        list.forEach((a, i) =>
          list.forEach((b, j) => {
            if (i === j) return;
            for (let k = 0; k < a.path.x.length; k++) {
              if (near(a.path.x[k]!, a.path.z[k]!, b.path)) table[i * size + j] = a.path.s[k]! + 0.5;
              else if (a.source === b.source) break;
            }
          }),
        );
        return table;
      }),
    );

    const round = new Uint8Array(members.length);
    for (const l of graph.lanes) if (l.ring >= 0) round[junctionOf.get(l.from)!] = round[junctionOf.get(l.to)!] = 1;
    const circles = new Map<string, number>();
    const ringRoom: number[] = [];
    const ringOf = lanes.map(({ lane, shape }) => {
      if (lane.ring < 0) return -1;
      const key = `${lane.ring},${lane.index}`;
      const circle = circles.get(key) ?? circles.size;
      circles.set(key, circle);
      // One place stays free, or nobody could move on.
      ringRoom[circle] = (ringRoom[circle] ?? -1) + Math.floor(shape.length / STORAGE);
      return circle;
    });

    const { sites, groups } = placeSignals(lanes, signals, [...signalsOf.values()]);
    placeYields(lanes, lines, round);

    const beside = new Map(lanes.map(({ lane }, id) => [`${lane.street},${lane.backward},${lane.index}`, id]));
    const neighbour = (id: number, side: number): number => {
      const { street, backward, index, ring } = lanes[id]!.lane;
      return ring >= 0 ? -1 : (beside.get(`${street},${backward},${index + side}`) ?? -1);
    };

    const spots = lanes.flatMap(({ lane, shape }, edge) => {
      if (lane.ring >= 0) return [];
      const density = classOf(lane.highway);
      const own: { edge: number; s: number; density: number; cell: CellId }[] = [];
      for (let s = 4; s < shape.length - 6; s += 6) {
        const k = Math.round(s / shape.step);
        own.push({ edge, s, density, cell: cellAt(shape.x[k]!, shape.z[k]!) });
      }
      return own;
    });
    const spotCells: Network["spotCells"] = [];
    const ordered = [...Map.groupBy(spots, (spot) => spot.cell)].flatMap(([id, own]) => {
      const start = spotCells.at(-1)?.to ?? 0;
      spotCells.push({ ...cellCentre(id), from: start, to: start + own.length });
      return own;
    });
    let sum = 0;

    const shapes = [...lanes, ...movements].map((e) => e.shape);
    const points = flatten(shapes.map((e) => e.x));
    const crossings = shapes.map((e) => crossingsOn(e, zebras));
    const crossed = flatten(crossings.map((list) => list.map((c) => c.index)));
    const next = flatten(lanes.map((l) => l.next));
    const signalled = flatten(lanes.map((l) => l.signals.map((s) => s.index)));
    const none = lanes.map(() => -1);

    const known = new Map<string, number>();
    const carried = new Int32Array(this.known.size).fill(-1);
    shapes.forEach(({ x, z, length }, id) => {
      const key = [x[0]!, z[0]!, x.at(-1)!, z.at(-1)!, length, +(id < lanes.length)].map((v) => v.toFixed(2)).join();
      const before = this.known.get(key);
      if (before !== undefined) carried[before] = id;
      // Two edges alike would leave a gap in the numbers.
      known.set(known.has(key) ? `${key} ${id}` : key, id);
    });
    this.known = known;

    return {
      x: Float32Array.from(points.all),
      z: Float32Array.from(shapes.flatMap((e) => e.z)),
      y: Float32Array.from(shapes.flatMap((e) => deckHeights(e, decks))),
      v: Float32Array.from(shapes.flatMap((e) => e.v)),
      first: points.at,
      count: Int32Array.from(shapes, (e) => e.x.length),
      step: Float64Array.from(shapes, (e) => e.step),
      length: Float64Array.from(shapes, (e) => e.length),
      sweep: Float32Array.from(shapes, (e) => e.sweep),
      movement: Uint8Array.from(shapes, (_, id) => (id < lanes.length ? 0 : 1)),
      junction: Int32Array.from([...lanes, ...movements], (e) => e.junction),
      crossingAt: crossed.at,
      crossingS: Float32Array.from(crossings.flatMap((list) => list.map((c) => c.s))),
      crossing: Int32Array.from(crossed.all),
      ring: Int32Array.from([...ringOf, ...movements.map((m) => ringOf[m.target]!)]),
      source: Int32Array.from([...none, ...movements.map((m) => m.source)]),
      target: Int32Array.from([...none, ...movements.map((m) => m.target)]),
      index: Int32Array.from([...none, ...movements.map((m) => m.index)]),
      turn: Float32Array.from([...lanes.map(() => 0), ...movements.map((m) => m.turn)]),
      nextAt: next.at,
      next: Int32Array.from(next.all),
      weight: Float32Array.from(lanes.flatMap((l) => l.weights)),
      signalAt: signalled.at,
      signalS: Float32Array.from(lanes.flatMap((l) => l.signals.map((s) => s.s))),
      signal: Int32Array.from(signalled.all),
      yields: Uint8Array.from(lanes, (l) => l.yields),
      heading: Float32Array.from(lanes, ({ shape }) => {
        const [tx, tz] = tangent(shape, shape.x.length - 1, 3);
        return Math.atan2(-tx, -tz);
      }),
      lane: Uint8Array.from(lanes, (l) => l.lane.index),
      left: Int32Array.from(lanes, (_, id) => neighbour(id, 1)),
      right: Int32Array.from(lanes, (_, id) => neighbour(id, -1)),
      conflictAt: conflicts.at,
      size: Int32Array.from(members, (list) => list.length),
      conflicts: Float32Array.from(conflicts.all),
      round,
      ringRoom: Int32Array.from(ringRoom, (places) => Math.max(1, places)),
      signalGroup: Int32Array.from(sites, (s) => s.group),
      signalPhase: Uint8Array.from(sites, (s) => s.phase),
      groupPhases: Uint8Array.from(groups, (g) => g.axes.length),
      groupStart: Float32Array.from(groups, (g) => g.start),
      signalsOf,
      zebras,
      spotEdge: Int32Array.from(ordered, (spot) => spot.edge),
      spotS: Float32Array.from(ordered, (spot) => spot.s),
      spotSum: Float64Array.from(ordered, (spot) => (sum += spot.density)),
      spotCells,
      carried,
    };
  }
}
