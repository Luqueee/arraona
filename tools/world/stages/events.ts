// Driving events: hand-picked waypoints turned into legal routes, smooth driving lines, gates and medal times.
// Input: streets, buildings, props and terrain of the cells they run through. Output: events.json of the map.
//   bun tools/world/stages/events.ts [--only=id,id]   the events that are not named then stay as they are in the published file
//   bun tools/world/stages/events.ts --check          lays nothing: proves the events that are there on the ground as it is now
//   bun tools/world/stages/events.ts --clear          takes away the furniture that stands in their gates
import { rename } from "node:fs/promises";
import {
  type BuildingsFile,
  cellAt,
  cellCentre,
  type CellId,
  type DrivingEvent,
  type EventsFile,
  type PropsFile,
  type Ring,
  type StreetsFile,
  readTerrain,
  sampleTerrain,
  type Terrain,
} from "@arraona/shared";
import { carriagewayOf } from "../lib/streets/features/decks";
import { segmentDistance } from "../lib/buildings/geom";
import { roadFields } from "../lib/events/field";
import { HARMLESS, MAX_GAP, placeGates, Surroundings } from "../lib/events/gates";
import { buildGraph, type Edge, follow } from "../lib/events/graph";
import { corners, driveTime, drivingLine, type Line, slice, toRing } from "../lib/events/line";
import { SPECS } from "../lib/events/specs";
import { checkEvent } from "../lib/events/validate";

const MAP = process.env.WORLD_FOLDER ?? "public/world";
const OUT = process.env.EVENTS_FILE ?? `${MAP}/events.json`;
const CENTRE: CellId[] = ["0_0"];
/** A gate needs 0.2 m free of the 0.3 m that a thing takes, and a hand more. */
const REACH = 0.55;
/** Only streets this close to the waypoints and the lines between them take part, metres. */
const CORRIDOR = 300;
/** The car waits this far behind the first line. */
const RUN_UP = 8;
const STOP_TIME = 4;
const MEDALS = { gold: 1.12, silver: 1.3, bronze: 1.6 };

const terrains = new Map<CellId, Terrain>();
const heightAt = (x: number, z: number): number => {
  const id = cellAt(x, z);
  const c = cellCentre(id);
  return sampleTerrain(terrains.get(id)!, x - c.x, z - c.z);
};

/** The streets, houses and things of some cells together, in map coordinates. Roads on bridges are roads. */
async function together(ids: CellId[]): Promise<{ streets: StreetsFile; buildings: BuildingsFile; props: PropsFile }> {
  const streets: StreetsFile = { surfaces: [], crossings: [], markings: [], ways: [], signals: [], parking: [] };
  const buildings: BuildingsFile = { parts: [] };
  const props: PropsFile = { trees: [], items: [] };
  for (const id of ids) {
    const c = cellCentre(id);
    const file = (name: string) => Bun.file(`${MAP}/cells/${id}/${name}`);
    const move = (r: Ring): Ring => r.map((v, i) => Math.round((v + (i % 2 ? c.z : c.x)) * 1000) / 1000);
    const place = <T extends { x: number; z: number }>(p: T): T => ({ ...p, x: p.x + c.x, z: p.z + c.z });
    const s: StreetsFile = await file("streets.json").json();
    const b: BuildingsFile = await file("buildings.json").json();
    const p: PropsFile = await file("props.json").json();
    terrains.set(id, readTerrain(await file("terrain.bin").arrayBuffer()));
    for (const { kind, material, ring, holes } of s.surfaces)
      if (kind === "road") streets.surfaces.push({ kind, material, ring: move(ring), holes: holes.map(move) });
    for (const deck of s.decks ?? [])
      if (!deck.foot)
        streets.surfaces.push({ kind: "road", material: "asphalt", ring: move(carriagewayOf(deck)), holes: [] });
    streets.ways.push(...s.ways.map((w) => ({ ...w, path: move(w.path) })));
    streets.parking.push(...s.parking.map(place));
    buildings.parts.push(...b.parts.map((part) => ({ ...part, ring: move(part.ring), holes: part.holes.map(move) })));
    props.trees.push(...p.trees.map(place));
    props.items.push(...p.items.map(place));
  }
  return { streets, buildings, props };
}

const asked =
  process.argv
    .find((a) => a.startsWith("--only="))
    ?.slice("--only=".length)
    .split(",") ?? [];
const unknown = asked.filter((id) => !SPECS.some((s) => s.id === id));
if (unknown.length) throw new Error(`No such events: ${unknown.join(", ")}`);
const kept: DrivingEvent[] = asked.length
  ? ((await Bun.file("public/world/events.json").json()) as EventsFile).events.filter((e) => !asked.includes(e.id))
  : [];

if (process.argv.includes("--clear")) {
  await clearGates();
  process.exit();
}
const given = process.argv.includes("--check") ? ((await Bun.file(OUT).json()) as EventsFile).events : null;

const errors: string[] = (given ?? [])
  .filter((e) => !SPECS.some((s) => s.id === e.id))
  .map((e) => `${e.id}: nobody knows where it runs`);
const events: DrivingEvent[] = [];
const routes: Edge[][] = [];
let ready: { key: string; around: Surroundings } | undefined;
for (const spec of SPECS) {
  if (asked.length && !asked.includes(spec.id)) continue;
  const event = given?.find((e) => e.id === spec.id);
  if (given && !event) continue;
  const cells = spec.cells ?? CENTRE;
  if (ready?.key !== cells.join()) {
    const { streets, buildings, props } = await together(cells);
    ready = { key: cells.join(), around: new Surroundings(streets, buildings, props, roadFields(streets)) };
  }
  const surroundings = ready.around;
  const { streets, fields } = surroundings;
  const closed = spec.kind === "circuit";
  if (event) {
    errors.push(
      ...checkEvent(event, lineOf(event.path, closed), streets, surroundings, spec.spread ?? MAX_GAP).map(
        (e) => `${spec.id}: ${e}`,
      ),
    );
    continue;
  }
  const legs = spec.via.map((a, i) => [a, spec.via[i + 1] ?? (closed ? spec.via[0]! : a)] as const);
  const near = (w: StreetsFile["ways"][number]) =>
    w.path.some(
      (x, i) =>
        i % 2 === 0 && legs.some(([a, b]) => segmentDistance(x, w.path[i + 1]!, a[0], a[1], b[0], b[1]) < CORRIDOR),
    );
  const loaded = (x: number, z: number) =>
    [-3, 3].every((d) => cells.includes(cellAt(x + d, z)) && cells.includes(cellAt(x, z + d)));
  const graph = buildGraph(streets.ways.filter(near), fields, loaded);
  const edges = follow(graph, spec.via, closed);
  const line = drivingLine(edges, closed, fields);
  const spread = spec.spread ?? MAX_GAP;
  const placed = placeGates(line, spec.kind, spec.via, RUN_UP, surroundings, spread);
  if ("problem" in placed) {
    errors.push(`${spec.id}: ${placed.problem}`);
    continue;
  }
  const path = slice(line, placed.first, placed.last);
  const time = driveTime(path, spec.laps, RUN_UP);
  const extra = spec.kind === "delivery" ? STOP_TIME * placed.checkpoints.length : 0;
  const medal = (factor: number) => Math.round((time * factor + extra) * 10) / 10;
  const lap = lengthOf(path);
  const laid: DrivingEvent = {
    id: spec.id,
    kind: spec.kind,
    name: spec.name,
    laps: spec.laps,
    start: placed.start,
    checkpoints: placed.checkpoints,
    path: toRing(path, 2),
    length: Math.round(lap * spec.laps + RUN_UP),
    medals: { gold: medal(MEDALS.gold), silver: medal(MEDALS.silver), bronze: medal(MEDALS.bronze) },
  };
  for (const street of spec.passes)
    if (!edges.some((e) => e.way.name === street)) errors.push(`${spec.id}: does not pass ${street}`);
  errors.push(...checkEvent(laid, path, streets, surroundings, spread).map((e) => `${spec.id}: ${e}`));
  events.push(laid);
  routes.push(edges);
  report(laid, path, edges, lap);
}
if (!given) overlaps();

if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
if (given) {
  console.log(`${given.length} events run on the ground as it is`);
  process.exit();
}
const file: EventsFile = { events: [...kept, ...events] };
await Bun.write(`${OUT}.tmp`, JSON.stringify(file));
await rename(`${OUT}.tmp`, OUT);
console.log(`${OUT}: ${(Bun.file(OUT).size / 1024).toFixed(0)} KB`);

/** Signs and furniture are placed anew in every build and know nothing of the gates, which stay where they are. */
async function clearGates(): Promise<void> {
  const gates = ((await Bun.file(OUT).json()) as EventsFile).events.flatMap((e) =>
    e.checkpoints.map((c, k) => ({ ...c, name: `${e.id}, gate ${k}` })),
  );
  for (const id of new Set(gates.map((g) => cellAt(g.x, g.z)))) {
    const c = cellCentre(id);
    const file = `${MAP}/cells/${id}/props.json`;
    const props = (await Bun.file(file).json()) as PropsFile;
    const blocked = (item: PropsFile["items"][number]) =>
      gates.find((g) => {
        const half = g.width / 2 + 0.2;
        const [rx, rz] = [Math.cos(g.heading) * half, -Math.sin(g.heading) * half];
        return (
          item.type !== "bus_shelter" &&
          !HARMLESS[item.type] &&
          segmentDistance(item.x + c.x, item.z + c.z, g.x + rx, g.z + rz, g.x - rx, g.z - rz) < REACH
        );
      });
    const items = props.items.filter((item) => {
      const gate = blocked(item);
      if (gate)
        console.log(
          `${item.type} at ${(item.x + c.x).toFixed(1)}, ${(item.z + c.z).toFixed(1)} taken out of ${gate.name}`,
        );
      return !gate;
    });
    if (items.length < props.items.length) await Bun.write(file, JSON.stringify({ ...props, items }));
  }
}

/** The line of an event that is laid already, from its points. */
function lineOf(path: Ring, closed: boolean): Line {
  const n = path.length / 2;
  const x = Float64Array.from({ length: n }, (_, i) => path[2 * i]!);
  const z = Float64Array.from({ length: n }, (_, i) => path[2 * i + 1]!);
  const curvature = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    if (!closed && (i < 2 || i > n - 3)) continue;
    const [a, b] = [(i - 2 + n) % n, (i + 2) % n];
    const [ux, uz, vx, vz] = [x[i]! - x[a]!, z[i]! - z[a]!, x[b]! - x[i]!, z[b]! - z[i]!];
    const size = Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(ux + vx, uz + vz);
    curvature[i] = (-2 * (ux * vz - uz * vx)) / size;
  }
  return { x, z, curvature, closed, edges: [] };
}

function lengthOf(line: Line): number {
  let total = 0;
  const n = line.x.length;
  for (let i = 1; i < (line.closed ? n + 1 : n); i++)
    total += Math.hypot(line.x[i % n]! - line.x[i - 1]!, line.z[i % n]! - line.z[i - 1]!);
  return total;
}

function report(event: DrivingEvent, path: Line, edges: Edge[], lap: number) {
  const bends = corners(path);
  let climb = 0;
  let low = Infinity;
  let high = -Infinity;
  let reference = heightAt(path.x[0]!, path.z[0]!);
  for (let i = 0; i < path.x.length; i++) {
    const y = heightAt(path.x[i]!, path.z[i]!);
    low = Math.min(low, y);
    high = Math.max(high, y);
    // Half a metre of hysteresis keeps road crowns out of the sum.
    if (y > reference + 0.5) climb += y - reference;
    if (Math.abs(y - reference) > 0.5) reference = y;
  }
  const names: string[] = [];
  for (const e of edges) if (names[names.length - 1] !== e.way.name) names.push(e.way.name);
  const tightest = bends.reduce((r, b) => Math.min(r, b.radius), Infinity);
  const { gold, silver, bronze } = event.medals;
  console.log(
    `${event.id} (${event.kind}) "${event.name}"\n  ${lap.toFixed(0)} m x ${event.laps}, total ${event.length} m, ${bends.length} corners, ` +
      `tightest ${tightest.toFixed(1)} m, climb ${climb.toFixed(1)} m per lap (${(high - low).toFixed(1)} m range), ${event.checkpoints.length} gates\n` +
      `  gold ${gold} s, silver ${silver} s, bronze ${bronze} s\n  ${names.join(" > ")}`,
  );
}

function overlaps() {
  const lines: string[] = [];
  routes.forEach((a, i) =>
    routes.slice(i + 1).forEach((b, k) => {
      const ids = new Set(b.flatMap((e) => (e.twin ? [e.id, e.twin.id] : [e.id])));
      const shared = a.reduce((l, e) => l + (ids.has(e.id) ? e.length : 0), 0);
      if (shared > 60) lines.push(`${events[i]!.id} and ${events[i + 1 + k]!.id} share ${shared.toFixed(0)} m`);
    }),
  );
  console.log(lines.join("\n") || "no shared stretches");
}
