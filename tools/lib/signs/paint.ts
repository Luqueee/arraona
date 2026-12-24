import type { Marking, PaintColour, Placed, Ring, RoadSymbol } from "../../../app/game/contracts";
import { type SymbolKind, SYMBOLS } from "../../../app/game/signs/symbols";
import { type Approach, driverAt, type Halt, type Junction, LONGEST, rankOf } from "./approaches";
import type { Reserve } from "./city";
import {
  around,
  beside,
  type City,
  type Crossing,
  type Edge,
  facing,
  isRoad,
  kerbAt,
  offRoad,
  pathLength,
  project,
  type Station,
  stationAt,
} from "./map";
import { reservePlace } from "./plan";
import { CYCLE_CROSSINGS, ISLANDS, PAINTED } from "./surveyed";

/** Norma 8.2-IC, roads up to 60 km/h. */
const LINE = { stop: 0.4, yield: 0.4, bay: 0.1, bus: 0.2, zigzag: 0.12, hatch: 0.4, edge: 0.1 };
/** Lane lines do not break this close to a light. */
const SOLID_BEFORE = 15;
/** A bay beside the lanes leaves them at least this much, metres. */
const LANE = 2.8;
const DEPTH = { along: 2.1, across: 4.6 };
const SHARED_EVERY = 38;
const BUS_EVERY = 45;

const round = (v: number): number => Math.round(v * 100) / 100;

/** Piece of ground along a kerb, seen by those who drive beside it. */
interface Strip {
  reserve: Reserve;
  station: Station;
  side: 1 | -1;
  kerb: number;
  /** 0 where there is no room for a bay: only the kerb is painted then. */
  depth: number;
}

export class Paint {
  readonly markings: Marking[] = [];
  readonly symbols: RoadSymbol[] = [];
  readonly strips: Strip[];
  private lit: Halt[] = [];

  constructor(
    private readonly city: City,
    private readonly junctions: Junction[],
    reserves: Reserve[],
  ) {
    // Some bays serve two uses by the hour: what forbids most is painted.
    const taken: [x: number, z: number][] = [];
    this.strips = reserves
      .toSorted((a, b) => weight(a) - weight(b))
      .flatMap((reserve) => {
        const place = reservePlace(city, reserve);
        if (!place) return [];
        if (reserve.kind !== "driveway") {
          const [x, z] = beside(place.station, place.side * place.kerb);
          if (taken.some((t) => Math.hypot(t[0] - x, t[1] - z) < 5)) return [];
          taken.push([x, z]);
        }
        const other = kerbAt(city, place.station, place.side === 1 ? -1 : 1) ?? 0;
        const deep = reserve.angled && reserve.kind !== "motorbike" ? DEPTH.across : DEPTH.along;
        return [{ reserve, ...place, depth: place.kerb + other - deep >= LANE ? deep : 0 }];
      });
  }

  /** `lit`: where lights stop the traffic away from the junctions. */
  draw(lit: Halt[]): void {
    this.lit = lit;
    for (const j of this.junctions) for (const a of j.approaches) this.approach(j, a);
    for (const { station, way } of lit) this.across(station, way, "stop");
    for (const edge of this.city.edges) {
      this.lanes(edge);
      this.shared(edge);
    }
    for (const s of this.strips) this.reserved(s);
    for (const c of CYCLE_CROSSINGS) this.cycles(c);
    for (const i of ISLANDS) this.island(i);
    for (const p of PAINTED) {
      const turn = (p.bearing * Math.PI) / 180;
      this.symbol(p.kind, { x: p.x, z: p.z, dx: Math.sin(turn), dz: -Math.cos(turn) }, p.colour);
    }
  }

  /** Lines of the streets file after the zebras have moved and the lights and the reserved bays have come in. */
  adapt(line: Marking): Marking[] {
    const { kind, path } = line;
    if (kind === "stop") {
      const [x, z] = [(path[0]! + path.at(-2)!) / 2, (path[1]! + path.at(-1)!) / 2];
      const own = this.approachAt(x, z);
      // A stop where the plates say give way, or nothing.
      if (own && !own.signal && own.rule?.kind !== "stop") return [];
      if (this.lit.some(({ station }) => Math.hypot(station.x - x, station.z - z) < 9)) return [];
      return this.onZebra(x, z, 0.3) ? [] : [line];
    }
    if (kind === "bay") {
      const strip = this.strips.find((s) => s.depth > 0 && pairs(path).every(([x, z]) => inStrip(s, x, z)));
      return strip ? [] : [line];
    }
    const pieces = split(path, (x, z) => !this.onZebra(x, z, 1.2)).map((p) => ({ ...line, path: p }));
    if (kind !== "dashed") return pieces;
    return pieces.flatMap((m): Marking[] => {
      const near = (x: number, z: number) =>
        [...around(this.junctions, x, z, 50)].some((j) =>
          j.approaches.some((a) => {
            if (!a.signal) return false;
            const p = project(a.arm.path, x, z);
            return p.d < a.arm.edge.way.width / 2 && p.s < a.line + SOLID_BEFORE;
          }),
        );
      return [
        ...split(m.path, (x, z) => !near(x, z)).map((p) => ({ ...m, path: p })),
        ...split(m.path, near).map((p): Marking => ({ kind: "solid", path: p, width: m.width })),
      ];
    });
  }

  /** Whether a parked car would stand where the reserved bays or the zebras leave no room for it. */
  frees(car: Placed): boolean {
    if (this.onZebra(car.x, car.z, 2.6)) return true;
    return this.strips.some((s) => {
      if (Math.hypot(s.station.x - car.x, s.station.z - car.z) > s.reserve.length + 15) return false;
      if (!/^(bus|motorbike|driveway)$/.test(s.reserve.kind)) return false;
      const wide = { ...s, depth: 2.1, reserve: { ...s.reserve, length: s.reserve.length + 2 } };
      return inStrip(wide, car.x, car.z);
    });
  }

  private onZebra(x: number, z: number, margin: number): boolean {
    for (const c of around(this.city.crossings, x, z, LONGEST + margin)) if (within(c, x, z, margin)) return true;
    return false;
  }

  private approachAt(x: number, z: number): Approach | null {
    let best: { a: Approach; d: number } | null = null;
    for (const j of around(this.junctions, x, z, 50)) {
      for (const a of j.approaches) {
        const p = project(a.arm.path, x, z);
        const d = Math.abs(p.s - a.line);
        if (p.d < a.arm.edge.way.width / 2 + 0.5 && d < 7 && (!best || d + p.d < best.d)) best = { a, d: d + p.d };
      }
    }
    return best?.a ?? null;
  }

  /** Keeps the parts of a line that lie on asphalt. */
  private line(mark: Marking, whole = false): void {
    const on = (x: number, z: number) => isRoad(this.city.groundAt(x, z));
    const pieces = split(mark.path, on, 0.2);
    if (whole && (pieces.length !== 1 || pathLength(pieces[0]!) < pathLength(mark.path) - 0.5)) return;
    for (const path of pieces)
      if (pathLength(path) >= (mark.colour ? 1 : 0.4) && offRoad(this.city, path) < 0.25)
        this.markings.push({ ...mark, path: path.map(round) });
  }

  private symbol(kind: SymbolKind, p: Station, colour?: PaintColour): boolean {
    const { width, length } = SYMBOLS[kind];
    const spots = [-0.45, 0, 0.45].flatMap((u) => [-0.45, 0, 0.45].map((v) => beside(p, u * width, v * length)));
    if (!spots.every(([x, z]) => isRoad(this.city.groundAt(x, z)))) return false;
    if (spots.some(([x, z]) => this.onZebra(x, z, 0.3))) return false;
    if (this.symbols.some((s) => Math.hypot(s.x - p.x, s.z - p.z) < Math.max(length, 2.4))) return false;
    this.symbols.push({ kind, x: round(p.x), z: round(p.z), heading: facing(p.dx, p.dz), ...(colour && { colour }) });
    return true;
  }

  private approach(j: Junction, a: Approach): void {
    if (a.inner) return;
    const drawn = a.signal ? a.signal !== "osm" : a.rule !== null;
    if (!drawn) return;
    const p = driverAt(a);
    const kind = a.signal || a.rule!.kind === "stop" ? "stop" : "yield";
    const middle = this.across(p, a.arm.edge, kind);
    const main = Math.max(...j.arms.map(rankOf));
    if (middle === null || a.signal || (main < 3 && !j.round && rankOf(a.arm) < 3)) return;
    const [x, z] = beside(p, middle, kind === "stop" ? -2.6 : -3.4);
    this.symbol(kind, { ...p, x, z });
  }

  /** The line where cars wait, from the middle of the street to the right kerb. Returns the middle of those lanes. */
  private across(p: Station, edge: Edge, kind: "stop" | "yield"): number | null {
    // Two carriageways without a kerb between them are still two.
    const most = edge.way.width / 2 + 1.5;
    const kerbs = [kerbAt(this.city, p, -1), kerbAt(this.city, p, 1)] as const;
    if (kerbs[0] === null || kerbs[1] === null) return null;
    const [left, right] = [Math.min(kerbs[0], most), Math.min(kerbs[1], most)];
    const from = edge.way.oneway ? -left + 0.15 : dividerOf(edge, p);
    if (right - 0.15 - from < 1 || this.onZebra(p.x, p.z, 0.2)) return null;
    this.line({ kind, path: [...beside(p, from), ...beside(p, right - 0.15)], width: LINE[kind] }, true);
    return (from + right) / 2;
  }

  /** Arrows and bus lanes of the tags. */
  private lanes({ way, tags, path, a, b }: Edge): void {
    for (const forward of way.oneway ? [true] : [true, false]) {
      const lanes = laneOffsets(way.lanes, way.width, way.oneway, tags, forward);
      if (!lanes) continue;
      const suffix = way.oneway ? "" : forward ? ":forward" : ":backward";
      const turns = (tags[`turn:lanes${suffix}`] ?? "").split("|");
      const run = forward ? path : [...pairs(path)].reverse().flat();
      const length = pathLength(run);
      const [endX, endZ] = [run.at(-2)!, run.at(-1)!];
      const own = [...around(this.junctions, endX, endZ, 1)]
        .find((j) => j.node === (forward ? b : a))
        ?.approaches.find((o) => o.arm.edge.way.id === way.id);
      const end = length - (own?.line ?? 2);
      const at = (s: number, lane: number): Station => {
        const p = stationAt(run, s);
        const [x, z] = beside(p, lanes[lane]!);
        return { ...p, x, z };
      };
      if (turns.length === lanes.length)
        turns.forEach((turn, lane) => {
          const kind = ARROWS[turn];
          if (!kind) return;
          for (let s = end - 4.5; s > 3; s -= 24) this.symbol(kind, at(s, lane));
        });
      const buses = way.bus?.[forward ? 0 : 1] ?? 0;
      for (let lane = lanes.length - buses; lane < lanes.length; lane++)
        for (let s = Math.min(end - 11, length / 2 + BUS_EVERY / 2); s > 3; s -= BUS_EVERY)
          this.symbol("bus", at(s, lane));
      if (!buses) continue;
      const width = way.width / way.lanes;
      const edge: Ring = [];
      for (let s = 2; s < end - 1; s += 2)
        edge.push(...beside(stationAt(run, s), lanes[lanes.length - buses]! - width / 2));
      if (edge.length >= 4) this.line({ kind: "solid", path: edge, width: LINE.bus });
    }
  }

  private shared({ way, tags, path }: Edge): void {
    if (![tags["cycleway:right"], tags["cycleway:both"], tags.cycleway].includes("shared_lane")) return;
    const lanes = laneOffsets(way.lanes, way.width, way.oneway, tags, true);
    if (!lanes) return;
    const length = pathLength(path);
    for (let s = Math.min(8, length / 2); s < length - 4; s += SHARED_EVERY) {
      const p = stationAt(path, s);
      const [x, z] = beside(p, lanes.at(-1)!);
      this.symbol("shared", { ...p, x, z });
    }
  }

  private reserved({ reserve: r, station, side, kerb, depth }: Strip): void {
    const at = (along: number, fromKerb: number): [number, number] => beside(station, side * (kerb - fromKerb), along);
    const half = r.length / 2;
    if (r.kind === "driveway") {
      this.line({ kind: "solid", path: [...at(-half, 0.12), ...at(half, 0.12)], width: LINE.edge, colour: "yellow" });
      return;
    }
    if (r.kind === "raised" || r.kind === "cushion") return;
    if (r.kind === "bus") {
      const path: Ring = [];
      const teeth = Math.max(4, 2 * Math.round(r.length / 4));
      for (let i = 0; i <= teeth; i++) path.push(...at(-half + (r.length * i) / teeth, i % 2 ? 1.5 : 0.35));
      this.line({ kind: "solid", path, width: LINE.zigzag, colour: "yellow" });
      const [x, z] = at(0, 2.9);
      if (kerb > 3.6) this.symbol("bus", { ...station, x, z }, "yellow");
      return;
    }
    const colour: PaintColour =
      r.kind === "blue" || r.kind === "disabled"
        ? "blue"
        : r.kind === "loading" || r.kind === "dropoff"
          ? "yellow"
          : "white";
    if (!depth) {
      this.line({ kind: "solid", path: [...at(-half, 0.12), ...at(half, 0.12)], width: LINE.edge, colour });
      return;
    }
    const outer: Ring = [];
    const steps = Math.max(1, Math.round(r.length / 5));
    for (let i = 0; i <= steps; i++) outer.push(...at(-half + (r.length * i) / steps, depth));
    this.line({ kind: "solid", path: outer, width: LINE.bay, colour });
    // A loading bay is one long box; the others have a line between two cars.
    const boxes =
      r.kind === "loading" || r.kind === "dropoff" || r.kind === "ambulance"
        ? 1
        : Math.max(1, Math.min(r.places, Math.floor(r.length / (r.angled ? 0.9 : 4))));
    for (let i = 0; i <= boxes; i++) {
      const s = -half + (r.length * i) / boxes;
      this.line({ kind: "solid", path: [...at(s, depth), ...at(s, 0.15)], width: LINE.bay, colour });
    }
    if (r.kind === "loading")
      for (const flip of [0, 1])
        this.line({
          kind: "solid",
          path: [...at(-half, flip ? depth : 0.15), ...at(half, flip ? 0.15 : depth)],
          width: LINE.bay,
          colour,
        });
    const kind: SymbolKind | null =
      r.kind === "disabled" ? "disabled" : r.kind === "taxi" ? "taxi" : r.kind === "motorbike" ? "motorbike" : null;
    if (!kind) return;
    for (let i = 0; i < Math.min(boxes, kind === "motorbike" ? 1 : 8); i++) {
      const [x, z] = at(-half + (r.length * (i + 0.5)) / (kind === "motorbike" ? 1 : boxes), depth / 2);
      this.symbol(kind, { ...station, x, z }, kind === "disabled" ? "blue" : "white");
    }
  }

  private cycles({ from, to, width }: (typeof CYCLE_CROSSINGS)[number]): void {
    const length = Math.hypot(to[0] - from[0], to[1] - from[1]);
    const p: Station = { x: from[0], z: from[1], dx: (to[0] - from[0]) / length, dz: (to[1] - from[1]) / length };
    for (const side of [-1, 1]) {
      const along = (aside: number): Ring => [...beside(p, aside), ...beside(p, aside, length)];
      this.line({ kind: "solid", path: along((side * width) / 2), width: 1.2, colour: "red" });
      this.line({ kind: "dashed", path: along((side * width) / 2), width: 0.5, dash: [0.5, 0.5] });
    }
  }

  private island({ outline, bars }: (typeof ISLANDS)[number]): void {
    this.line({ kind: "solid", path: [...outline, outline[0]!].flat(), width: 0.15 });
    const turn = (bars * Math.PI) / 180;
    const [dx, dz] = [Math.sin(turn), -Math.cos(turn)];
    const across = outline.map(([x, z]) => x * -dz + z * dx);
    for (let o = Math.min(...across) + 0.6; o < Math.max(...across); o += 1.4) {
      // Where the line at this offset meets the outline.
      const cuts: number[] = [];
      outline.forEach(([ax, az], i) => {
        const [bx, bz] = outline[(i + 1) % outline.length]!;
        const [pa, pb] = [ax * -dz + az * dx - o, bx * -dz + bz * dx - o];
        if (pa > 0 === pb > 0) return;
        const t = pa / (pa - pb);
        cuts.push((ax + (bx - ax) * t) * dx + (az + (bz - az) * t) * dz);
      });
      cuts.sort((m, n) => m - n);
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        const point = (s: number): [number, number] => [dx * s - dz * o, dz * s + dx * o];
        if (cuts[k + 1]! - cuts[k]! > 0.7)
          this.line({
            kind: "solid",
            path: [...point(cuts[k]! + 0.25), ...point(cuts[k + 1]! - 0.25)],
            width: LINE.hatch,
          });
      }
    }
  }
}

const HOLDS: Reserve["kind"][] = [
  "bus",
  "raised",
  "cushion",
  "disabled",
  "ambulance",
  "taxi",
  "motorbike",
  "loading",
  "dropoff",
  "blue",
];
const weight = (r: Reserve): number => HOLDS.indexOf(r.kind);

const ARROWS: Record<string, SymbolKind | undefined> = {
  through: "through",
  left: "left",
  right: "right",
  "left;through": "left|through",
  "through;left": "left|through",
  "through;right": "through|right",
  "right;through": "through|right",
  "left;right": "left|right",
  merge_to_right: "merge_right",
  merge_to_left: "merge_left",
};

const pairs = (path: Ring): [x: number, z: number][] =>
  path.flatMap((v, i): [number, number][] => (i % 2 ? [] : [[v, path[i + 1]!]]));

/** Whether a point lies on a zebra or within `margin` of it. */
export function within(c: Crossing, x: number, z: number, margin: number): boolean {
  const [ax, az] = [-Math.sin(c.heading), -Math.cos(c.heading)];
  const [dx, dz] = [x - c.x, z - c.z];
  return Math.abs(dx * ax + dz * az) < c.length / 2 + margin && Math.abs(dx * -az + dz * ax) < c.width / 2 + margin;
}

function inStrip(s: Strip, x: number, z: number): boolean {
  const [dx, dz] = [x - s.station.x, z - s.station.z];
  const along = Math.abs(dx * s.station.dx + dz * s.station.dz);
  const aside = s.side * (dx * -s.station.dz + dz * s.station.dx);
  return along < s.reserve.length / 2 + 0.7 && aside > s.kerb - s.depth - 0.5 && aside < s.kerb + 0.5;
}

/** The parts of a path whose points pass a test, `step` metres apart. */
export function split(path: Ring, keep: (x: number, z: number) => boolean, step = 0.4): Ring[] {
  const out: Ring[] = [];
  let run: Ring = [];
  const flush = () => {
    if (run.length >= 4) out.push(run);
    run = [];
  };
  const points = pairs(path);
  points.forEach(([x, z], i) => {
    const next = points[i + 1];
    if (!next) return;
    const n = Math.max(1, Math.ceil(Math.hypot(next[0] - x, next[1] - z) / step));
    for (let k = 0; k <= n; k++) {
      const [px, pz] = [x + ((next[0] - x) * k) / n, z + ((next[1] - z) * k) / n];
      if (!keep(px, pz)) flush();
      else if (run.length < 4 || k === 0 || k === n) run.push(px, pz);
      else {
        // Straight on: the last point moves.
        const corner = run.length >= 4 && straight(run, px, pz);
        if (corner) run.splice(-2, 2, px, pz);
        else run.push(px, pz);
      }
    }
  });
  flush();
  return out;
}

function straight(run: Ring, x: number, z: number): boolean {
  const [ax, az, bx, bz] = run.slice(-4) as [number, number, number, number];
  return (
    Math.abs((bx - ax) * (z - az) - (bz - az) * (x - ax)) <
    1e-3 * Math.hypot(bx - ax, bz - az) * Math.hypot(x - ax, z - az) + 1e-9
  );
}

/** Offset to the right of the middle line of a two-way street at which the lanes of a driver begin. */
function dividerOf({ way, tags, path }: Edge, driver: Station): number {
  const p = project(path, driver.x, driver.z);
  const forward = p.station.dx * driver.dx + p.station.dz * driver.dz > 0;
  const own = laneOffsets(way.lanes, way.width, false, tags, forward);
  return own ? own[0]! - way.width / way.lanes / 2 + 0.1 : 0.1;
}

/** Middle of each lane of one direction, from its left to its right, as metres to the right of the middle of the road. */
export function laneOffsets(
  lanes: number,
  width: number,
  oneway: boolean,
  tags: Record<string, string>,
  forward: boolean,
): number[] | null {
  if (lanes < 1 || (tags.lanes && Number(tags.lanes) !== lanes)) return null;
  const each = width / lanes;
  const ahead = oneway ? lanes : Number(tags["lanes:forward"] ?? Math.floor(lanes / 2));
  const own = forward ? ahead : lanes - ahead;
  if (own < 1) return null;
  const edge = width / 2 - own * each;
  return Array.from({ length: own }, (_, k) => edge + (k + 0.5) * each);
}

/** Bus lanes of a way, by its tags. */
export function busLanes(lanes: number, oneway: boolean, tags: Record<string, string>): [number, number] | null {
  if (!tags.lanes || Number(tags.lanes) !== lanes) return null;
  const count = (key: string): number => {
    const own = (tags[key] ?? "").split("|");
    let n = 0;
    while (own.at(-1 - n) === "designated") n++;
    return n;
  };
  const both: [number, number] = oneway
    ? [count("psv:lanes"), 0]
    : [count("psv:lanes:forward"), count("psv:lanes:backward")];
  return both[0] || both[1] ? both : null;
}
