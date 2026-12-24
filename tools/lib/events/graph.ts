import type { Ring, StreetWay } from "../../../app/game/contracts";
import { segmentDistance } from "../buildings/geom";
import type { RoadFields } from "./field";

/** A stretch of street between two junctions, in one legal direction of travel. */
export interface Edge {
  id: number;
  from: string;
  to: string;
  way: StreetWay;
  path: Ring;
  length: number;
  /** The same stretch in the opposite direction, on two-way streets. */
  twin: Edge | null;
}

export interface Graph {
  edges: Edge[];
  out: Map<string, Edge[]>;
}

/** Kerb to kerb, parked cars included. */
const MIN_WIDTH = 3.2;
/** Half the free width a car needs next to parked cars. */
const MIN_FREE = 1.23;

/** `known` tells whether the ground around a place has been loaded. */
export function buildGraph(ways: StreetWay[], fields: RoadFields, known: (x: number, z: number) => boolean): Graph {
  // Ways that meet share the exact coordinates of a vertex.
  const drivable = ways.filter((w) => w.highway !== "pedestrian" && w.highway !== "service");
  const uses = new Map<string, number>();
  for (const w of drivable)
    for (let i = 0; i < w.path.length; i += 2) {
      const key = `${w.path[i]},${w.path[i + 1]}`;
      uses.set(key, (uses.get(key) ?? 0) + (i === 0 || i === w.path.length - 2 ? 2 : 1));
    }
  const graph: Graph = { edges: [], out: new Map() };
  const add = (way: StreetWay, path: Ring): Edge => {
    let length = 0;
    for (let i = 2; i < path.length; i += 2) length += Math.hypot(path[i]! - path[i - 2]!, path[i + 1]! - path[i - 1]!);
    const from = `${path[0]},${path[1]}`;
    const to = `${path[path.length - 2]},${path[path.length - 1]}`;
    const edge: Edge = { id: graph.edges.length, from, to, way, path, length, twin: null };
    graph.edges.push(edge);
    const leaving = graph.out.get(from);
    if (leaving) leaving.push(edge);
    else graph.out.set(from, [edge]);
    return edge;
  };
  for (const w of drivable) {
    let piece: Ring = [w.path[0]!, w.path[1]!];
    for (let i = 2; i < w.path.length; i += 2) {
      piece.push(w.path[i]!, w.path[i + 1]!);
      if (uses.get(`${w.path[i]},${w.path[i + 1]}`) === 1) continue;
      if (passable(piece, fields, known)) {
        const forward = add(w, piece);
        if (!w.oneway) {
          const back: Ring = [];
          for (let k = piece.length - 2; k >= 0; k -= 2) back.push(piece[k]!, piece[k + 1]!);
          forward.twin = add(w, back);
          forward.twin.twin = forward;
        }
      }
      piece = [w.path[i]!, w.path[i + 1]!];
    }
  }
  return graph;
}

/** Whether the street is wide enough and a car gets past everything parked in it. */
function passable(path: Ring, { road, free }: RoadFields, known: (x: number, z: number) => boolean): boolean {
  const widths: number[] = [];
  for (let i = 2; i < path.length; i += 2) {
    const [ax, az] = [path[i - 2]!, path[i - 1]!];
    const l = Math.hypot(path[i]! - ax, path[i + 1]! - az);
    const [tx, tz] = [(path[i]! - ax) / l, (path[i + 1]! - az) / l];
    for (let d = 0; d < l; d++) {
      const [x, z] = [ax + tx * d, az + tz * d];
      if (!known(x, z)) continue;
      let room = 0;
      for (let o = -6; o <= 6; o += 0.2) room = Math.max(room, free.at(x - tz * o, z + tx * o));
      if (room < MIN_FREE) return false;
      widths.push(road.reach(x, z, -tz, tx, 12) + road.reach(x, z, tz, -tx, 12));
    }
  }
  return widths.sort((a, b) => a - b)[widths.length >> 1]! >= MIN_WIDTH || !widths.length;
}

/** Angle turned from one edge into the next, radians, positive to the left. */
export function turnAngle(a: Edge, b: Edge): number {
  const n = a.path.length;
  const [ax, az] = [a.path[n - 2]! - a.path[n - 4]!, a.path[n - 1]! - a.path[n - 3]!];
  const [bx, bz] = [b.path[2]! - b.path[0]!, b.path[3]! - b.path[1]!];
  return Math.atan2(az * bx - ax * bz, ax * bx + az * bz);
}

/** Cheapest legal continuation that ends by driving along one of `goals`. Excludes `start` itself, never makes a U-turn. */
function route(graph: Graph, start: Edge, goals: Set<Edge>, cost: (from: Edge, to: Edge) => number): Edge[] | null {
  const best = new Float64Array(graph.edges.length).fill(Infinity);
  const previous = new Int32Array(graph.edges.length).fill(-1);
  const done = new Uint8Array(graph.edges.length);
  let at = start;
  let spent = 0;
  for (;;) {
    for (const next of graph.out.get(at.to) ?? []) {
      if (next === at.twin) continue;
      const total = spent + cost(at, next);
      if (total < best[next.id]!) {
        best[next.id] = total;
        previous[next.id] = at.id;
      }
    }
    let pick = -1;
    for (let i = 0; i < best.length; i++)
      if (!done[i] && best[i]! < Infinity && (pick < 0 || best[i]! < best[pick]!)) pick = i;
    if (pick < 0) return null;
    done[pick] = 1;
    at = graph.edges[pick]!;
    spent = best[pick]!;
    if (!goals.has(at)) continue;
    const path = [at];
    while (previous[path[0]!.id] !== start.id) path.unshift(graph.edges[previous[path[0]!.id]!]!);
    return path;
  }
}

/** The edges, in every legal direction, that run closest to a point. */
function edgesAt(graph: Graph, x: number, z: number): Set<Edge> {
  let best = Infinity;
  let found: Edge | null = null;
  for (const e of graph.edges)
    for (let i = 2; i < e.path.length; i += 2) {
      const d = segmentDistance(x, z, e.path[i - 2]!, e.path[i - 1]!, e.path[i]!, e.path[i + 1]!);
      if (d < best) {
        best = d;
        found = e;
      }
    }
  if (!found || best > 15) throw new Error(`No street near ${x}, ${z}`);
  return new Set(found.twin ? [found, found.twin] : [found]);
}

/** Strings the waypoints together along the quickest legal streets. */
export function follow(graph: Graph, via: [x: number, z: number][], closed: boolean): Edge[] {
  const cost = (a: Edge, b: Edge) =>
    b.length + 12 * Math.abs(turnAngle(a, b)) + (b.way.highway === "living_street" ? 30 : 0);
  const starts = [...edgesAt(graph, ...via[0]!)];
  let best: Edge[] | null = null;
  let shortest = Infinity;
  for (const start of starts) {
    const edges = [start];
    let ok = true;
    const goals = via.slice(1).map(([x, z]) => edgesAt(graph, x, z));
    if (closed) goals.push(new Set([start]));
    for (const goal of goals) {
      if (goal.has(edges[edges.length - 1]!)) continue;
      const leg = route(graph, edges[edges.length - 1]!, goal, cost);
      if (!leg) {
        ok = false;
        break;
      }
      edges.push(...leg);
    }
    if (closed) edges.pop();
    const total = edges.reduce((l, e) => l + e.length, 0);
    if (ok && total < shortest) {
      shortest = total;
      best = edges;
    }
  }
  if (!best) throw new Error(`No legal route through ${via.join(" / ")}`);
  return best;
}
