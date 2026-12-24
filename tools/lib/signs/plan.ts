import { cellAt, HALF, type Turn } from "../../../app/game/contracts";
import { PLATES, PLATES_PER_POST } from "../../../app/game/signs/plates";
import { type Approach, driverAt, type Junction, rankOf, type Rule, type Source, zebrasOn } from "./approaches";
import type { CityData, Reserve } from "./city";
import type { Seen } from "./evidence";
import {
  type Arm,
  around,
  beside,
  type City,
  isPedestrian,
  kerbAt,
  keyOf,
  moved,
  mouthOf,
  pathLength,
  project,
  type Projection,
  type Station,
  stationAt,
  turnedBack,
} from "./map";
import { PANEL_POSTS } from "./surveyed";

/** A pole still to be placed: tools/props.ts looks for the exact spot beside this place of the street. */
export interface Planned {
  /** On the middle line of the street, looking the way of those who read it. Map coordinates. */
  x: number;
  z: number;
  dx: number;
  dz: number;
  /** Kerb it stands at, seen by them. */
  side: 1 | -1;
  plates: string[];
  source: Source;
  /** Flat on the wall behind this point instead of on a pole. */
  wall?: true;
}

export interface Relation {
  restriction: string;
  from: number;
  to: number;
  x: number;
  z: number;
}

const RELIABLE: Source[] = ["photo", "osm", "city", "rule"];
/** Order on a pole, from the top down; what is not here goes last. */
const ORDER = [
  /^panel/,
  /^R-2$/,
  /^R-1$/,
  /^R-(10|5|6|203)/,
  /^P-/,
  /^S-(2|3)/,
  /^R-30[234]/,
  /^R-4/,
  /^R-301/,
  /^S-1[13]$/,
  /^R-30[78]/,
  /^S-/,
  /^\+/,
];
const orderOf = (code: string): number => {
  const i = ORDER.findIndex((re) => re.test(code));
  return i < 0 ? ORDER.length : i;
};
/** Plates that say something about the junction ahead. */
const AHEAD = /^(R-1$|R-2$|R-30[234]|R-40|P-3)/;
/** A photographed plate this far from the place it could be for is for something else, metres. */
const REACH = 15;
/** One pole takes what would otherwise stand this close together, metres. */
const SHARED = 2.5;

const radians = (degrees: number): number => (degrees * Math.PI) / 180;

/** Direction of travel of a way in, close to the junction, and of a way out. */
const inwards = (a: Arm): Station => turnedBack(stationAt(a.path, Math.min(9, a.length)));
const outwards = (a: Arm): Station => stationAt(a.path, Math.min(9, a.length));
/** Radians to the right that one turns from one street into another. */
export function turnBetween(from: Arm, to: Arm): number {
  const [t, o] = [inwards(from), outwards(to)];
  return Math.atan2(o.dx * -t.dz + o.dz * t.dx, o.dx * t.dx + o.dz * t.dz);
}
type Way = "through" | "left" | "right" | "back";
export function wayOf(angle: number): Way {
  if (Math.abs(angle) < 0.62) return "through";
  if (Math.abs(angle) > 2.75) return "back";
  return angle > 0 ? "right" : "left";
}
/** What each plate leaves open. */
const OPEN: Record<string, Way[]> = {
  "R-302": ["through", "left", "back"],
  "R-303": ["through", "right"],
  "R-304": ["through", "left", "right"],
  "R-400a": ["right"],
  "R-400b": ["left"],
  "R-400c": ["through"],
  "R-403a": ["through", "right"],
  "R-403b": ["through", "left"],
};

export class Plan {
  readonly posts: Planned[] = [];
  readonly turns: Turn[] = [];
  readonly notes: string[] = [];
  /** Plates of each approach, with the best source of each. */
  private readonly ahead = new Map<Approach, Map<string, Source>>();

  constructor(
    private readonly city: City,
    private readonly junctions: Junction[],
  ) {}

  /** Everything, in the order in which the sources are trusted. */
  make(
    seen: Seen[],
    relations: Relation[],
    data: CityData,
    stops: { x: number; z: number; kind: Rule }[],
    buses: { x: number; z: number }[],
  ): void {
    this.mappedRules(stops);
    this.photographs(seen);
    this.relations(relations);
    this.rules();
    this.ahead.forEach((plates, a) => {
      const codes = [...plates.keys()];
      const source = RELIABLE.find((s) => [...plates.values()].includes(s))!;
      this.put(driverAt(a), 1, codes, source);
    });
    this.noEntries();
    this.limits();
    this.deadEnds();
    this.pedestrianStreets();
    for (const r of data.reserves) this.reserve(r);
    for (const b of buses) this.busStop(b);
    for (const { x, z, bearing, panel } of PANEL_POSTS)
      this.free({
        code: panel,
        x,
        z,
        fx: Math.sin(radians(bearing)),
        fz: -Math.cos(radians(bearing)),
        last: "",
        images: 0,
      });
  }

  private note(a: Approach, code: string, source: Source): void {
    const plates = this.ahead.get(a) ?? new Map<string, Source>();
    this.ahead.set(a, plates);
    const known = plates.get(code);
    if (!known || RELIABLE.indexOf(source) < RELIABLE.indexOf(known)) plates.set(code, source);
  }

  private put(p: Station, side: 1 | -1, codes: string[], source: Source, wall?: true): void {
    const plates = [...new Set(codes)].sort((a, b) => orderOf(a) - orderOf(b));
    const [x, z] = [Math.round(p.x * 100) / 100, Math.round(p.z * 100) / 100];
    if (!wall) {
      const near = this.posts.find(
        (o) =>
          !o.wall &&
          o.side === side &&
          Math.hypot(o.x - x, o.z - z) < SHARED &&
          o.dx * p.dx + o.dz * p.dz > 0.9 &&
          new Set([...o.plates, ...plates]).size <= PLATES_PER_POST,
      );
      // A plate and what is written under it stay together, so only simple ones share a pole.
      if (near && ![...near.plates, ...plates].some((c) => /^(\+|panel|S-17|S-19|chevron|R-101)/.test(c))) {
        near.plates = [...new Set([...near.plates, ...plates])].sort((a, b) => orderOf(a) - orderOf(b));
        if (RELIABLE.indexOf(source) < RELIABLE.indexOf(near.source)) near.source = source;
        return;
      }
    }
    for (let i = 0; i < plates.length; i += PLATES_PER_POST)
      this.posts.push({
        x,
        z,
        dx: p.dx,
        dz: p.dz,
        side,
        plates: plates.slice(i, i + PLATES_PER_POST),
        source,
        ...(wall && { wall }),
      });
  }

  /** Stops and give ways of OpenStreetMap. */
  private mappedRules(stops: { x: number; z: number; kind: Rule }[]): void {
    for (const s of stops) {
      let best: { a: Approach; d: number } | null = null;
      for (const j of around(this.junctions, s.x, s.z, 45))
        for (const a of j.approaches) {
          if (a.inner) continue;
          const p = project(a.arm.path, s.x, s.z);
          const d = p.d + Math.abs(p.s - a.line) * 0.3;
          if (p.d < 5 && p.s < a.line + 16 && (!best || d < best.d)) best = { a, d };
        }
      if (!best || best.a.signal) continue;
      best.a.rule = { kind: s.kind, source: "osm" };
      this.note(best.a, s.kind === "stop" ? "R-2" : "R-1", "osm");
    }
  }

  private photographs(seen: Seen[]): void {
    let lost = 0;
    for (const s of seen) {
      if (!AHEAD.test(s.code)) {
        if (!this.free(s)) lost++;
        continue;
      }
      let best: { a: Approach; score: number } | null = null;
      for (const j of around(this.junctions, s.x, s.z, 45)) {
        for (const a of j.approaches) {
          if (a.inner) continue;
          const p = project(a.arm.path, s.x, s.z);
          const towards = turnedBack(stationAt(a.arm.path, Math.min(a.arm.length, Math.max(a.line, p.s))));
          const against = -(towards.dx * s.fx + towards.dz * s.fz);
          if (against < 0.64 || p.d > REACH || p.s > a.line + 26) continue;
          const score = p.d + Math.max(0, p.s - a.line) * 0.25 + (1 - against) * 14 + (p.side > 0 ? 0 : 1);
          if (!best || score < best.score) best = { a, score };
        }
      }
      if (!best) {
        lost++;
        continue;
      }
      const { a } = best;
      if (s.code === "R-1" || s.code === "R-2") {
        // Both hang under some lights, for when these are out.
        if (!a.signal && a.rule?.source !== "photo")
          a.rule = { kind: s.code === "R-2" ? "stop" : "yield", source: "photo" };
        const plates = this.ahead.get(a);
        if (plates?.has(s.code === "R-2" ? "R-1" : "R-2")) {
          if (plates.get(s.code === "R-2" ? "R-1" : "R-2") === "photo") continue;
          plates.delete(s.code === "R-2" ? "R-1" : "R-2");
        }
      }
      if (OPEN[s.code] && !this.allow(a, s.code)) continue;
      this.note(a, s.code, "photo");
    }
    this.notes.push(`${seen.length} plates photographed, ${lost} of them not next to any street that could read them`);
  }

  /** Turns a plate into rules for the traffic. False when it would leave no way on: then it is for something else. */
  private allow(a: Approach, code: string): boolean {
    const j = this.junctions.find((o) => o.approaches.includes(a))!;
    const exits = j.arms.filter((o) => o.leaves && o !== a.arm).map((o) => ({ o, way: wayOf(turnBetween(a.arm, o)) }));
    const open = exits.filter((e) => OPEN[code]!.includes(e.way));
    if (!open.length) return false;
    for (const { o, way } of exits) if (!OPEN[code]!.includes(way)) this.forbid(j, a.arm, o);
    return true;
  }

  private forbid(j: Junction, from: Arm, to: Arm): void {
    const [f, t] = [from.edge.way.id, to.edge.way.id];
    // Two arms of one way cannot be told apart by its id: then only the plate says it.
    if (f === t || !this.unique(j, f, t)) return;
    if (!this.turns.some((o) => o.from === f && o.to === t && o.x === j.x && o.z === j.z))
      this.turns.push({ from: f, to: t, x: j.x, z: j.z });
  }

  private unique(j: Junction, from: number, to: number): boolean {
    const ways = (id: number, able: (a: Arm) => boolean) =>
      j.arms.filter((a) => a.edge.way.id === id && able(a)).length;
    return ways(from, (a) => a.arrives) === 1 && ways(to, (a) => a.leaves) <= 1;
  }

  /** Prohibited and obligatory turns of OpenStreetMap. */
  private relations(list: Relation[]): void {
    for (const r of list) {
      const j = this.junctions.reduce<Junction | null>((m, o) => {
        const d = Math.hypot(o.x - r.x, o.z - r.z);
        const has = (id: number) => o.arms.some((a) => a.edge.way.id === id);
        return d < 14 && has(r.from) && has(r.to) && (!m || d < Math.hypot(m.x - r.x, m.z - r.z)) ? o : m;
      }, null);
      const a = j?.approaches.find((o) => o.arm.edge.way.id === r.from);
      const to = j?.arms.find((o) => o.edge.way.id === r.to);
      if (!j || !a || !to) {
        this.notes.push(
          `turn ${r.restriction} from ${r.from} to ${r.to} at ${r.x.toFixed(0)}, ${r.z.toFixed(0)}: no such junction in the streets`,
        );
        continue;
      }
      const only = r.restriction.startsWith("only");
      if (
        this.unique(j, r.from, r.to) &&
        !this.turns.some((t) => t.from === r.from && t.to === r.to && t.x === j.x && t.z === j.z)
      )
        this.turns.push({ from: r.from, to: r.to, x: j.x, z: j.z, ...(only && { only: true as const }) });
      if (!to.leaves) continue;
      const way = wayOf(turnBetween(a.arm, to));
      const code = only
        ? { through: "R-400c", left: "R-400b", right: "R-400a", back: null }[way]
        : { through: null, left: "R-303", right: "R-302", back: "R-304" }[way];
      const plates = this.ahead.get(a);
      // An arrow that is there already says the same.
      if (code && ![...(plates?.keys() ?? [])].some((c) => OPEN[c] && !OPEN[c]!.includes(way)))
        this.note(a, code, "osm");
    }
  }

  /** Who gives way where nothing says so: the lesser street to the main one, and everybody to a roundabout. */
  private rules(): void {
    for (const j of this.junctions) {
      if (j.approaches.some((a) => a.signal)) continue;
      const main = Math.max(...j.arms.map(rankOf));
      const through = j.arms.filter((a) => rankOf(a) === main);
      for (const a of j.approaches) {
        if (a.inner) continue;
        if (j.round) {
          if (!a.rule) a.rule = { kind: "yield", source: "rule" };
          this.note(a, a.rule.kind === "stop" ? "R-2" : "R-1", a.rule.source);
          this.note(a, "R-402", "rule");
          continue;
        }
        if (a.rule || main < 3 || rankOf(a.arm) >= main || through.length < 2) continue;
        const p = driverAt(a, a.mouth);
        const [left, right] = [kerbAt(this.city, p, -1) ?? 3, kerbAt(this.city, p, 1) ?? 3];
        // Behind a corner nobody sees who comes: there the rules ask for a stop.
        const blind = [beside(p, -left - 3.5), beside(p, right + 3.5)].some(([x, z]) => this.city.groundAt(x, z) === 0);
        a.rule = { kind: blind ? "stop" : "yield", source: "rule" };
        this.note(a, blind ? "R-2" : "R-1", "rule");
      }
      const arriving = j.approaches.filter((a) => !a.inner);
      if (j.round || arriving.length < 2 || !arriving.every((a) => a.rule)) continue;
      // Somebody has to go first: the best street, or the plate known least.
      const first = arriving.toSorted(
        (a, b) => rankOf(b.arm) - rankOf(a.arm) || RELIABLE.indexOf(b.rule!.source) - RELIABLE.indexOf(a.rule!.source),
      )[0]!;
      first.rule = null;
      this.ahead.get(first)?.delete("R-1");
      this.ahead.get(first)?.delete("R-2");
      if (!this.ahead.get(first)?.size) this.ahead.delete(first);
      this.notes.push(
        `${first.arm.edge.way.name} at ${j.x.toFixed(0)}, ${j.z.toFixed(0)}: everybody gave way, so it goes first`,
      );
    }
  }

  /** At the end of every one-way street, for those who would drive into it. */
  private noEntries(): void {
    for (const j of this.junctions)
      for (const arm of j.arms) {
        if (arm.leaves || arm.edge.way.roundabout || arm.length < 26 || /_link$/.test(arm.edge.way.highway)) continue;
        const wrong = outwards(arm);
        // Somebody has to come from where one can turn in: not along the twin carriageway, nor from the street itself.
        const comes = j.arms.some((o) => o !== arm && o.arrives && Math.abs(turnBetween(o, arm)) < 2.4);
        if (!comes) continue;
        const s = Math.min(mouthOf(this.city, arm) + 0.8, arm.length - 2);
        const p = stationAt(arm.path, s);
        if (p.dx * wrong.dx + p.dz * wrong.dz < 0.5) continue;
        const contraflow = arm.edge.tags["oneway:psv"] === "no" || arm.edge.tags["oneway:bus"] === "no";
        this.put(p, 1, contraflow ? ["R-101", "+bus"] : ["R-101"], "osm");
      }
  }

  private limits(): void {
    for (const j of this.junctions)
      for (const arm of j.arms) {
        const { way } = arm.edge;
        if (way.roundabout || arm.length < 32) continue;
        const living = way.highway === "living_street";
        const before = j.arms.filter((o) => o !== arm && o.arrives && !o.edge.way.roundabout);
        const s = Math.min(mouthOf(this.city, arm) + 4, arm.length / 2);
        if (arm.leaves && before.length) {
          const fastest = Math.max(...before.map((o) => o.edge.way.maxspeed));
          const same = before.some((o) => o.edge.way.maxspeed === way.maxspeed);
          const p = stationAt(arm.path, s);
          if (living && before.some((o) => o.edge.way.highway !== "living_street")) this.put(p, 1, ["S-28"], "osm");
          else if (way.maxspeed >= 40 && !same && PLATES[`R-301-${way.maxspeed}`])
            this.put(p, 1, [`R-301-${way.maxspeed}`], "osm");
          else if (way.maxspeed === 30 && fastest >= 40) this.put(p, 1, ["S-30"], "osm");
          else if (way.maxspeed === 20 && !living && !same) this.put(p, 1, ["R-301-20"], "osm");
        }
        if (
          living &&
          arm.arrives &&
          j.arms.some((o) => o.leaves && o !== arm && o.edge.way.highway !== "living_street")
        )
          this.put(turnedBack(stationAt(arm.path, s)), 1, ["S-29"], "osm");
      }
  }

  private deadEnds(): void {
    for (const j of this.junctions)
      for (const arm of j.arms) {
        const far = this.city.at.get(arm.far)!;
        const cell = cellAt(far.x, far.z);
        const edge = Math.min(...[far.x, far.z].map((v) => Math.abs(Math.abs(v - 1000 * Math.round(v / 1000)) - HALF)));
        if (!arm.leaves || !arm.arrives || far.edges.length !== 1 || arm.length < 25) continue;
        // Streets that the end of the map cuts go on in reality.
        if (!this.city.ids.includes(cell) || edge < 3) continue;
        this.put(stationAt(arm.path, Math.min(mouthOf(this.city, arm) + 2, arm.length / 2)), 1, ["S-15a"], "osm");
      }
  }

  /** Streets for people that begin at one for cars. */
  private pedestrianStreets(): void {
    const done = new Set<string>();
    for (const [id, file] of this.city.files) {
      const [x, z] = id.split("_").map((v) => Number(v) * 1000) as [number, number];
      for (const way of file.ways) {
        if (way.highway !== "pedestrian" || !way.name || way.width < 3) continue;
        const path = moved(way.path, x, z);
        if (pathLength(path) < 15) continue;
        const reversed: number[] = [];
        for (let i = path.length - 2; i >= 0; i -= 2) reversed.push(path[i]!, path[i + 1]!);
        for (const line of [path, reversed]) {
          const key = keyOf(line[0]!, line[1]!);
          const node = this.city.at.get(key);
          if (!node || done.has(`${key} ${way.name}`)) continue;
          done.add(`${key} ${way.name}`);
          for (let s = 1; s < 16; s += 0.5) {
            const p = stationAt(line, s);
            if (!isPedestrian(this.city.groundAt(p.x, p.z))) continue;
            // There is no kerb: the pole stands at the side, `side` 1 with the offset already in the place.
            const [px, pz] = beside(p, Math.max(0.5, Math.min(2.6, way.width / 2 - 1.2)), 0.6);
            this.put({ ...p, x: px, z: pz }, 1, ["R-100", "+veins"], "osm");
            break;
          }
        }
      }
    }
  }

  /** A plate for whoever drives past it, at the kerb where it was seen. */
  private free(s: Seen): boolean {
    let best: { p: Projection; way: Station; score: number } | null = null;
    for (const edge of this.city.near(s.x, s.z, REACH)) {
      const p = project(edge.path, s.x, s.z);
      if (p.d > REACH) continue;
      // A no entry is for those who would come against the traffic: anywhere else it has been taken away since.
      const readers =
        s.code !== "R-101"
          ? [p.station, turnedBack(p.station)].slice(0, edge.way.oneway ? 1 : 2)
          : edge.way.oneway
            ? [turnedBack(p.station)]
            : [];
      for (const way of readers) {
        const against = -(way.dx * s.fx + way.dz * s.fz);
        const score = p.d + (1 - against) * 14;
        if (against > 0.6 && (!best || score < best.score)) best = { p, way, score };
      }
    }
    if (!best) return false;
    const side = best.way === best.p.station ? best.p.side : -best.p.side;
    // The left kerb is certain only when the plate is well past the middle of the street.
    this.put(best.way, side < -2.2 ? -1 : 1, s.code === "R-203" ? ["R-203", "+bus"] : [s.code], "photo");
    return true;
  }

  private reserve(r: Reserve): void {
    const place = reservePlace(this.city, r);
    if (!place) return;
    const { station, side } = place;
    const start = (back: number): Station => {
      const [x, z] = beside(station, 0, -back);
      return { ...station, x, z };
    };
    const plates: Partial<Record<Reserve["kind"], string[]>> = {
      loading: ["R-308", "+cyd", "+grua"],
      disabled: ["S-17-pmr"],
      blue: ["S-17-blava"],
      motorbike: ["S-17-moto"],
      taxi: ["S-17-taxi"],
      ambulance: ["R-308", "+ambulancia"],
      driveway: ["gual"],
    };
    if (r.kind === "raised" || r.kind === "cushion") {
      const edge = [...this.city.near(station.x, station.z, 1)].find(
        (e) => project(e.path, station.x, station.z).d < 0.5,
      );
      const zebra =
        edge &&
        zebrasOn(this.city, edge.path, Infinity).find((c) => Math.hypot(c.crossing.x - r.x, c.crossing.z - r.z) < 9);
      const codes = r.kind === "raised" ? ["P-15a", "S-13"] : ["P-15a"];
      const back = zebra ? zebra.crossing.width / 2 + 1.5 : 3;
      const at = zebra ? { ...station, x: zebra.crossing.x, z: zebra.crossing.z } : station;
      for (const way of edge?.way.oneway ? [at] : [at, turnedBack(at)]) {
        const [x, z] = beside(way, 0, -back);
        this.put({ ...way, x, z }, 1, codes, "city");
      }
      return;
    }
    const codes = plates[r.kind];
    if (!codes) return;
    if (r.kind === "driveway") this.put(station, side, codes, "city", true);
    else this.put(start(r.length / 2), side, codes, "city");
  }

  private busStop(b: { x: number; z: number }): void {
    let best: { d: number; p: Projection; oneway: boolean } | null = null;
    for (const edge of this.city.near(b.x, b.z, 12)) {
      const p = project(edge.path, b.x, b.z);
      if (p.d < 12 && (!best || p.d < best.d)) best = { d: p.d, p, oneway: edge.way.oneway };
    }
    if (!best) return;
    // Buses open their doors on the right.
    const way = best.oneway || best.p.side >= 0 ? best.p.station : turnedBack(best.p.station);
    // The map and the city's list may both have it, or two lines share it.
    if (
      this.posts.some(
        (o) =>
          o.plates.includes("S-19") && Math.hypot(o.x - way.x, o.z - way.z) < 12 && o.dx * way.dx + o.dz * way.dz > 0.7,
      )
    )
      return;
    this.put(way, best.oneway && best.p.side < 0 ? -1 : 1, ["S-19"], "osm");
  }
}

/** Where along the street a reserved bay lies: its middle, looking the way of the traffic beside it, and the kerb. */
export function reservePlace(city: City, r: Reserve): { station: Station; side: 1 | -1; kerb: number } | null {
  let best: { d: number; p: Projection; oneway: boolean } | null = null;
  for (const edge of city.near(r.x, r.z, 13)) {
    const p = project(edge.path, r.x, r.z);
    if (p.d < 13 && (!best || p.d < best.d)) best = { d: p.d, p, oneway: edge.way.oneway };
  }
  if (!best) return null;
  const left = best.p.side < 0;
  const station = left && !best.oneway ? turnedBack(best.p.station) : best.p.station;
  const side = left && best.oneway ? -1 : 1;
  const kerb = kerbAt(city, station, side);
  return kerb === null ? null : { station, side, kerb };
}
