// Places every tree and piece of street furniture. Writes public/world/cells/<cell>/props.json.
//   bun tools/world/stages/props.ts [cell]
import { existsSync } from "node:fs";
import {
  HALF,
  readTerrain,
  sampleTerrain,
  SIGN_VARIANT,
  type BuildingsFile,
  type PropType,
  type PropsFile,
  type Ring,
  type SignPost,
  type StreetWay,
  type StreetsFile,
  type SurfaceKind,
  type Tree,
} from "@arraona/shared";
import { PLAQUE_HEIGHT } from "@arraona/engine";
import { centroid, segmentDistance } from "../lib/buildings/geom";
import type { Planned } from "../lib/signs/plan";
import { loadOsm } from "../lib/streets/sources/osm";
import { CELL_CACHE, CELL_ID, CELLS, holds, MAP, NEIGHBOURS, offsetOf, toLocal, toUtm, WORLD } from "../lib/cell";

const INVENTORY = `${CELL_CACHE}/sabadell_pij_arbrat.json`;
const CELL = 0.25;
/** Half a side of the ground looked at: a kerb or a wall across the border counts too. */
const SPAN = HALF + 20;
const N = (2 * SPAN) / CELL;
const STRIP = 1.2;

const buildings = (await Bun.file(`${WORLD}/buildings.json`).json()) as BuildingsFile;
const streets = (await Bun.file(`${WORLD}/streets.json`).json()) as StreetsFile;
const terrain = readTerrain(await Bun.file(`${WORLD}/terrain.bin`).arrayBuffer());
const osm = await loadOsm(`${CELL_CACHE}/osm.json`);

/** Rings of the neighbours that are built already, in the coordinates of this cell. */
const beyond: { surfaces: { kind: SurfaceKind; rings: Ring[] }[]; walls: Ring[][] } = { surfaces: [], walls: [] };
/** Trees and furniture of the cells built before this one, which keep their distance to what comes now. */
const placedBefore: PropsFile = { trees: [], items: [] };
for (const id of NEIGHBOURS) {
  const folder = `${MAP}/cells/${id}`;
  const { x, z } = offsetOf(id);
  const move = (ring: Ring): Ring => ring.map((v, i) => v + (i % 2 ? z : x));
  if (existsSync(`${folder}/streets.json`)) {
    const { surfaces } = (await Bun.file(`${folder}/streets.json`).json()) as StreetsFile;
    beyond.surfaces.push(...surfaces.map((s) => ({ kind: s.kind, rings: [s.ring, ...s.holes].map(move) })));
  }
  if (existsSync(`${folder}/buildings.json`)) {
    const { parts } = (await Bun.file(`${folder}/buildings.json`).json()) as BuildingsFile;
    beyond.walls.push(...parts.map((p) => [p.ring, ...p.holes].map(move)));
  }
  if (CELLS.indexOf(id) > CELLS.indexOf(CELL_ID) || !existsSync(`${folder}/props.json`)) continue;
  const props = (await Bun.file(`${folder}/props.json`).json()) as PropsFile;
  const near = <T extends { x: number; z: number }>(list: T[]): T[] =>
    list
      .map((p) => ({ ...p, x: p.x + x, z: p.z + z }))
      .filter((p) => Math.max(Math.abs(p.x), Math.abs(p.z)) < HALF + 150);
  placedBefore.trees.push(...near(props.trees));
  placedBefore.items.push(...near(props.items));
}

// ---------------------------------------------------------------- ground raster

const Kind = { void: 0, building: 1, road: 2, parking: 3, sidewalk: 4, pedestrian: 5, green: 6, court: 7 } as const;
const KIND_OF: Record<SurfaceKind, number> = Kind;
const kind = new Uint8Array(N * N);

function fill(rings: Ring[], value: number): void {
  let top = Infinity;
  let bottom = -Infinity;
  for (const ring of rings) {
    for (let i = 1; i < ring.length; i += 2) {
      top = Math.min(top, ring[i]!);
      bottom = Math.max(bottom, ring[i]!);
    }
  }
  const crossings: number[] = [];
  const first = Math.max(0, Math.ceil((top + SPAN) / CELL - 0.5));
  const last = Math.min(N - 1, Math.floor((bottom + SPAN) / CELL - 0.5));
  for (let row = first; row <= last; row++) {
    const z = (row + 0.5) * CELL - SPAN;
    crossings.length = 0;
    for (const ring of rings) {
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const zi = ring[i + 1]!;
        const zj = ring[j + 1]!;
        if (zi > z === zj > z) continue;
        crossings.push(ring[j]! + ((ring[i]! - ring[j]!) * (z - zj)) / (zi - zj));
      }
    }
    crossings.sort((a, b) => a - b);
    for (let k = 0; k + 1 < crossings.length; k += 2) {
      const from = Math.max(0, Math.ceil((crossings[k]! + SPAN) / CELL - 0.5));
      const to = Math.min(N - 1, Math.floor((crossings[k + 1]! + SPAN) / CELL - 0.5));
      if (from <= to) kind.fill(value, row * N + from, row * N + to + 1);
    }
  }
}
for (const s of streets.surfaces) fill([s.ring, ...s.holes], KIND_OF[s.kind]);
for (const s of beyond.surfaces) fill(s.rings, KIND_OF[s.kind]);
for (const p of buildings.parts) fill([p.ring, ...p.holes], Kind.building);
for (const rings of beyond.walls) fill(rings, Kind.building);

const cellAt = (x: number, z: number): number => {
  const c = Math.floor((x + SPAN) / CELL);
  const r = Math.floor((z + SPAN) / CELL);
  return c < 0 || r < 0 || c >= N || r >= N ? -1 : r * N + c;
};
const kindAt = (x: number, z: number): number => {
  const i = cellAt(x, z);
  return i < 0 ? Kind.void : kind[i]!;
};

/** Exact distance in metres to the nearest cell that matches (Felzenszwalb and Huttenlocher). */
function distanceTo(match: (k: number) => boolean): Float32Array {
  const far = 1e9;
  const d = new Float32Array(N * N);
  for (let i = 0; i < d.length; i++) d[i] = match(kind[i]!) ? 0 : far;
  const f = new Float64Array(N);
  const v = new Int32Array(N);
  const edge = new Float64Array(N + 1);
  const pass = (offset: number, stride: number) => {
    for (let i = 0; i < N; i++) f[i] = d[offset + i * stride]!;
    let k = 0;
    v[0] = 0;
    edge[0] = -Infinity;
    edge[1] = Infinity;
    for (let q = 1; q < N; q++) {
      let s = 0;
      for (;;) {
        const p = v[k]!;
        s = (f[q]! + q * q - f[p]! - p * p) / (2 * (q - p));
        if (s > edge[k]! || k === 0) break;
        k--;
      }
      if (s > edge[k]!) k++;
      v[k] = q;
      edge[k] = k === 0 ? -Infinity : s;
      edge[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < N; q++) {
      while (edge[k + 1]! < q) k++;
      const p = v[k]!;
      d[offset + q * stride] = (q - p) * (q - p) + f[p]!;
    }
  };
  for (let c = 0; c < N; c++) pass(c, N);
  for (let r = 0; r < N; r++) pass(r * N, 1);
  for (let i = 0; i < d.length; i++) d[i] = Math.sqrt(d[i]!) * CELL;
  return d;
}
const roadField = distanceTo((k) => k === Kind.road || k === Kind.parking);
const wallField = distanceTo((k) => k === Kind.building);
const fieldAt = (field: Float32Array, x: number, z: number): number => {
  const i = cellAt(x, z);
  return i < 0 ? 0 : field[i]!;
};
/** Unit vector along which the field falls fastest: towards the kerb or the wall. */
function towards(field: Float32Array, x: number, z: number, reach = 0.6): [number, number] {
  const dx = fieldAt(field, x - reach, z) - fieldAt(field, x + reach, z);
  const dz = fieldAt(field, x, z - reach) - fieldAt(field, x, z + reach);
  const l = Math.hypot(dx, dz);
  return l < 1e-6 ? [0, 0] : [dx / l, dz / l];
}

const headingOf = (dx: number, dz: number): number => Math.atan2(-dx, -dz);
const random = (x: number, z: number, salt: number): number => {
  const h = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
  return h - Math.floor(h);
};

// ---------------------------------------------------------------- crossings and obstacles

/** Zebra bands and the pavement people step off and onto. */
const reserved = new Uint8Array(N * N);
function stampBox(
  mask: Uint8Array,
  x: number,
  z: number,
  heading: number,
  hx: number,
  hz: number,
  value: number,
): void {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const r = Math.hypot(hx, hz);
  for (let wz = z - r; wz <= z + r; wz += CELL) {
    for (let wx = x - r; wx <= x + r; wx += CELL) {
      const i = cellAt(wx, wz);
      if (i < 0) continue;
      const px = ((i % N) + 0.5) * CELL - SPAN - x;
      const pz = (Math.floor(i / N) + 0.5) * CELL - SPAN - z;
      if (Math.abs(px * c - pz * s) <= hx && Math.abs(px * s + pz * c) <= hz) mask[i] = value;
    }
  }
}
for (const c of streets.crossings) stampBox(reserved, c.x, c.z, c.heading, c.width / 2 + 0.3, c.length / 2 + 1.8, 1);
for (const p of streets.parking) stampBox(reserved, p.x, p.z, p.heading, 1.0, 2.3, 1);
for (const { path, width, walks } of streets.decks ?? []) {
  const [ax, az, bx, bz] = [path[0]!, path[2]!, path.at(-3)!, path.at(-1)!];
  const reach = width / 2 + Math.max(...walks) + 0.5;
  stampBox(
    reserved,
    (ax + bx) / 2,
    (az + bz) / 2,
    headingOf(bx - ax, bz - az),
    reach,
    Math.hypot(bx - ax, bz - az) / 2,
    1,
  );
}

/** Half extents on the ground, metres: x across, z along the model's facing. */
const FOOTPRINT: Record<PropType, [hx: number, hz: number]> = {
  lamp_wall: [0, 0],
  lamp_post: [0.17, 0.17],
  bench: [0.92, 0.36],
  bin: [0.24, 0.24],
  bollard: [0.09, 0.09],
  container: [0.94, 0.72],
  signal: [0.24, 0.24],
  sign: [0.31, 0.08],
  bus_pole: [0.36, 0.14],
  sign_wall: [0, 0],
  bus_shelter: [1.95, 0.75],
  planter: [0.55, 0.55],
  fountain: [0.32, 0.66],
  hydrant: [0.19, 0.19],
  manhole: [0.38, 0.38],
  terrace_set: [1.25, 1.25],
};

const obstacles = new Uint8Array(N * N);
const walkable = (i: number, k = kind[i]!): boolean =>
  k === Kind.sidewalk || k === Kind.pedestrian || k === Kind.green || k === Kind.court;

const WINDOW = 28;
const SIDE = 2 * WINDOW + 1;
const clearance = Math.round(STRIP / 2 / CELL + 0.1);
const disc: [number, number][] = [];
for (let r = -clearance; r <= clearance; r++) {
  for (let c = -clearance; c <= clearance; c++) if (r * r + c * c <= clearance * clearance) disc.push([c, r]);
}

/** Connected areas around a cell where a strip STRIP metres wide fits. Zero marks blocked cells. */
function strips(center: number, blocked: (i: number) => boolean): { label: Int32Array; sizes: number[] } {
  const c0 = center % N;
  const r0 = Math.floor(center / N);
  const free = new Uint8Array(SIDE * SIDE);
  for (let r = 0; r < SIDE; r++) {
    for (let c = 0; c < SIDE; c++) {
      let ok = 1;
      for (const [dc, dr] of disc) {
        const wc = c0 + c - WINDOW + dc;
        const wr = r0 + r - WINDOW + dr;
        const i = wr * N + wc;
        if (wc < 0 || wr < 0 || wc >= N || wr >= N || !walkable(i) || blocked(i)) {
          ok = 0;
          break;
        }
      }
      free[r * SIDE + c] = ok;
    }
  }
  const label = new Int32Array(SIDE * SIDE);
  const sizes = [0];
  const stack: number[] = [];
  for (let seed = 0; seed < free.length; seed++) {
    if (!free[seed] || label[seed]) continue;
    const id = sizes.length;
    let size = 0;
    label[seed] = id;
    stack.push(seed);
    while (stack.length > 0) {
      const i = stack.pop()!;
      size++;
      const c = i % SIDE;
      for (const j of [c > 0 ? i - 1 : -1, c < SIDE - 1 ? i + 1 : -1, i - SIDE, i + SIDE]) {
        if (j < 0 || j >= free.length || !free[j] || label[j]) continue;
        label[j] = id;
        stack.push(j);
      }
    }
    sizes.push(size);
  }
  return { label, sizes };
}

const candidate = new Uint8Array(N * N);
/** A strip that passed here before must still pass, in one piece, once the footprint is occupied. */
function keepsStrip(x: number, z: number, heading: number, hx: number, hz: number): boolean {
  const center = cellAt(x, z);
  const before = strips(center, (i) => obstacles[i] === 1);
  if (before.sizes.length === 1) return false;
  stampBox(candidate, x, z, heading, hx, hz, 1);
  const after = strips(center, (i) => obstacles[i] === 1 || candidate[i] === 1);
  stampBox(candidate, x, z, heading, hx + CELL, hz + CELL, 0);
  for (let id = 1; id < before.sizes.length; id++) {
    if (before.sizes[id]! * CELL * CELL < 1) continue;
    const pieces = new Set<number>();
    let kept = 0;
    for (let i = 0; i < before.label.length; i++) {
      if (before.label[i] !== id || !after.label[i]) continue;
      kept++;
      if (after.sizes[after.label[i]!]! * CELL * CELL >= 0.5) pieces.add(after.label[i]!);
    }
    if (pieces.size !== 1 || kept < before.sizes[id]! * 0.5) return false;
  }
  return true;
}

function corners(x: number, z: number, heading: number, hx: number, hz: number): [number, number][] {
  const c = Math.cos(heading);
  const s = Math.sin(heading);
  const out: [number, number][] = [];
  const nx = Math.max(1, Math.ceil((2 * hx) / 0.2));
  const nz = Math.max(1, Math.ceil((2 * hz) / 0.2));
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= nz; j++) {
      const a = -hx + (2 * hx * i) / nx;
      const b = -hz + (2 * hz * j) / nz;
      out.push([x + a * c + b * s, z - a * s + b * c]);
    }
  }
  return out;
}

const items: PropsFile["items"] = [];
const rejected = new Map<string, number>();
const round = (v: number, k = 100) => Math.round(v * k) / k;

interface Options {
  kerb?: number;
  wall?: number;
  /** Ground kinds the whole footprint has to stand on. */
  on?: readonly number[];
  strip?: boolean;
  /** May stand where people wait to cross. */
  waiting?: boolean;
}
/** Where nothing at all may stand: the zebras and a step around them. */
const crossingMask = new Uint8Array(N * N);
for (const c of streets.crossings) stampBox(crossingMask, c.x, c.z, c.heading, c.width / 2, c.length / 2 + 0.5, 1);

function place(type: PropType, atX: number, atZ: number, facing: number, variant = 0, options: Options = {}): boolean {
  // Check exactly what gets written.
  const x = round(atX);
  const z = round(atZ);
  const heading = round(facing, 1000);
  const { kerb = 0.12, wall = 0.1, on = [Kind.sidewalk, Kind.pedestrian], strip = true, waiting = false } = options;
  const [hx, hz] = FOOTPRINT[type];
  const refuse = (why: string) => {
    const key = `${type}: ${why}`;
    rejected.set(key, (rejected.get(key) ?? 0) + 1);
    return false;
  };
  if (Math.max(Math.abs(x), Math.abs(z)) > HALF - 0.5) return refuse("outside");
  for (const [px, pz] of corners(x, z, heading, hx, hz)) {
    const i = cellAt(px, pz);
    if (i < 0 || !on.includes(kind[i]!)) return refuse("wrong ground");
    if (roadField[i]! < kerb) return refuse("too close to the kerb");
    if (wallField[i]! < wall) return refuse("too close to a wall");
    if (waiting ? crossingMask[i] : reserved[i]) return refuse("on a crossing, bay or tree pit");
    if (obstacles[i]) return refuse("occupied");
  }
  if (strip && !keepsStrip(x, z, heading, hx, hz)) return refuse("blocks the walking strip");
  stampBox(obstacles, x, z, heading, hx, hz, 1);
  items.push({ type, variant, x, z, heading });
  return true;
}
const nearest = (type: PropType, x: number, z: number): number => {
  let best = Infinity;
  for (const p of items) if (p.type === type) best = Math.min(best, Math.hypot(p.x - x, p.z - z));
  for (const p of placedBefore.items) if (p.type === type) best = Math.min(best, Math.hypot(p.x - x, p.z - z));
  return best;
};

// ---------------------------------------------------------------- trees

interface Detection {
  x: number;
  z: number;
  height: number;
  crown: number;
}
interface Inventoried {
  x: number;
  z: number;
  species: Tree["species"];
  size: string;
  crown: number;
}

const SPECIES: [RegExp, Tree["species"]][] = [
  [/^platanus/, "plane"],
  [/^quercus/, "oak"],
  [/^melia/, "melia"],
  [/^pinus[ _]halepensis/, "aleppo"],
  [/^(celtis|ulmus|zelkova)/, "hackberry"],
  [/^(pinus|cedrus)/, "pine"],
  [/^(phoenix|washingtonia|trachycarpus|chamaerops|syagrus|brahea)/, "palm"],
  [/^(cupressus|cupressocyparis|thuja|calocedrus|juniperus)/, "cypress"],
];
const speciesOf = (name: string): Tree["species"] =>
  SPECIES.find(([re]) => re.test(name.toLowerCase()))?.[1] ?? "generic";

async function inventory(): Promise<Inventoried[]> {
  if (!existsSync(INVENTORY)) {
    const [w, n] = toUtm(-HALF - 20, -HALF - 20);
    const [e, s] = toUtm(HALF + 20, HALF + 20);
    const url = new URL("https://planol.sabadell.cat/geoserver/geo.sbd/wms");
    url.search = new URLSearchParams({
      service: "WFS",
      version: "2.0.0",
      request: "GetFeature",
      typeNames: "geo.sbd:pij_arbrat",
      outputFormat: "application/json",
      srsName: "EPSG:25831",
      bbox: `${w},${s},${e},${n},EPSG:25831`,
    }).toString();
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Tree inventory: HTTP ${response.status}`);
    await Bun.write(INVENTORY, await response.arrayBuffer());
  }
  const { features } = (await Bun.file(INVENTORY).json()) as {
    features: {
      geometry: { coordinates: [number, number] };
      properties: { especie_nom: string | null; mida: string; capcada: string };
    }[];
  };
  return features.map(({ geometry, properties }) => {
    const [x, z] = toLocal(...geometry.coordinates);
    return {
      x,
      z,
      species: speciesOf(properties.especie_nom ?? ""),
      size: properties.mida,
      crown: Number(properties.capcada) / 2,
    };
  });
}

/** Median LiDAR height of inventoried trees in each size class; used where no detection matches. */
const TYPICAL_HEIGHT: Record<string, number> = { petit: 6, mitja: 7.2, gran: 11.1, molt_gran: 13.8 };

/** Nearest spot where a trunk of this radius can stand: off carriageways, parking bays and buildings. */
function settle(x: number, z: number, reach: number, trunk: number): [number, number] | null {
  const fits = (px: number, pz: number) => {
    const i = cellAt(px, pz);
    return i >= 0 && walkable(i) && !reserved[i] && roadField[i]! >= trunk && wallField[i]! >= Math.max(0.45, trunk);
  };
  if (fits(x, z)) return [x, z];
  for (let r = CELL; r <= reach; r += CELL) {
    for (let a = 0; a < 24; a++) {
      const px = x + Math.cos((a / 24) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / 24) * Math.PI * 2) * r;
      if (fits(px, pz)) return [px, pz];
    }
  }
  return null;
}

// Only infer an unlabelled tree from an actual nearby stand. A grassy surface can
// also be the river bank: it is not evidence of an avenue of pollarded planes.
const standSize = 18;
const stands = new Map<number, Inventoried[]>();
const standKey = (x: number, z: number) => Math.floor(x / standSize) * 128 + Math.floor(z / standSize);
function streetSpecies(x: number, z: number): Tree["species"] {
  const centre = standKey(x, z);
  let nearest: Inventoried | undefined, second: Inventoried | undefined;
  let d1 = standSize ** 2,
    d2 = d1;
  for (let i = -1; i <= 1; i++)
    for (let j = -1; j <= 1; j++) {
      const stand = stands.get(centre + i * 128 + j);
      if (!stand) continue;
      for (const tree of stand) {
        const d = (tree.x - x) ** 2 + (tree.z - z) ** 2;
        if (d >= d2) continue;
        if (d < d1) {
          second = nearest;
          d2 = d1;
          nearest = tree;
          d1 = d;
        } else {
          second = tree;
          d2 = d;
        }
      }
    }
  return nearest && nearest.species === second?.species ? nearest.species : "generic";
}

const trees: Tree[] = [];
const treeLog = {
  matched: 0,
  inventoryOnly: 0,
  lidarOnly: 0,
  osmOnly: 0,
  small: 0,
  duplicate: 0,
  blocked: 0,
  moved: 0,
};

/** Free distance from a tree to the bridges that it is tall enough to reach into. */
function clearOfDecks(x: number, z: number, height: number): number {
  let free = Infinity;
  for (const { path, width, walks, thickness } of streets.decks ?? [])
    for (let i = 0; i + 5 < path.length; i += 3) {
      if (sampleTerrain(terrain, x, z) + height < path[i + 1]! - thickness) continue;
      free = Math.min(
        free,
        segmentDistance(x, z, path[i]!, path[i + 2]!, path[i + 3]!, path[i + 5]!) - width / 2 - Math.max(...walks),
      );
    }
  return free;
}

function plant(x: number, z: number, height: number, crown: number, species: Tree["species"], reach: number): boolean {
  if (!holds(x, z)) return false;
  // Root flare of the models, which Props.tsx widens with the crown.
  const scale = height / 8.5;
  const trunk = 0.42 * Math.min(scale * 1.4, Math.max(scale * 0.7, crown / 2.8));
  const spot = settle(x, z, reach, Math.max(0.3, trunk)) ?? settle(x, z, reach, 0.3);
  if (!spot || !holds(round(spot[0]), round(spot[1]))) {
    treeLog.blocked++;
    return false;
  }
  if (spot[0] !== x || spot[1] !== z) treeLog.moved++;
  const crowds = (t: Tree) => Math.hypot(t.x - spot[0], t.z - spot[1]) < 1.6;
  if (trees.some(crowds) || placedBefore.trees.some(crowds)) {
    treeLog.duplicate++;
    return false;
  }
  // Street crowns are pruned back from the facades and the bridges.
  const beside = clearOfDecks(spot[0], spot[1], height) - 0.5;
  if (beside < 1.5) {
    treeLog.blocked++;
    return false;
  }
  const limit = Math.min(beside, Math.max(1.2, fieldAt(wallField, spot[0], spot[1]) + 0.7));
  trees.push({
    x: round(spot[0]),
    z: round(spot[1]),
    height: round(height),
    crown: round(Math.min(crown, limit)),
    species,
  });
  stampBox(obstacles, spot[0], spot[1], 0, 0.3, 0.3, 1);
  return true;
}

const detections = (await Bun.file(`${CELL_CACHE}/trees.json`).json()) as Detection[];
const known = await inventory();
for (const tree of known) {
  const key = standKey(tree.x, tree.z);
  const stand = stands.get(key);
  if (stand) stand.push(tree);
  else stands.set(key, [tree]);
}
const pairs = known
  .flatMap((t, i) => detections.map((d, j) => ({ i, j, d: Math.hypot(d.x - t.x, d.z - t.z) })).filter((p) => p.d < 3))
  .sort((a, b) => a.d - b.d);
const matchOf = new Map<number, Detection>();
const used = new Set<number>();
for (const { i, j } of pairs) {
  if (matchOf.has(i) || used.has(j)) continue;
  matchOf.set(i, detections[j]!);
  used.add(j);
}
known.forEach((t, i) => {
  const seen = matchOf.get(i);
  const height = seen?.height ?? TYPICAL_HEIGHT[t.size] ?? 7;
  if (plant(t.x, t.z, height, seen?.crown ?? Math.max(1.2, t.crown), t.species, 2))
    treeLog[seen ? "matched" : "inventoryOnly"]++;
});
const inventoried = trees.length;
for (const node of osm.nodes.values()) {
  if (node.tags.natural !== "tree" || trees.some((t) => Math.hypot(t.x - node.x, t.z - node.z) < 3)) continue;
  const seen = detections.findIndex((d, j) => !used.has(j) && Math.hypot(d.x - node.x, d.z - node.z) < 3);
  if (seen >= 0) used.add(seen);
  const tag = node.tags.species ?? node.tags.genus;
  const species = tag ? speciesOf(tag) : streetSpecies(node.x, node.z);
  if (plant(node.x, node.z, detections[seen]?.height ?? 7, detections[seen]?.crown ?? 2.5, species, 1))
    treeLog.osmOnly++;
}
detections.forEach((d, j) => {
  if (used.has(j)) return;
  const at = kindAt(d.x, d.z);
  const paved = at === Kind.sidewalk || at === Kind.pedestrian;
  // The council lists every tree on paving, so a low unlisted return there is an awning, a van or a sign.
  if (d.height < 4 && (fieldAt(wallField, d.x, d.z) < 1 || paved)) {
    treeLog.small++;
    return;
  }
  // Second maximum of a crown that is already planted.
  for (let i = 0; i < inventoried && i < trees.length; i++) {
    const t = trees[i]!;
    if (Math.hypot(t.x - d.x, t.z - d.z) < Math.max(2.5, t.crown)) {
      treeLog.duplicate++;
      return;
    }
  }
  if (plant(d.x, d.z, d.height, d.crown, streetSpecies(d.x, d.z), 0.5)) treeLog.lidarOnly++;
});

// ---------------------------------------------------------------- streets as continuous lines

interface Street {
  way: StreetWay;
  path: Ring;
}
const pathLength = (p: Ring): number => {
  let l = 0;
  for (let i = 0; i + 3 < p.length; i += 2) l += Math.hypot(p[i + 2]! - p[i]!, p[i + 3]! - p[i + 1]!);
  return l;
};
/** Ways that continue each other under one name, so spacing does not restart at every junction. */
function joined(): Street[] {
  const left = streets.ways
    .filter((w) => w.highway !== "footway" && w.highway !== "steps")
    .map((way) => ({ way, path: way.path.slice() }));
  const same = (a: Ring, ai: number, b: Ring, bi: number) => Math.hypot(a[ai]! - b[bi]!, a[ai + 1]! - b[bi + 1]!) < 0.6;
  const out: Street[] = [];
  while (left.length > 0) {
    const street = left.pop()!;
    for (let grown = true; grown;) {
      grown = false;
      for (let k = 0; k < left.length; k++) {
        const { way, path } = left[k]!;
        if (way.name !== street.way.name || way.name === "") continue;
        const end = street.path.length - 2;
        const other = path.length - 2;
        const reversed: Ring = [];
        for (let i = other; i >= 0; i -= 2) reversed.push(path[i]!, path[i + 1]!);
        if (same(street.path, end, path, 0)) street.path.push(...path.slice(2));
        else if (same(street.path, end, path, other)) street.path.push(...reversed.slice(2));
        else if (same(street.path, 0, path, other)) street.path.unshift(...path.slice(0, other));
        else if (same(street.path, 0, path, 0)) street.path.unshift(...reversed.slice(0, other));
        else continue;
        left.splice(k, 1);
        grown = true;
        break;
      }
    }
    out.push(street);
  }
  return out.sort((a, b) => pathLength(b.path) - pathLength(a.path));
}

interface Station {
  x: number;
  z: number;
  /** Unit direction of travel. */
  dx: number;
  dz: number;
}
function stationAt(path: Ring, s: number): Station | null {
  for (let i = 0; i + 3 < path.length; i += 2) {
    const dx = path[i + 2]! - path[i]!;
    const dz = path[i + 3]! - path[i + 1]!;
    const l = Math.hypot(dx, dz);
    // The slack absorbs rounding when s is the full length of the path.
    if (s <= l + 1e-6 && l > 0)
      return { x: path[i]! + (dx * s) / l, z: path[i + 1]! + (dz * s) / l, dx: dx / l, dz: dz / l };
    s -= l;
  }
  return null;
}

/** Walks sideways from the centre line until the ground changes to one of `kinds`. */
function reachSide(s: Station, side: 1 | -1, kinds: readonly number[], limit: number): number | null {
  for (let d = 0; d < limit; d += CELL / 2) {
    if (kinds.includes(kindAt(s.x - s.dz * side * d, s.z + s.dx * side * d))) return d;
  }
  return null;
}
const PAVED = [Kind.sidewalk, Kind.pedestrian] as const;
/** Also the bare ground beside roads without a pavement. */
const OPEN_GROUND = [...PAVED, Kind.green, Kind.court] as const;

const lines = joined();

// ---------------------------------------------------------------- facades

interface Facade {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  /** Outward unit normal. */
  nx: number;
  nz: number;
  top: number;
}
const facades = new Map<number, Facade[]>();
const FACADE_CELL = 10;
const facadeKey = (x: number, z: number) =>
  Math.floor((x + HALF) / FACADE_CELL) * 1000 + Math.floor((z + HALF) / FACADE_CELL);
function* facadesAround(x: number, z: number): Generator<Facade> {
  for (let ox = -1; ox <= 1; ox++) {
    for (let oz = -1; oz <= 1; oz++) yield* facades.get(facadeKey(x + ox * FACADE_CELL, z + oz * FACADE_CELL)) ?? [];
  }
}
for (const part of buildings.parts) {
  part.edges.forEach((edge, i) => {
    if (edge.k !== "street") return;
    const ax = part.ring[i * 2]!;
    const az = part.ring[i * 2 + 1]!;
    const j = ((i + 1) * 2) % part.ring.length;
    const bx = part.ring[j]!;
    const bz = part.ring[j + 1]!;
    const l = Math.hypot(bx - ax, bz - az);
    if (l < 1.2) return;
    const ground = sampleTerrain(terrain, (ax + bx) / 2, (az + bz) / 2);
    if (edge.lo > ground + 3 || part.y1 - ground < 5) return;
    const f: Facade = { ax, az, bx, bz, nx: -(bz - az) / l, nz: (bx - ax) / l, top: part.y1 };
    const seen = new Set<number>();
    for (let s = 0; s <= l; s += 2) {
      const key = facadeKey(ax + ((bx - ax) * s) / l, az + ((bz - az) * s) / l);
      if (seen.has(key)) continue;
      seen.add(key);
      const list = facades.get(key);
      if (list) list.push(f);
      else facades.set(key, [f]);
    }
  });
}

/** First facade hit when looking sideways from the street, with the hit point pulled in from the wall's ends. */
function facadeBeside(s: Station, side: 1 | -1, limit: number): { x: number; z: number; f: Facade; d: number } | null {
  const rx = -s.dz * side;
  const rz = s.dx * side;
  let best: { x: number; z: number; f: Facade; d: number } | null = null;
  const seen = new Set<Facade>();
  for (let d = 0; d <= limit; d += FACADE_CELL / 2) {
    for (const f of facadesAround(s.x + rx * d, s.z + rz * d)) {
      if (seen.has(f)) continue;
      seen.add(f);
      if (rx * f.nx + rz * f.nz > -0.5) continue;
      const ex = f.bx - f.ax;
      const ez = f.bz - f.az;
      const det = rx * ez - rz * ex;
      if (Math.abs(det) < 1e-6) continue;
      const t = ((f.ax - s.x) * ez - (f.az - s.z) * ex) / det;
      const u = ((f.ax - s.x) * rz - (f.az - s.z) * rx) / det;
      if (t < 0 || t > limit || u < 0 || u > 1 || (best && t >= best.d)) continue;
      const margin = Math.min(0.5, 0.45 / Math.hypot(ex, ez));
      const v = Math.min(1 - margin, Math.max(margin, u));
      best = { x: f.ax + ex * v, z: f.az + ez * v, f, d: t };
    }
  }
  return best;
}

// ---------------------------------------------------------------- items

// Street furniture stays out of the tree pits.
for (const t of trees) stampBox(reserved, t.x, t.z, 0, 0.65, 0.65, 1);

/** Tries spots along the kerb around (x, z), nearest first, `inset` metres in from the carriageway. */
function kerbSpot(
  x: number,
  z: number,
  inset: number,
  reach: number,
  accept: (x: number, z: number, heading: number) => boolean,
  on: readonly number[] = PAVED,
): boolean {
  const tried: { x: number; z: number; d: number }[] = [];
  for (let dz = -reach; dz <= reach; dz += 0.5) {
    for (let dx = -reach; dx <= reach; dx += 0.5) {
      const px = x + dx;
      const pz = z + dz;
      const i = cellAt(px, pz);
      if (i < 0 || !on.includes(kind[i]!)) continue;
      if (Math.abs(roadField[i]! - inset) > 0.3) continue;
      tried.push({ x: px, z: pz, d: Math.hypot(dx, dz) });
    }
  }
  tried.sort((a, b) => a.d - b.d);
  for (const t of tried.slice(0, Math.max(60, reach > 14 ? 600 : 0))) {
    const [kx, kz] = towards(roadField, t.x, t.z);
    if (kx === 0 && kz === 0) continue;
    const fix = fieldAt(roadField, t.x, t.z) - inset;
    if (accept(t.x + kx * fix, t.z + kz * fix, headingOf(kx, kz))) return true;
  }
  return false;
}

// Traffic lights keep the position and heading of the streets file, moved onto the pavement if needed.
// Their variant is the index of the signal, which is how the game asks traffic for the lamp to light.
streets.signals.forEach((s, index) => {
  if (place("signal", s.x, s.z, s.heading, index, { strip: false })) return;
  const clear = (x: number, z: number) => nearest("signal", x, z) > 1.5;
  if (kerbSpot(s.x, s.z, 0.45, 3, (x, z) => clear(x, z) && place("signal", x, z, s.heading, index, { strip: false })))
    return;
  // Cars stop at every signal, so on a tight corner it may stand closer to the kerb or the wall, and further off.
  const tight: Options = { strip: false, kerb: 0.04, wall: 0.04, waiting: true, on: OPEN_GROUND };
  if (
    !kerbSpot(s.x, s.z, 0.3, 15, (x, z) => clear(x, z) && place("signal", x, z, s.heading, index, tight), OPEN_GROUND)
  ) {
    console.warn(`signal ${index} at ${s.x},${s.z} has no pavement within 15 m`);
  }
});

// OSM platforms, with service numbers from https://www.tus.es/index.php/ca/informacio-de-les-linies.
// Keep atlas order identical to paint_print. Slot zero is unbranded (interurban).
import stops from "../data/tus-stops.json";
const stopSlots = new Map(stops.map(({ ref }, i) => [ref, i + 1]));
const nodes = [...osm.nodes.values()].filter((n) => Math.abs(n.x) < HALF && Math.abs(n.z) < HALF);
for (const n of nodes) {
  if (n.tags.highway !== "bus_stop") continue;
  const slot = stopSlots.get(n.tags.ref ?? "") ?? 0;
  if (
    n.tags.shelter === "yes" &&
    kerbSpot(
      n.x,
      n.z,
      1.15,
      12,
      (x, z, h) => nearest("bus_shelter", x, z) > 6 && place("bus_shelter", x, z, h, slot, { kerb: 0.25, wall: 0.3 }),
    )
  )
    continue;
  if (slot)
    kerbSpot(
      n.x,
      n.z,
      0.55,
      6,
      (x, z, h) =>
        nearest("bus_pole", x, z) > 2 && nearest("bus_shelter", x, z) > 3 && place("bus_pole", x, z, h, slot),
    );
}

// Signs: tools/world/stages/signs.ts says which plates stand where; here they find a place on the pavement, or hang from the facade
// where a pole would block the way, as in the old streets.
const posts: SignPost[] = [];
const plan = Bun.file(`${MAP}/signs/${CELL_ID}.json`);
const planned = (await plan.exists()) ? ((await plan.json()) as Planned[]) : [];
if (!planned.length) console.warn("no plan of the signs: tools/world/stages/signs.ts goes before this");
const homeless: string[] = [];
function bracket(p: Planned): boolean {
  for (const back of [0, 1, 2, -1, 3, 4, -2, 5, 6]) {
    const at = { ...p, x: p.x - p.dx * back, z: p.z - p.dz * back };
    const hit = facadeBeside(at, p.side, 14);
    if (!hit) continue;
    // The plate of a driveway lies flat on the wall; one for the traffic stands out from it and looks along the street.
    const [facing, out] = p.wall ? [headingOf(hit.f.nx, hit.f.nz), 0.02] : [headingOf(-p.dx, -p.dz), 0.42];
    const [x, z] = [round(hit.x + hit.f.nx * out), round(hit.z + hit.f.nz * out)];
    if (!holds(x, z) || nearest("sign_wall", x, z) < 0.9) continue;
    if (
      !p.wall &&
      [Kind.road, Kind.parking].some((k) => k === kindAt(hit.x + hit.f.nx * 0.9, hit.z + hit.f.nz * 0.9)) &&
      fieldAt(roadField, hit.x + hit.f.nx * 0.3, hit.z + hit.f.nz * 0.3) < 0.1
    )
      continue;
    items.push({ type: "sign_wall", variant: SIGN_VARIANT + posts.length, x, z, heading: round(facing, 1000) });
    return true;
  }
  return false;
}
function pole(p: Planned): boolean {
  for (const back of [0, 1, 2, -1, 3, 4]) {
    const at = { ...p, x: p.x - p.dx * back, z: p.z - p.dz * back };
    const d = reachSide(at, p.side, OPEN_GROUND, 12);
    if (d === null) continue;
    const x = at.x - at.dz * p.side * (d + 0.55);
    const z = at.z + at.dx * p.side * (d + 0.55);
    if (
      nearest("sign", x, z) > 1.2 &&
      place("sign", x, z, headingOf(-p.dx, -p.dz), SIGN_VARIANT + posts.length, { kerb: 0.2, on: OPEN_GROUND })
    )
      return true;
  }
  return false;
}
for (const p of planned) {
  if (p.wall ? bracket(p) : pole(p)) posts.push({ plates: p.plates, source: p.source });
  else if (!p.wall && bracket(p)) posts.push({ plates: p.plates, source: p.source, arm: p.side });
  else homeless.push(...p.plates);
}

// Plaques with the name of the street, on the first facades after each corner.
const plaques: NonNullable<PropsFile["plaques"]> = [];
const named = streets.ways.filter((w) => w.name);
const meeting = new Map<string, Set<string>>();
const vertex = (path: Ring, i: number) => `${path[i]!.toFixed(1)},${path[i + 1]!.toFixed(1)}`;
for (const { name, path } of named)
  for (let i = 0; i < path.length; i += 2)
    meeting.set(vertex(path, i), (meeting.get(vertex(path, i)) ?? new Set()).add(name));
for (const { name, path } of named)
  for (let i = 0; i < path.length; i += 2) {
    if (meeting.get(vertex(path, i))!.size < 2) continue;
    const before: Ring = [];
    for (let k = i; k >= 0; k -= 2) before.push(path[k]!, path[k + 1]!);
    for (const arm of [path.slice(i), before])
      for (const side of [1, -1] as const)
        for (let s = 3; s < Math.min(24, pathLength(arm)); s++) {
          const hit = facadeBeside(stationAt(arm, s)!, side, 14);
          if (!hit) continue;
          const [x, z] = [round(hit.x + hit.f.nx * 0.015), round(hit.z + hit.f.nz * 0.015)];
          if (
            holds(x, z) &&
            hit.f.top > sampleTerrain(terrain, x, z) + PLAQUE_HEIGHT + 0.6 &&
            !plaques.some((o) => Math.hypot(o.x - x, o.z - z) < (o.name === name ? 18 : 0.9))
          )
            plaques.push({ x, z, heading: round(headingOf(hit.f.nx, hit.f.nz), 1000), name });
          break;
        }
  }

// Street lamps: brackets on the facades of narrow streets, posts along the kerb of wide ones.
let lampSide: 1 | -1 = 1;
const lampNear = (x: number, z: number) => Math.min(nearest("lamp_wall", x, z), nearest("lamp_post", x, z));
// Reserve surveyed positions before filling gaps from the road centreline.
for (const { tags, x, z } of nodes) {
  if (tags.highway !== "street_lamp" || lampNear(x, z) < 3) continue;
  settleItem("lamp_post", x, z, (px, pz) => headingOf(...towards(roadField, px, pz)), 1);
}
for (const { path } of lines) {
  const l = pathLength(path);
  let s = 5 + random(path[0]!, path[1]!, 1) * 6;
  while (s < l) {
    const st = stationAt(path, s);
    if (!st) break;
    const gap = 22.5 + random(st.x, st.z, 2) * 5;
    const left = facadeBeside(st, -1, 16);
    const right = facadeBeside(st, 1, 16);
    const across = left && right ? left.d + right.d : Infinity;
    let done = false;
    for (const side of [lampSide, -lampSide as 1 | -1]) {
      const hit = side === 1 ? right : left;
      if (across < 12.5 && hit) {
        const x = hit.x + hit.f.nx * 0.01;
        const z = hit.z + hit.f.nz * 0.01;
        const open = [0.5, 0.95].every((d) => kindAt(x + hit.f.nx * d, z + hit.f.nz * d) !== Kind.building);
        const tall = hit.f.top - sampleTerrain(terrain, hit.x, hit.z) > 5;
        if (!open || !tall || lampNear(x, z) < 16 || !holds(round(x), round(z))) continue;
        items.push({
          type: "lamp_wall",
          variant: 0,
          x: round(x),
          z: round(z),
          heading: round(headingOf(hit.f.nx, hit.f.nz), 1000),
        });
        done = true;
      } else {
        const d = reachSide(st, side, PAVED, 16);
        if (d === null) continue;
        const x = st.x - st.dz * side * (d + 0.5);
        const z = st.z + st.dx * side * (d + 0.5);
        const paved = kindAt(st.x, st.z) === Kind.pedestrian;
        // On a pedestrian street there is no kerb: stand clear of the middle instead.
        const px = paved ? st.x - st.dz * side * 2.6 : x;
        const pz = paved ? st.z + st.dx * side * 2.6 : z;
        done =
          lampNear(px, pz) > 16 &&
          place(
            "lamp_post",
            px,
            pz,
            paved ? headingOf(st.dz * side, -st.dx * side) : headingOf(...towards(roadField, x, z)),
          );
      }
      if (done) break;
    }
    if (done) lampSide = -lampSide as 1 | -1;
    s += done ? gap : 3;
  }
}

// Bollards across the mouth of every pedestrian street that meets a carriageway.
const MOUTH = /^(pedestrian|living_street)$/;
for (const way of streets.ways) {
  if (!MOUTH.test(way.highway)) continue;
  const l = pathLength(way.path);
  for (let s = 0.5; s < l; s += 0.5) {
    const a = stationAt(way.path, s - 0.5)!;
    const b = stationAt(way.path, s)!;
    const from = kindAt(a.x, a.z);
    const to = kindAt(b.x, b.z);
    const entering = from === Kind.road && to === Kind.pedestrian;
    if (!entering && !(from === Kind.pedestrian && to === Kind.road)) continue;
    const k = entering ? 1 : -1;
    const st = stationAt(way.path, Math.min(l, Math.max(0, s + k * 0.9)))!;
    if (nearest("bollard", st.x, st.z) < 5) continue;
    for (const side of [1, -1] as const) {
      for (let d = side === 1 ? 0 : 1.6; d < 9; d += 1.6) {
        const x = st.x - st.dz * side * d;
        const z = st.z + st.dx * side * d;
        if (kindAt(x, z) !== Kind.pedestrian) break;
        place("bollard", x, z, headingOf(st.dx, st.dz), 0, { kerb: 0.2, wall: 0.6 });
      }
    }
  }
}

// Drinking fountains, bins and benches recorded in OSM.
const seat = (x: number, z: number): number => {
  const [kx, kz] = towards(roadField, x, z, 1);
  return headingOf(-kx, -kz);
};
/** Closest free spot to a surveyed point. */
function settleItem(
  type: PropType,
  x: number,
  z: number,
  heading: (x: number, z: number) => number,
  reach: number,
): boolean {
  for (let r = 0; r <= reach; r += 0.5) {
    const n = r === 0 ? 1 : Math.ceil(r * 8);
    for (let a = 0; a < n; a++) {
      const px = x + Math.cos((a / n) * Math.PI * 2) * r;
      const pz = z + Math.sin((a / n) * Math.PI * 2) * r;
      if (place(type, px, pz, heading(px, pz))) return true;
    }
  }
  return false;
}
for (const { tags, x, z } of nodes) {
  if (tags.amenity === "drinking_water" || tags.man_made === "water_tap") {
    if (nearest("fountain", x, z) > 8)
      settleItem("fountain", x, z, (px, pz) => headingOf(...towards(roadField, px, pz, 1)), 3);
  } else if (tags.amenity === "bench") {
    const facing =
      tags.direction && Number.isFinite(Number(tags.direction)) ? (-Number(tags.direction) * Math.PI) / 180 : null;
    settleItem("bench", x, z, facing === null ? seat : () => facing, 2);
  } else if (tags.amenity === "waste_basket") settleItem("bin", x, z, seat, 2);
}

// Container groups: the recycling points of OSM, then one every hundred metres or so of roomy pavement.
let groups = 0;
function containerGroup(x: number, z: number, reach: number): boolean {
  return kerbSpot(x, z, 1.05, reach, (px, pz, h) => {
    if (fieldAt(wallField, px, pz) < 2.7) return false;
    const mark = items.length;
    const ux = Math.cos(h);
    const uz = -Math.sin(h);
    // The hatch faces the pavement; the lorry lifts from the road side.
    for (let k = 0; k < 4; k++) {
      const s = (k - 1.5) * 1.98;
      const cx = px + ux * s;
      const cz = pz + uz * s;
      const fix = fieldAt(roadField, cx, cz) - 1.05;
      const [kx, kz] = towards(roadField, cx, cz);
      place("container", cx + kx * fix, cz + kz * fix, headingOf(-kx, -kz), k, { kerb: 0.25, wall: 1.3 });
    }
    if (items.length - mark >= 2) {
      groups++;
      return true;
    }
    for (const it of items.splice(mark))
      stampBox(obstacles, it.x, it.z, it.heading, FOOTPRINT.container[0] + 0.02, FOOTPRINT.container[1] + 0.02, 0);
    return false;
  });
}
for (const { tags, x, z } of nodes) {
  if (tags.amenity === "recycling" && nearest("container", x, z) > 15) containerGroup(x, z, 14);
}
for (const { path } of lines) {
  const l = pathLength(path);
  for (let s = 20; s < l - 12; s += 12) {
    const st = stationAt(path, s);
    if (!st || kindAt(st.x, st.z) !== Kind.road || nearest("container", st.x, st.z) < 85) continue;
    for (const side of [1, -1] as const) {
      const d = reachSide(st, side, [Kind.sidewalk], 14);
      if (d !== null && containerGroup(st.x - st.dz * side * (d + 1), st.z + st.dx * side * (d + 1), 4)) break;
    }
  }
}

// Terraces in front of the bars and restaurants that open onto pedestrian ground, and on squares.
const FOOD = /^(cafe|bar|restaurant|pub|fast_food|ice_cream)$/;
const SPACING = 3.1;
/** Free middle of a pedestrian street that service vehicles need. */
function onLane(x: number, z: number, half: number): boolean {
  return streets.ways.some((w) => {
    if (w.highway === "footway" || w.highway === "steps") return false;
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      if (segmentDistance(x, z, w.path[i]!, w.path[i + 1]!, w.path[i + 2]!, w.path[i + 3]!) < half) return true;
    }
    return false;
  });
}
function terrace(x: number, z: number, sets: number, reach: number): number {
  const canopy = Math.floor(random(x, z, 7) * 4);
  const spots: { x: number; z: number; d: number }[] = [];
  // Rows follow the closest facade.
  const [wx, wz] = towards(wallField, x, z, 1.5);
  const ax = wx === 0 && wz === 0 ? 1 : wx;
  const az = wx === 0 && wz === 0 ? 0 : wz;
  for (let i = -6; i <= 6; i++) {
    for (let j = -6; j <= 6; j++) {
      const px = x + (ax * i - az * j) * SPACING;
      const pz = z + (az * i + ax * j) * SPACING;
      const d = Math.hypot(px - x, pz - z);
      if (d <= reach) spots.push({ x: px, z: pz, d });
    }
  }
  spots.sort((a, b) => a.d - b.d);
  let placed = 0;
  for (const s of spots) {
    if (placed >= sets) break;
    if (kindAt(s.x, s.z) !== Kind.pedestrian || onLane(s.x, s.z, 3)) continue;
    const turn = headingOf(ax, az) + (random(s.x, s.z, 8) - 0.5) * 0.5;
    if (place("terrace_set", s.x, s.z, turn, canopy, { on: [Kind.pedestrian], wall: 1.3, kerb: 1 })) placed++;
  }
  return placed;
}
for (const { tags, x, z } of nodes) {
  if (FOOD.test(tags.amenity ?? "")) terrace(x, z, 3 + Math.floor(random(x, z, 9) * 4), 13);
}
const squares = osm.areas.filter(
  (a) =>
    (a.tags.place === "square" || a.tags.highway === "pedestrian" || a.tags.leisure === "park") &&
    a.ring.every((v) => Math.abs(v) < HALF),
);
for (const square of squares) {
  const [cx, cz] = centroid(square.ring);
  if (nearest("terrace_set", cx, cz) > 25) terrace(cx + 7, cz + 4, 5, 14);
}

// Benches, bins, planters and lamps on squares and along roomy pedestrian ground and pavements.
for (let gz = -HALF + 4; gz < HALF - 4; gz += 4) {
  for (let gx = -HALF + 4; gx < HALF - 4; gx += 4) {
    const x = gx + (random(gx, gz, 11) - 0.5) * 2.4;
    const z = gz + (random(gx, gz, 12) - 0.5) * 2.4;
    const at = kindAt(x, z);
    if (at !== Kind.pedestrian && at !== Kind.sidewalk) continue;
    const wall = fieldAt(wallField, x, z);
    const road = fieldAt(roadField, x, z);
    if (at === Kind.pedestrian && wall > 4 && !onLane(x, z, 2.4)) {
      if (lampNear(x, z) > 20) place("lamp_post", x, z, headingOf(...towards(wallField, x, z, 2)) + Math.PI);
      else if (nearest("bench", x, z) > 9) {
        // Benches turn their back to the wall or the traffic and look into the square.
        const field = wall < road ? wallField : roadField;
        const [bx, bz] = towards(field, x, z, 1.5);
        place("bench", x, z, headingOf(-bx, -bz));
      } else if (nearest("planter", x, z) > 14)
        place("planter", x, z, random(x, z, 13) * 6.28, Math.floor(random(x, z, 14) * 3));
      else if (nearest("bin", x, z) > 26) place("bin", x, z, random(x, z, 15) * 6.28);
    } else if (at === Kind.sidewalk && wall + road > 3.6) {
      if (nearest("bench", x, z) > 34)
        kerbSpot(x, z, 0.75, 3, (px, pz, h) => place("bench", px, pz, h + Math.PI, 0, { kerb: 0.3 }));
      if (nearest("bin", x, z) > 38) kerbSpot(x, z, 0.5, 3, (px, pz, h) => place("bin", px, pz, h, 0, { kerb: 0.2 }));
    }
  }
}

// Bins and hydrants near corners of ordinary pavements; manholes down the middle of the carriageways.
for (const { path } of lines) {
  const l = pathLength(path);
  for (let s = 9; s < l; s += 9) {
    const st = stationAt(path, s)!;
    const on = kindAt(st.x, st.z);
    if (on === Kind.road && nearest("manhole", st.x, st.z) > 32) {
      const side = random(st.x, st.z, 16) < 0.5 ? 0.7 : -0.7;
      place("manhole", st.x - st.dz * side, st.z + st.dx * side, headingOf(st.dx, st.dz), 0, {
        on: [Kind.road],
        kerb: 0,
        wall: 1,
        strip: false,
      });
    }
    const right = (random(st.x, st.z, 17) < 0.5 ? 1 : -1) as 1 | -1;
    const d = reachSide(st, right, PAVED, 14);
    if (d === null || on !== Kind.road) continue;
    const x = st.x - st.dz * right * (d + 0.5);
    const z = st.z + st.dx * right * (d + 0.5);
    if (nearest("bin", x, z) > 42) kerbSpot(x, z, 0.45, 2, (px, pz, h) => place("bin", px, pz, h, 0, { kerb: 0.15 }));
    if (nearest("hydrant", x, z) > 150)
      kerbSpot(x, z, 0.4, 2, (px, pz, h) => place("hydrant", px, pz, h, 0, { kerb: 0.15 }));
  }
}

// ---------------------------------------------------------------- walking strip over the finished layout

const underfoot = (it: PropsFile["items"][number]) =>
  it.type !== "manhole" && it.type !== "lamp_wall" && it.type !== "sign_wall";
const treesOnly = new Uint8Array(N * N);
for (const t of trees) stampBox(treesOnly, t.x, t.z, 0, 0.3, 0.3, 1);
let everything = treesOnly;
function layOut(): void {
  everything = treesOnly.slice();
  for (const it of items) if (underfoot(it)) stampBox(everything, it.x, it.z, it.heading, ...FOOTPRINT[it.type], 1);
}
/** Whether people who could pass this spot before there was any furniture no longer can. */
function cutsStrip(it: PropsFile["items"][number]): boolean {
  const center = cellAt(it.x, it.z);
  const before = strips(center, (i) => treesOnly[i] === 1);
  const after = strips(center, (i) => everything[i] === 1);
  for (let id = 1; id < before.sizes.length; id++) {
    if (before.sizes[id]! * CELL * CELL < 2) continue;
    const pieces = new Map<number, number>();
    for (let i = 0; i < before.label.length; i++) {
      const a = after.label[i]!;
      if (before.label[i] === id && a) pieces.set(a, (pieces.get(a) ?? 0) + 1);
    }
    const large = [...pieces.values()].filter((v) => v * CELL * CELL > 2);
    if (large.length > 1 || Math.max(0, ...pieces.values()) < before.sizes[id]! * 0.3) return true;
  }
  return false;
}
// Items that were fine one by one can close a passage together. Signals stay: the street needs them.
layOut();
let removed = 0;
// One removal can join two pieces so that another thing now cuts them.
for (let last = -1; last !== removed;) {
  last = removed;
  for (let k = items.length - 1; k >= 0; k--) {
    const it = items[k]!;
    if (!underfoot(it) || it.type === "signal" || !cutsStrip(it)) continue;
    items.splice(k, 1);
    removed++;
    layOutAround(it);
  }
}
function layOutAround(gone: PropsFile["items"][number]): void {
  stampBox(everything, gone.x, gone.z, gone.heading, FOOTPRINT[gone.type][0] + 0.02, FOOTPRINT[gone.type][1] + 0.02, 0);
  for (const t of trees) if (Math.hypot(t.x - gone.x, t.z - gone.z) < 4) stampBox(everything, t.x, t.z, 0, 0.3, 0.3, 1);
  for (const it of items) {
    if (underfoot(it) && Math.hypot(it.x - gone.x, it.z - gone.z) < 6)
      stampBox(everything, it.x, it.z, it.heading, ...FOOTPRINT[it.type], 1);
  }
}

// ---------------------------------------------------------------- output and checks

const file: PropsFile = { trees, items, posts, plaques };
await Bun.write(`${WORLD}/props.json`, JSON.stringify(file));

const tally = (values: string[]) => {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
};
console.log("trees", trees.length, tally(trees.map((t) => t.species)), treeLog);
console.log("removed for closing a passage together", removed);
console.log("items", items.length, tally(items.map((i) => i.type)), "container groups", groups);
console.log(
  "poles by source",
  tally(posts.map((p) => p.source)),
  "plaques",
  plaques.length,
  "plates without a place",
  homeless.length,
  tally(homeless),
);

// Checked against the source polygons and the finished layout, not the masks used while placing.
const problems: Record<string, number> = {
  "tree on a carriageway": trees.filter((t) => [Kind.road, Kind.parking].some((k) => k === kindAt(t.x, t.z))).length,
  "tree inside a building": trees.filter((t) => kindAt(t.x, t.z) === Kind.building).length,
  "item touching a carriageway": 0,
  "item inside a building": 0,
  "item on a crossing": 0,
  "wall lamp off its facade": 0,
  "wall lamp facing the wall": 0,
  "walking strip cut": 0,
};
layOut();
const cut: string[] = [];
for (const it of items) {
  if (it.type === "lamp_wall") {
    const near = [...facadesAround(it.x, it.z)].some((f) => segmentDistance(it.x, it.z, f.ax, f.az, f.bx, f.bz) < 0.05);
    if (!near) problems["wall lamp off its facade"]!++;
    if (kindAt(it.x - Math.sin(it.heading) * 0.8, it.z - Math.cos(it.heading) * 0.8) === Kind.building)
      problems["wall lamp facing the wall"]!++;
    continue;
  }
  if (it.type === "manhole" || it.type === "sign_wall") continue;
  const under = corners(it.x, it.z, it.heading, ...FOOTPRINT[it.type]).map(([x, z]) => cellAt(x, z));
  if (under.some((i) => kind[i] === Kind.road || kind[i] === Kind.parking)) problems["item touching a carriageway"]!++;
  if (under.some((i) => kind[i] === Kind.building)) problems["item inside a building"]!++;
  if (under.some((i) => crossingMask[i])) problems["item on a crossing"]!++;
  if (it.type !== "signal" && cutsStrip(it)) {
    problems["walking strip cut"]!++;
    cut.push(`${it.type} ${it.x},${it.z}`);
  }
}
console.log("checks", problems);
if (cut.length > 0) console.log("cut", cut.slice(0, 12));
const lamps = items.filter((i) => i.type === "lamp_wall" || i.type === "lamp_post");
const gaps = lamps
  .map((a) => Math.min(...lamps.filter((b) => b !== a).map((b) => Math.hypot(a.x - b.x, a.z - b.z))))
  .sort((a, b) => a - b);
console.log(
  "lamp to nearest lamp, m: p10",
  gaps[Math.floor(gaps.length * 0.1)]?.toFixed(1),
  "median",
  gaps[gaps.length >> 1]?.toFixed(1),
  "p90",
  gaps[Math.floor(gaps.length * 0.9)]?.toFixed(1),
);
console.log("rejections", Object.fromEntries([...rejected].sort((a, b) => b[1] - a[1]).slice(0, 14)));
