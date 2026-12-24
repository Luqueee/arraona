// Checks the signs and the paint of the whole map from the files the game reads: every plate has somebody to read it, none
// goes against the way the traffic runs, no two contradict each other, and paint lies on the asphalt.
//   bun tools/check-signs.ts [--mend]
// With --mend it takes out of the files what it would refuse, and says so.
import { cellAt, cellCentre, type CellId, type PropsFile, SIGN_VARIANT, type StreetsFile } from "../app/game/contracts";
import { PLATES, PLATES_PER_POST } from "../app/game/signs/plates";
import { isSymbol, SYMBOLS } from "../app/game/signs/symbols";
import { DRAWN, MAP } from "./lib/cell";
import {
  around,
  buildCity,
  isRoad,
  moved,
  offRoad,
  pathLength,
  project,
  type Station,
  stationAt,
  turnedBack,
} from "./lib/signs/map";

/** A plate may stand this far from the middle of the street of those who read it, metres. */
const REACH = 22;
/** Cosine of the angle between a plate and the traffic it speaks to. */
const FACING = 0.5;
/** Plates that are no message to the traffic: those of a door, and panels, which stand on islands and corners. */
const ALOOF = /^(gual|panel:|chevron)/;
/** Two plates closer than this, for the same traffic, are read together. */
const TOGETHER = 14;
/** What cannot be true at once. */
const CONTRADICT: [RegExp, RegExp][] = [
  [/^R-1$/, /^R-2$/],
  [/^R-302$/, /^(R-400a|R-403a)$/],
  [/^R-303$/, /^(R-400b|R-403b)$/],
  [/^R-400a$/, /^(R-400b|R-400c)$/],
  [/^R-400b$/, /^R-400c$/],
  [/^S-28$/, /^S-29$/],
  [/^S-30$/, /^S-31$/],
];

const problems = new Map<string, string[]>();
/** What is wrong with the map, and the thing in its files that is to blame. */
const refused = new Set<object>();
const complain = (what: string, where: string, thing: object) => {
  problems.set(what, [...(problems.get(what) ?? []), where]);
  refused.add(thing);
};
const mending = process.argv.includes("--mend");

const files = new Map<CellId, StreetsFile>();
const props = new Map<CellId, PropsFile>();
for (const id of DRAWN) {
  files.set(id, (await Bun.file(`${MAP}/cells/${id}/streets.json`).json()) as StreetsFile);
  props.set(id, (await Bun.file(`${MAP}/cells/${id}/props.json`).json()) as PropsFile);
}
const city = buildCity(files, new Map());
const at = (x: number, z: number) => `${x.toFixed(1)}, ${z.toFixed(1)} (${cellAt(x, z)})`;

// ---------------------------------------------------------------- plates

interface Stand {
  x: number;
  z: number;
  fx: number;
  fz: number;
  plates: string[];
  source: string;
  item: object;
}
const stands: Stand[] = [];
const sources: Record<string, number> = {};
for (const [id, { items, posts = [] }] of props) {
  const c = cellCentre(id);
  for (const item of items) {
    if (item.type !== "sign" && item.type !== "sign_wall") continue;
    const post = posts[item.variant - SIGN_VARIANT];
    const [x, z] = [item.x + c.x, item.z + c.z];
    if (!post) {
      complain("sign without plates", at(x, z), item);
      continue;
    }
    if (!post.plates.length || post.plates.length > PLATES_PER_POST || post.plates.some((p) => !PLATES[p]))
      complain("unknown plate", `${post.plates.join(" ")} ${at(x, z)}`, item);
    sources[post.source] = (sources[post.source] ?? 0) + post.plates.length;
    stands.push({
      x,
      z,
      fx: -Math.sin(item.heading),
      fz: -Math.cos(item.heading),
      plates: post.plates,
      source: post.source,
      item,
    });
  }
}

/** Those who drive towards a plate on some street beside it; `against`, those who would if they went the wrong way. */
function readers(s: Stand): { along: Station[]; against: Station[] } {
  const along: Station[] = [];
  const against: Station[] = [];
  for (const edge of city.near(s.x, s.z, REACH)) {
    const p = project(edge.path, s.x, s.z);
    if (p.d > REACH) continue;
    const near = stationAt(edge.path, p.s);
    for (const [way, legal] of [
      [near, true],
      [turnedBack(near), !edge.way.oneway],
    ] as const)
      if (-(way.dx * s.fx + way.dz * s.fz) > FACING) (legal ? along : against).push(way);
  }
  return { along, against };
}
for (const s of stands) {
  if (s.plates.every((p) => ALOOF.test(p))) continue;
  const { along, against } = readers(s);
  const where = `${s.plates.join(" ")} [${s.source}] ${at(s.x, s.z)}`;
  // No entry is for those who are not to come; pedestrian streets are closed to all and have no traffic of their own.
  if (s.plates.includes("R-101")) {
    if (!against.length && !along.length) complain("plate that nobody reads", where, s.item);
    else if (!against.length) complain("no entry where traffic may enter", where, s.item);
  } else if (!s.plates.includes("R-100") && !along.length)
    complain(against.length ? "plate against the traffic" : "plate that nobody reads", where, s.item);
}
for (const s of stands) {
  // Nobody can be let in and kept out by the same pole.
  if (s.plates.includes("R-101") && s.plates.some((p) => !/^(R-101|\+)/.test(p)))
    complain("plates that contradict each other", `${s.plates.join(" ")} ${at(s.x, s.z)}`, s.item);
  for (const o of around(stands, s.x, s.z, TOGETHER)) {
    if (o.fx * s.fx + o.fz * s.fz < 0.9 || Math.hypot(o.x - s.x, o.z - s.z) > (o === s ? 0 : 3)) continue;
    for (const [a, b] of CONTRADICT) {
      const [one, other] = [s.plates.find((p) => a.test(p)), o.plates.find((p) => b.test(p))];
      if (one && other && !refused.has(s.item) && !refused.has(o.item))
        complain(
          "plates that contradict each other",
          `${one} and ${other} ${at(s.x, s.z)}`,
          s.source === "photo" ? o.item : s.item,
        );
    }
  }
}

// ---------------------------------------------------------------- lights, turns and paint

const seen = new Set<string>();
/** Paint is listed in every cell it comes close to. */
const once = (key: string) => mending || (!seen.has(key) && !!seen.add(key));
let painted = 0;
let outside = 0;
for (const [id, file] of files) {
  const c = cellCentre(id);
  const ground = (x: number, z: number): boolean | null => {
    const kind = city.groundAt(x, z);
    return kind === 0 ? null : isRoad(kind);
  };
  for (const m of file.markings) {
    const [x, z] = [m.path[0]! + c.x, m.path[1]! + c.z];
    if (!once(`${m.kind} ${x.toFixed(1)} ${z.toFixed(1)} ${m.path.length}`)) continue;
    painted++;
    // A line may touch the kerb.
    if (offRoad(city, moved(m.path, c.x, c.z)) > 0.35) {
      outside++;
      if ((m.colour || m.kind === "yield" || m.kind === "stop") && pathLength(m.path) > 1)
        complain("paint outside the roadway", `${m.colour ?? ""} ${m.kind} ${at(x, z)}`, m);
    }
  }
  for (const s of file.symbols ?? []) {
    const [x, z] = [s.x + c.x, s.z + c.z];
    if (!isSymbol(s.kind)) {
      complain("unknown painted sign", `${s.kind} ${at(x, z)}`, s);
      continue;
    }
    if (!once(`${s.kind} ${x.toFixed(1)} ${z.toFixed(1)}`)) continue;
    painted++;
    const { width, length } = SYMBOLS[s.kind];
    const [dx, dz] = [-Math.sin(s.heading), -Math.cos(s.heading)];
    const corners = [
      [-0.4, -0.4],
      [0.4, -0.4],
      [0.4, 0.4],
      [-0.4, 0.4],
      [0, 0],
    ].map(([u, v]) => ground(x - dz * u! * width + dx * v! * length, z + dx * u! * width + dz * v! * length));
    if (corners.includes(false)) complain("paint outside the roadway", `${s.kind} ${at(x, z)}`, s);
    // Arrows and letters are read by those who may drive that way.
    if (/^(disabled|motorbike|taxi|bus)$/.test(s.kind)) continue;
    const read = [...city.near(x, z, 12)].some((edge) => {
      const p = project(edge.path, x, z);
      const along = p.station.dx * dx + p.station.dz * dz;
      return p.d < edge.way.width / 2 + 2 && (edge.way.oneway ? along > 0.5 : Math.abs(along) > 0.5);
    });
    if (!read) complain("painted sign against the traffic", `${s.kind} ${at(x, z)}`, s);
  }
  const ways = new Set(file.ways.map((w) => w.id));
  for (const t of file.turns ?? [])
    if (!ways.has(t.from) || !ways.has(t.to))
      complain("rule for a street that is not there", at(t.x + c.x, t.z + c.z), t);
  for (const z of file.crossings)
    if (ground(z.x + c.x, z.z + c.z) === false) complain("zebra outside the roadway", at(z.x + c.x, z.z + c.z), z);
}

console.log(
  `${stands.length} poles and brackets, plates known from ${JSON.stringify(sources)}; ${painted} lines and painted signs, ${outside} of them partly off the asphalt`,
);
for (const [what, where] of problems) {
  console.log(`${what}: ${where.length}`);
  for (const w of where.slice(0, 40)) console.log(`  ${w}`);
}
if (mending) {
  const keep = (thing: object) => !refused.has(thing);
  for (const [id, file] of files) {
    const own = props.get(id)!;
    const lists: object[][] = [file.markings, file.crossings, file.symbols ?? [], file.turns ?? [], own.items];
    if (lists.every((list) => list.every(keep))) continue;
    file.markings = file.markings.filter(keep);
    file.crossings = file.crossings.filter(keep);
    file.symbols &&= file.symbols.filter(keep);
    file.turns &&= file.turns.filter(keep);
    own.items = own.items.filter(keep);
    await Bun.write(`${MAP}/cells/${id}/streets.json`, JSON.stringify(file));
    await Bun.write(`${MAP}/cells/${id}/props.json`, JSON.stringify(own));
  }
  console.log(`${refused.size} things taken out`);
} else if (problems.size) process.exit(1);
