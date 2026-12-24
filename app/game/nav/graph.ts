import { CELL, type CellId, cellAt, cellCentre, HALF, type Ring } from "../contracts";
import type { MapFile } from "../../ui/map/mapFile";

/*
 * The streets of the whole map as a graph for routes. It is made of the same ways as the network of the traffic, joined
 * at the same points, but needs neither lanes nor kerbs and so covers cells that are not loaded.
 */

/** What a route needs of /world/cells/<id>/map.json. */
export type Roads = Pick<MapFile, "streets" | "signals" | "turns">;

/** One way along a street between two junctions. */
export interface Edge {
  /** Of the way in OpenStreetMap, as turn restrictions name it. */
  way: number;
  name: string;
  from: number;
  to: number;
  /** In the direction of travel, map coordinates. */
  pts: Ring;
  length: number;
  /** Heading of travel at its start and at its end, radians. */
  heads: [start: number, end: number];
  /** To drive all of it, waiting at its traffic light included. */
  seconds: number;
  width: number;
  /** Part of a roundabout. */
  ring: boolean;
  /** Against a one-way street. Only for whoever is already there. */
  wrong: boolean;
  /** The other direction of the same street. */
  twin: number;
  /** Stretch that no barrier at the end of the map cuts off, metres. */
  open: [from: number, to: number];
}

interface Node {
  x: number;
  z: number;
  /** Streets that leave it: two in the middle of a street. */
  arms: number;
  /** The map ends here, behind barriers. */
  closed: boolean;
}

export interface Graph {
  nodes: Node[];
  edges: Edge[];
  /** Edges that may be driven away from each node. */
  out: number[][];
  /** Turns that signs forbid, as `turnKey`. */
  banned: Set<number>;
  /** Fastest that any street is driven, m/s. */
  fastest: number;
}

const DRIVEN = /^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street)(_link)?$/;
/** Share of the limit that is really driven, corners and other cars included. */
const PACE = { main: 0.88, side: 0.72 };
const MAIN = /^(motorway|trunk|primary|secondary|tertiary)/;
/** What a traffic light costs on average, seconds. */
const LIGHT = 9;
/** A light belongs to the street that ends at a junction within this distance, metres. */
const LIGHT_REACH = 45;
const LIGHT_ASIDE = 9;
/** Side of the squares in which junctions are looked up, more than a light reaches, metres. */
const SQUARE = 64;
/** Barriers stand at most this far from the end of the map, metres. */
const BARRIER = 34;

export const turnKey = (from: number, to: number) => from * 2 ** 24 + to;

/** A point on a side of its cell beyond which there is no other. */
function atEnd(x: number, z: number, known: ReadonlySet<CellId>): boolean {
  const centre = cellCentre(cellAt(x, z));
  const dx = x - centre.x;
  const dz = z - centre.z;
  if (Math.max(Math.abs(dx), Math.abs(dz)) < HALF - 0.05) return false;
  const alongX = Math.abs(dx) > Math.abs(dz);
  const sx = alongX ? CELL / 2 : 0;
  const sz = CELL / 2 - sx;
  return !known.has(cellAt(x + sx, z + sz)) || !known.has(cellAt(x - sx, z - sz));
}

function reversed(pts: Ring): Ring {
  const out: Ring = [];
  for (let i = pts.length - 2; i >= 0; i -= 2) out.push(pts[i]!, pts[i + 1]!);
  return out;
}

export function lengthOf(pts: Ring): number {
  let length = 0;
  for (let i = 2; i < pts.length; i += 2) length += Math.hypot(pts[i]! - pts[i - 2]!, pts[i + 1]! - pts[i - 1]!);
  return length;
}

export function buildGraph(cells: ReadonlyMap<CellId, Roads>): Graph {
  const known = new Set(cells.keys());
  const nodes: Node[] = [];
  const ids = new Map<string, number>();
  const keyOf = (x: number, z: number) => `${Math.round(x * 20)},${Math.round(z * 20)}`;
  const nodeAt = (x: number, z: number): number => {
    const key = keyOf(x, z);
    let id = ids.get(key);
    if (id === undefined) {
      id = nodes.length;
      ids.set(key, id);
      nodes.push({ x, z, arms: 0, closed: atEnd(x, z, known) });
    }
    return id;
  };

  const ways = [...cells].flatMap(([id, { streets }]) => {
    const { x, z } = cellCentre(id);
    return streets
      .filter(({ highway, path }) => DRIVEN.test(highway) && path.length >= 4)
      .map((street) => ({ ...street, path: street.path.map((v, i) => v + (i % 2 === 0 ? x : z)) }));
  });
  for (const { path } of ways)
    for (let i = 0; i < path.length; i += 2)
      nodes[nodeAt(path[i]!, path[i + 1]!)]!.arms += i === 0 || i === path.length - 2 ? 1 : 2;

  let fastest = 1;
  const edges: Edge[] = [];
  const out: number[][] = nodes.map(() => []);
  const arriving: number[][] = nodes.map(() => []);
  for (const { id: way, name, highway, oneway, maxspeed, roundabout, width, path } of ways) {
    const pace = (maxspeed / 3.6) * (MAIN.test(highway) ? PACE.main : PACE.side);
    fastest = Math.max(fastest, pace);
    let start = 0;
    for (let i = 2; i < path.length; i += 2) {
      const to = nodeAt(path[i]!, path[i + 1]!);
      if (nodes[to]!.arms < 3 && i < path.length - 2) continue;
      const from = nodeAt(path[start]!, path[start + 1]!);
      const pts = path.slice(start, i + 2);
      start = i;
      const length = lengthOf(pts);
      if (length === 0) continue;
      const lo = nodes[from]!.closed ? Math.min(length, BARRIER) : 0;
      const hi = nodes[to]!.closed ? Math.max(0, length - BARRIER) : length;
      const [ax, az] = directionAt(pts, 0);
      const [bx, bz] = directionAt(pts, length);
      const heads: Edge["heads"] = [Math.atan2(-ax, -az), Math.atan2(-bx, -bz)];
      const back: Edge["heads"] = [heads[1] + Math.PI, heads[0] + Math.PI];
      const shared = { way, name, length, seconds: length / pace, width, ring: roundabout === true };
      const there = edges.length;
      edges.push(
        { ...shared, from, to, pts, heads, wrong: false, twin: there + 1, open: [lo, hi] },
        {
          ...shared,
          from: to,
          to: from,
          pts: reversed(pts),
          heads: back,
          wrong: oneway,
          twin: there,
          open: [length - hi, length - lo],
        },
      );
      out[from]!.push(there);
      arriving[to]!.push(there);
      if (oneway) continue;
      out[to]!.push(there + 1);
      arriving[from]!.push(there + 1);
    }
  }

  /** Junctions by square. */
  const squares = new Map<string, number[]>();
  nodes.forEach(({ x, z }, node) => {
    if (arriving[node]!.length === 0) return;
    const key = `${Math.floor(x / SQUARE)},${Math.floor(z / SQUARE)}`;
    const there = squares.get(key);
    if (there) there.push(node);
    else squares.set(key, [node]);
  });
  const lit = new Set<number>();

  const banned = new Set<number>();
  for (const [id, { signals, turns }] of cells) {
    const { x, z } = cellCentre(id);
    for (const { heading, ...at } of signals) {
      const i = Math.floor((at.x + x) / SQUARE);
      const j = Math.floor((at.z + z) / SQUARE);
      for (let k = 0; k < 9; k++)
        for (const node of squares.get(`${i - 1 + (k % 3)},${j - 1 + Math.floor(k / 3)}`) ?? [])
          for (const edge of arriving[node]!) {
            // Its two heads, or those over parallel lanes, are one light.
            if (lit.has(edge) || !stops(edges[edge]!, at.x + x, at.z + z, heading)) continue;
            lit.add(edge);
            edges[edge]!.seconds += LIGHT;
          }
    }
    for (const { from, to, only, ...at } of turns) {
      const node = ids.get(keyOf(at.x + x, at.z + z));
      // The junction may lie on a street that cars do not use.
      if (node === undefined) continue;
      for (const a of arriving[node]!) {
        if (edges[a]!.way !== from) continue;
        for (const b of out[node]!) {
          const back = edges[a]!.twin === b;
          // The same way twice: its other direction when forbidden, straight on when obligatory.
          const named = edges[b]!.way === to && (only ? !back : from !== to || back);
          if (only ? !named : named) banned.add(turnKey(a, b));
        }
      }
    }
  }
  return { nodes, edges, out, banned, fastest };
}

/** Whether a traffic light is for whoever drives along this edge. */
function stops({ pts, length }: Edge, x: number, z: number, heading: number): boolean {
  const { distance, along } = project(pts, x, z);
  if (distance > LIGHT_ASIDE || length - along > LIGHT_REACH) return false;
  const [dx, dz] = directionAt(pts, along);
  // The head faces the traffic, so travel goes the other way.
  return dx * Math.sin(heading) + dz * Math.cos(heading) > 0.8;
}

export interface Spot {
  distance: number;
  /** From the start of the line, metres. */
  along: number;
}

/** The closest point of a line. */
export function project(pts: ArrayLike<number>, x: number, z: number): Spot {
  let distance = Infinity;
  let along = 0;
  let length = 0;
  for (let i = 2; i < pts.length; i += 2) {
    const ax = pts[i - 2]!;
    const az = pts[i - 1]!;
    const dx = pts[i]! - ax;
    const dz = pts[i + 1]! - az;
    const span = Math.hypot(dx, dz);
    if (span === 0) continue;
    const f = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (span * span)));
    const d = Math.hypot(ax + dx * f - x, az + dz * f - z);
    if (d < distance) {
      distance = d;
      along = length + span * f;
    }
    length += span;
  }
  return { distance, along };
}

/** Unit direction of travel at a distance from the start. */
export function directionAt(pts: ArrayLike<number>, along: number): [x: number, z: number] {
  let left = along;
  for (let i = 2; i < pts.length; i += 2) {
    const dx = pts[i]! - pts[i - 2]!;
    const dz = pts[i + 1]! - pts[i - 1]!;
    const span = Math.hypot(dx, dz);
    if (span === 0) continue;
    if (left <= span || i === pts.length - 2) return [dx / span, dz / span];
    left -= span;
  }
  return [0, -1];
}
