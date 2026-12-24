import type { Ring } from "@arraona/shared";
import { directionAt, type Edge, type Graph, project, turnKey } from "./graph";
import { type Step, stepsOf } from "./steps";

export interface Place {
  x: number;
  z: number;
}

/** Where a route begins. */
export interface Origin extends Place {
  /** Of the car, null for somebody on foot. */
  heading: number | null;
}

/** A route ready to be drawn and told. Lines are x, z pairs in map coordinates; the other lists have one value per point. */
export interface Plan {
  line: Float32Array;
  /** Metres from the start. */
  at: Float32Array;
  /** Seconds from the start. */
  time: Float32Array;
  /** Half the width of the carriageway, metres. */
  half: Float32Array;
  steps: Step[];
  length: number;
  seconds: number;
  /** The street that most of it runs along. */
  via: string;
  /** The first metres go against a one-way street that the car is already in. */
  wrong: number;
  /** Metres between the player and the start, and between the end and the destination. */
  before: number;
  after: number;
}

/** A place on an edge and what it costs to use it, seconds. */
interface Stop {
  edge: number;
  along: number;
  cost: number;
}

/** Turning round in the street, and at the end of a cul-de-sac, seconds. */
const TURN_ROUND = 45;
const DEAD_END = 18;
/** Going on to the next junction against the traffic, for somebody who already does, seconds. */
const WRONG_WAY = 12;
/** Seconds per metre between a place and a street that is not the closest. */
const ASIDE = 2;
/** Streets this much farther than the closest one are as good, metres. */
const SAME = 2.5;
/** Places that no street reaches this close are not on the way to anything, metres. */
const REACH = 400;

function turnCost(graph: Graph, a: Edge, b: Edge): number {
  if (graph.nodes[a.to]!.arms < 3) return 0;
  let left = b.heads[0] - a.heads[1];
  left -= 2 * Math.PI * Math.round(left / (2 * Math.PI));
  // Turning left waits for whoever comes the other way.
  return 0.8 + Math.abs(left) * (left > 0.5 ? 3.2 : 1.7);
}

/** Places on the streets around a point, the closest first. */
function stopsNear(graph: Graph, { x, z }: Place, reach: number, spare: number): (Stop & { distance: number })[] {
  const found: (Stop & { distance: number })[] = [];
  let nearest = reach;
  graph.edges.forEach(({ pts, open: [lo, hi], length }, edge) => {
    // Both directions are the same line.
    if (edge % 2 === 1 || hi <= lo) return;
    const ends = Math.hypot(pts[0]! - x, pts[1]! - z) + Math.hypot(pts.at(-2)! - x, pts.at(-1)! - z);
    if (ends > length + 2 * (nearest + spare)) return;
    const { distance, along } = project(pts, x, z);
    const within = Math.max(lo, Math.min(hi, along));
    const away = distance + Math.abs(within - along);
    if (away > nearest + spare) return;
    nearest = Math.min(nearest, away);
    found.push({ edge, along: within, cost: 0, distance: away });
  });
  return found.filter((stop) => stop.distance <= nearest + spare).sort((a, b) => a.distance - b.distance);
}

function startsAt(graph: Graph, origin: Origin, spare: number): Stop[] {
  const near = stopsNear(graph, origin, REACH, spare);
  return near.flatMap(({ edge, along, distance }) =>
    [edge, graph.edges[edge]!.twin].flatMap((id): Stop[] => {
      const { wrong, pts, length, twin } = graph.edges[id]!;
      const at = id === edge ? along : length - along;
      let cost = (distance - near[0]!.distance) * ASIDE;
      if (origin.heading === null) return wrong ? [] : [{ edge: id, along: at, cost }];
      const [dx, dz] = directionAt(pts, at);
      const ahead = -Math.sin(origin.heading) * dx - Math.cos(origin.heading) * dz;
      if (wrong) {
        // Beside another street this is only the wrong line to stand on.
        if (ahead < 0.5 || graph.edges[twin]!.ring) return [];
        cost += WRONG_WAY;
      } else if (ahead < -0.3) cost += TURN_ROUND;
      return [{ edge: id, along: at, cost }];
    }),
  );
}

function goalsAt(graph: Graph, place: Place, spare: number): Stop[] {
  const near = stopsNear(graph, place, REACH, spare);
  return near.flatMap(({ edge, along, distance }) =>
    [edge, graph.edges[edge]!.twin].flatMap((id): Stop[] => {
      const { wrong, length } = graph.edges[id]!;
      const cost = (distance - near[0]!.distance) * ASIDE;
      return wrong ? [] : [{ edge: id, along: id === edge ? along : length - along, cost }];
    }),
  );
}

/** Edges by cost, the least first. */
class Queue {
  private readonly ids: number[] = [];
  private readonly costs: number[] = [];

  get size() {
    return this.ids.length;
  }

  push(id: number, cost: number) {
    const { ids, costs } = this;
    let at = ids.length;
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (costs[up]! <= cost) break;
      ids[at] = ids[up]!;
      costs[at] = costs[up]!;
      at = up;
    }
    ids[at] = id;
    costs[at] = cost;
  }

  pop(): { id: number; cost: number } {
    const { ids, costs } = this;
    const first = { id: ids[0]!, cost: costs[0]! };
    const id = ids.pop()!;
    const cost = costs.pop()!;
    if (ids.length === 0) return first;
    let at = 0;
    for (;;) {
      let down = 2 * at + 1;
      if (down >= ids.length) break;
      if (down + 1 < ids.length && costs[down + 1]! < costs[down]!) down++;
      if (costs[down]! >= cost) break;
      ids[at] = ids[down]!;
      costs[at] = costs[down]!;
      at = down;
    }
    ids[at] = id;
    costs[at] = cost;
    return first;
  }
}

interface Found {
  /** From the edge of the start to that of the goal; the same one twice after going round the block. */
  edges: number[];
  from: number;
  to: number;
}

/** A* over the edges rather than the junctions, since what may follow depends on where one comes from. */
function search(graph: Graph, starts: Stop[], goals: Stop[]): Found | null {
  const { edges, out, banned, nodes, fastest } = graph;
  /** Cost of being at the end of each edge, and the edge before it, -1 at the start. */
  const cost = new Float64Array(edges.length).fill(Infinity);
  const before = new Int32Array(edges.length).fill(-1);
  const settled = new Uint8Array(edges.length);
  const queue = new Queue();
  const goalOn = Map.groupBy(goals, (goal) => goal.edge);
  const startOn = new Map<number, Stop>();
  let best = Infinity;
  let found: Found | null = null;
  // All goals lie around one place; the seconds from any junction to the nearest of them are never fewer than this.
  let [midX, midZ, around] = [0, 0, 0];
  for (const { edge } of goals) {
    midX += edges[edge]!.pts[0]! / goals.length;
    midZ += edges[edge]!.pts[1]! / goals.length;
  }
  for (const { edge } of goals) {
    const { pts, length } = edges[edge]!;
    around = Math.max(around, Math.hypot(pts[0]! - midX, pts[1]! - midZ) + length);
  }
  const toGo = (node: number) =>
    Math.max(0, Math.hypot(nodes[node]!.x - midX, nodes[node]!.z - midZ) - around) / fastest;

  for (const start of starts) {
    const { edge, along, cost: own } = start;
    const { length, seconds } = edges[edge]!;
    for (const goal of goalOn.get(edge) ?? []) {
      const total = own + goal.cost + ((goal.along - along) / length) * seconds;
      if (goal.along < along || total >= best) continue;
      best = total;
      found = { edges: [edge], from: along, to: goal.along };
    }
    const end = own + (1 - along / length) * seconds;
    if (end >= cost[edge]!) continue;
    cost[edge] = end;
    startOn.set(edge, start);
    queue.push(edge, end + toGo(edges[edge]!.to));
  }

  while (queue.size > 0) {
    const { id, cost: least } = queue.pop();
    if (least >= best) break;
    if (settled[id]) continue;
    settled[id] = 1;
    const here = cost[id]!;
    const edge = edges[id]!;
    const node = nodes[edge.to]!;
    if (node.closed) continue;
    for (const next of out[edge.to]!) {
      if (banned.has(turnKey(id, next))) continue;
      const other = edges[next]!;
      let turn: number;
      if (next === edge.twin) {
        if (edge.ring) continue;
        turn = node.arms === 1 ? DEAD_END : TURN_ROUND;
      } else turn = turnCost(graph, edge, other);
      const arrived = here + turn;
      for (const goal of goalOn.get(next) ?? []) {
        const total = arrived + goal.cost + (goal.along / other.length) * other.seconds;
        if (total >= best) continue;
        best = total;
        const trail = [next, id];
        let first = id;
        while (before[first]! >= 0) trail.push((first = before[first]!));
        found = { edges: trail.reverse(), from: startOn.get(first)!.along, to: goal.along };
      }
      const total = arrived + other.seconds;
      if (total >= cost[next]!) continue;
      cost[next] = total;
      before[next] = id;
      queue.push(next, total + toGo(other.to));
    }
  }
  return found;
}

/** The part of a line between two distances. */
function cut(pts: Ring, from: number, to: number): Ring {
  const out: Ring = [];
  let at = 0;
  for (let i = 2; i < pts.length; i += 2) {
    const [ax, az, bx, bz] = [pts[i - 2]!, pts[i - 1]!, pts[i]!, pts[i + 1]!];
    const span = Math.hypot(bx - ax, bz - az);
    if (span === 0) continue;
    // Lengths added up in another order differ in the last digit.
    if (at + span >= from - 1e-6 && at <= to) {
      const a = Math.min(1, Math.max(0, (from - at) / span));
      const b = Math.min(1, (to - at) / span);
      if (out.length === 0) out.push(ax + (bx - ax) * a, az + (bz - az) * a);
      if (b > a || out.length === 2) out.push(ax + (bx - ax) * b, az + (bz - az) * b);
    }
    at += span;
  }
  return out;
}

/** The quickest way, or null when there is none. `pin` is what the player looks for beside the road. */
export function planRoute(graph: Graph, origin: Origin, goal: Place, pin: Place): Plan | null {
  // The closest streets first. When none of them leads there, what lies around will do.
  for (const spare of [SAME, 60, REACH]) {
    const found = search(graph, startsAt(graph, origin, spare), goalsAt(graph, goal, spare));
    if (found) return layOut(graph, found, origin, pin);
  }
  return null;
}

/** One edge of a route, or the part of it that is driven. */
export interface Leg {
  edge: Edge;
  id: number;
  /** Metres from the start of the route to where it begins and ends. */
  from: number;
  to: number;
}

function layOut(graph: Graph, { edges, from, to }: Found, origin: Origin, pin: Place): Plan {
  const line: number[] = [];
  const at: number[] = [];
  const time: number[] = [];
  const half: number[] = [];
  const legs: Leg[] = [];
  let length = 0;
  let seconds = 0;
  edges.forEach((id, i) => {
    const edge = graph.edges[id]!;
    const pts = cut(edge.pts, i === 0 ? from : 0, i === edges.length - 1 ? to : edge.length);
    const begins = length;
    if (i > 0) {
      const last = graph.edges[edges[i - 1]!]!;
      seconds += last.twin === id ? DEAD_END : turnCost(graph, last, edge);
    }
    for (let k = i === 0 ? 0 : 2; k < pts.length; k += 2) {
      if (k > 0) {
        const step = Math.hypot(pts[k]! - pts[k - 2]!, pts[k + 1]! - pts[k - 1]!);
        length += step;
        seconds += (step / edge.length) * edge.seconds;
      }
      line.push(pts[k]!, pts[k + 1]!);
      at.push(length);
      time.push(seconds);
      half.push(edge.width / 2);
    }
    legs.push({ edge, id, from: begins, to: length });
  });

  const along = new Map<string, number>();
  for (const { edge, from: a, to: b } of legs) if (edge.name) along.set(edge.name, (along.get(edge.name) ?? 0) + b - a);
  const via = [...along].reduce((best, street) => (street[1] > best[1] ? street : best), ["", 0] as const)[0];
  const end = line.length - 2;
  return {
    line: Float32Array.from(line),
    at: Float32Array.from(at),
    time: Float32Array.from(time),
    half: Float32Array.from(half),
    steps: stepsOf(graph, legs, line, origin, pin),
    length,
    seconds,
    via,
    wrong: legs[0]!.edge.wrong ? legs[0]!.to : 0,
    before: Math.hypot(line[0]! - origin.x, line[1]! - origin.z),
    after: Math.hypot(line[end]! - pin.x, line[end + 1]! - pin.z),
  };
}
