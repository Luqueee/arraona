// Signs and paint of the whole map: lights, stops and give ways, prohibited turns, bus lanes, arrows, reserved bays, and
// zebras as wide as they are. Runs after tools/world/stages/geometry/join.ts and completes each cell's streets.json; what stands on a pole goes
// to <map>/signs/<cell>.json, where tools/world/stages/props.ts finds it a place on the pavement. `bun tools/world/stages/signs.ts`
//
// Real things come from OpenStreetMap, the city's inventories, the photographs of Mapillary and the orthophoto. Where
// nobody has seen a plate, the Spanish rules say what stands there, and the plate is marked as such.
import { mkdir } from "node:fs/promises";
import {
  cellAt,
  cellCentre,
  type CellId,
  type Marking,
  ORIGIN,
  type Placed,
  type Ring,
  type StreetsFile,
} from "@arraona/shared";
import { cacheOf, DRAWN, MAP, REACH } from "../lib/cell";
import { applySignals, junctionsOf, type Rule, zebrasOn } from "../lib/signs/approaches";
import { cityData, type CityData } from "../lib/signs/city";
import { platesSeen } from "../lib/signs/observations/evidence";
import { type Found, survey } from "../lib/signs/observations/mapillary";
import {
  armsOf,
  beside,
  buildCity,
  type Crossing,
  facing,
  isRoad,
  kerbAt,
  mouthOf,
  moved,
  placedAt,
  stationAt,
  type Tags,
} from "../lib/signs/map";
import { busLanes, Paint } from "../lib/signs/paint";
import { distinctZebras, measureZebra, Photo } from "../lib/signs/observations/photo";
import { Plan, type Planned, type Relation } from "../lib/signs/plan";
import { touches } from "../lib/streets/seams";
import { toEN } from "../lib/streets/sources/utm";

/** As in tools/world/stages/geometry/join.ts: what is painted is whole in every cell that it comes this close to. */
const NEAR = 8;
/** How clear the bars of a zebra have to be in the photograph when no map has it. */
const SURE = 0.6;

interface Element {
  type: "node" | "way" | "relation";
  id: number;
  tags?: Tags;
  lat: number;
  lon: number;
  members: { type: string; ref: number; role: string; lat?: number; lon?: number }[];
}

const files = new Map<CellId, StreetsFile>();
const tagsOf = new Map<number, Tags>();
const relations = new Map<number, Relation>();
const stops = new Map<number, { x: number; z: number; kind: Rule }>();
const buses = new Map<number, { x: number; z: number }>();
const found = new Map<string, Found>();
const data: CityData = { lights: [], busStops: [], reserves: [] };
let unsurveyed = 0;
/** Sources that failed for a cell. They are asked again the next time. */
const silent = new Set<string>();

const place = (lat: number, lon: number): { x: number; z: number } => {
  const [e, n] = toEN(lat, lon);
  return { x: e - ORIGIN.e, z: ORIGIN.n - n };
};

const boxOf = (id: CellId): [number, number, number, number] => {
  const { x, z } = cellCentre(id);
  return [ORIGIN.e + x - REACH, ORIGIN.n - z - REACH, ORIGIN.e + x + REACH, ORIGIN.n - z + REACH];
};
/** Asked for the first time, each cell takes a minute or two; afterwards it is in the cache. */
const queue = DRAWN.slice();
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let id = queue.shift(); id; id = queue.shift())
      for (const [name, look] of [
        ["mapillary", survey],
        ["city-signs", cityData],
      ] as const)
        await look(`${cacheOf(id)}/${name}.json`, boxOf(id)).catch((cause: unknown) => {
          silent.add(`${name} ${id}`);
          console.warn(
            `${id}: ${name} does not answer (${cause instanceof Error ? cause.message : String(cause)}); its signs come from the maps and the rules`,
          );
        });
  }),
);

for (const id of DRAWN) {
  files.set(id, (await Bun.file(`${MAP}/cells/${id}/streets.json`).json()) as StreetsFile);
  const inside = (p: { x: number; z: number }) => cellAt(p.x, p.z) === id;
  const { elements } = (await Bun.file(`${cacheOf(id)}/osm.json`).json()) as { elements: Element[] };
  for (const { type, id: own, tags, lat, lon, members } of elements) {
    if (!tags) continue;
    if (type === "way" && tags.highway) tagsOf.set(own, tags);
    if (type === "node") {
      const at = place(lat, lon);
      if (tags.highway === "stop") stops.set(own, { ...at, kind: "stop" });
      if (tags.highway === "give_way") stops.set(own, { ...at, kind: "yield" });
      if (tags.highway === "bus_stop" && inside(at)) buses.set(own, at);
    }
    if (type === "relation" && tags.type === "restriction" && tags.restriction && !tags.except) {
      const member = (role: string) => members.find((m) => m.role === role);
      const [from, via, to] = [member("from"), member("via"), member("to")];
      if (!from || !to || via?.type !== "node" || via.lat === undefined || via.lon === undefined) continue;
      const at = place(via.lat, via.lon);
      if (inside(at)) relations.set(own, { restriction: tags.restriction, from: from.ref, to: to.ref, ...at });
    }
  }
  if (!silent.has(`city-signs ${id}`)) {
    const city = await cityData(`${cacheOf(id)}/city-signs.json`, boxOf(id));
    data.lights.push(...city.lights.filter(inside));
    data.busStops.push(...city.busStops.filter(inside));
    data.reserves.push(...city.reserves.filter(inside));
  }
  const seen = silent.has(`mapillary ${id}`) ? null : await survey(`${cacheOf(id)}/mapillary.json`, boxOf(id));
  if (!seen) unsurveyed++;
  for (const f of seen?.found ?? []) found.set(f.id, f);
}
if (unsurveyed) console.warn(`${unsurveyed} cells without the photographs of Mapillary`);

// ---------------------------------------------------------------- zebras, where the photograph shows them

const started = performance.now();
const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
const city = buildCity(files, tagsOf);
const photo = new Photo();
const zebras: { zebra: Crossing; measured: boolean }[] = [];
for (const id of DRAWN) {
  await photo.prepare(id);
  for (const c of city.crossings) {
    if (cellAt(c.x, c.z) !== id) continue;
    const zebra = measureZebra(photo, c);
    if (!isRoad(city.groundAt(zebra?.x ?? c.x, zebra?.z ?? c.z))) continue;
    zebras.push({ zebra: zebra ?? c, measured: zebra !== null });
  }
}
const before = city.crossings.length;
const measured = zebras.filter((z) => z.measured).length;
// Streets that OpenStreetMap leaves without one at a junction, although the photograph shows it.
const missed: { zebra: Crossing; measured: boolean }[] = [];
city.crossings = distinctZebras(zebras);
for (const id of DRAWN) {
  await photo.prepare(id);
  for (const [node, p] of city.at) {
    if (cellAt(p.x, p.z) !== id) continue;
    const arms = armsOf(city, node);
    if (arms.length < 3) continue;
    for (const arm of arms) {
      const mouth = mouthOf(city, arm);
      if (arm.edge.way.roundabout || arm.length < mouth + 5 || zebrasOn(city, arm.path, mouth + 14).length) continue;
      const s = stationAt(arm.path, mouth + 3);
      const [left, right] = [kerbAt(city, s, -1, 10), kerbAt(city, s, 1, 10)];
      if (left === null || right === null || left + right < 4) continue;
      const [x, z] = beside(s, (right - left) / 2);
      const zebra = measureZebra(
        photo,
        { x, z, heading: facing(-s.dz, s.dx), length: Math.round((left + right) * 10) / 10, width: 4 },
        SURE,
      );
      if (zebra) missed.push({ zebra, measured: true });
    }
  }
}
city.crossings = distinctZebras([...zebras, ...missed]);
console.log(
  `zebras: ${measured} of ${before} measured in the orthophoto, the others under trees or in shadow; ${missed.length} more found there`,
);

// ---------------------------------------------------------------- lights, plates and paint

const signals: Placed[] = [];
for (const [id, file] of files) {
  const { x, z } = cellCentre(id);
  signals.push(...file.signals.map((s) => placedAt(s, x, z)));
  for (const way of file.ways) {
    const bus = busLanes(way.lanes, way.oneway, tagsOf.get(way.id) ?? {});
    if (bus) way.bus = bus;
  }
}
const junctions = junctionsOf(city);
const { lights, halts } = applySignals(city, junctions, signals, data.lights);
const plan = new Plan(city, junctions);
const seen = platesSeen([...found.values()]);
plan.make(seen, [...relations.values()], data, [...stops.values()], [...buses.values()]);
const paint = new Paint(city, junctions, data.reserves);
paint.draw(halts);

const samples = (path: Ring): [x: number, z: number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az, bx, bz] = [path[i]!, path[i + 1]!, path[i + 2]!, path[i + 3]!];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
    for (let k = 0; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
  }
  return out;
};
const total = { signals: 0, plates: 0, real: 0, symbols: 0 };
await mkdir(`${MAP}/signs`, { recursive: true });
for (const [id, file] of files) {
  const { x, z } = cellCentre(id);
  const home = <T extends Placed>(p: T): T => placedAt(p, -x, -z);
  const near = (m: Marking) => samples(m.path).some(([px, pz]) => touches(id, px, pz, NEAR));
  const lines = file.markings.flatMap((m) => paint.adapt({ ...m, path: moved(m.path, x, z) }));
  file.crossings = city.crossings.filter((c) => touches(id, c.x, c.z, NEAR + c.length / 2)).map(home);
  file.markings = [...lines, ...paint.markings].filter(near).map((m) => ({ ...m, path: moved(m.path, -x, -z) }));
  file.symbols = paint.symbols.filter((s) => touches(id, s.x, s.z, NEAR)).map(home);
  file.signals.push(...lights.filter((s) => cellAt(s.x, s.z) === id).map(home));
  file.parking = file.parking.filter((p) => !paint.frees(placedAt(p, x, z)));
  const ways = new Set(file.ways.map((w) => w.id));
  file.turns = plan.turns
    .filter((t) => ways.has(t.from) && ways.has(t.to) && touches(id, t.x, t.z))
    .map((t) => ({ ...t, x: Math.round((t.x - x) * 100) / 100, z: Math.round((t.z - z) * 100) / 100 }));
  await Bun.write(`${MAP}/cells/${id}/streets.json`, JSON.stringify(file));
  const posts: Planned[] = plan.posts
    .filter((p) => cellAt(p.x, p.z) === id)
    .map((p) => ({ ...p, x: Math.round((p.x - x) * 100) / 100, z: Math.round((p.z - z) * 100) / 100 }));
  await Bun.write(`${MAP}/signs/${id}.json`, JSON.stringify(posts));
  total.signals += file.signals.length;
  total.plates += posts.reduce((sum, p) => sum + p.plates.length, 0);
  total.real += posts.filter((p) => p.source !== "rule").length;
  total.symbols += file.symbols.length;
  console.log(
    `${id}: ${posts.length} poles, ${file.signals.length} lights, ${file.symbols.length} painted signs, ${file.turns.length} rules for turns, ${file.crossings.length} zebras`,
  );
}
const ruled = junctions.flatMap((j) => j.approaches).filter((a) => a.rule);
const by = (list: string[]) => [...Map.groupBy(list, (v) => v)].map(([k, l]) => `${k} ${l.length}`).join(", ");
console.log(
  `${total.signals} lights, ${lights.length} of them from the city's map; ${total.plates} plates, poles known from: ${by(plan.posts.map((p) => p.source))}`,
);
console.log(`stops and give ways: ${by(ruled.map((a) => `${a.rule!.kind} (${a.rule!.source})`))}`);
console.log(`plates: ${by(plan.posts.flatMap((p) => p.plates).sort())}`);
console.log(`${plan.notes.join("\n")}\n${seconds()} s`);
