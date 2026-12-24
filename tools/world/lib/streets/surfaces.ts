import sharp from "sharp";
import { HALF, type Ring, type StreetWay, type Surface, type SurfaceKind, type SurfaceMaterial } from "@arraona/shared";
import { bounds, inPolygon, type Polygon, signedArea } from "../buildings/geom";
import { CELL_CACHE, ORIGIN, WIDE } from "../cell";
import { CELL, GRID, Ink } from "./sources/btm";
import { download } from "./sources/fetch";
import { regularize } from "./features/kerbs";
import type { OsmArea, OsmWay } from "./sources/osm";
import { dilate, fillRings, flood, type Mask, trace } from "./sources/raster";
import { areaOf, intersect, offset, polygonsOf, type Region, regionOf, subtract, union, unionOf } from "./region";
import { components, index, type Roads, type Sample, simplify, stamp } from "./roads";

/** Narrower than twice this is a drawing mismatch between city map and cadastre, not a surface. */
const THIN = 0.2;
/** A patch of ground larger than this is not one yard with one floor: the orthophoto tells its parts, square metres. */
const COUNTRY = 2500;
/** Parts of open country smaller than this take the ground around them, square metres. */
const SPOT = 60;
/** What is left between them is a yard or a path if it touches a building or is larger than this, square metres. */
const LEFTOVER = 900;
/** Paving further than this from any carriageway is a sidewalk only if it looks paved, metres. */
const VERGE = 6;
/** Open ground this far from any public surface is a patio even without a wall on the map. */
const SETBACK = 60;
const CRUMB = 0.05;

/** What a lane takes of a car park that it runs across is carriageway. */
export function openLots(surfaces: Surface[], lanes: StreetWay[]): Surface[] {
  const lots = surfaces.filter((s) => s.kind === "parking");
  const strips: Polygon[] = [];
  for (const { path, width } of lanes) {
    const half = width / 2 + 0.3;
    const pieces: Polygon[] = [];
    let crosses = false;
    for (let i = 0; i + 3 < path.length; i += 2) {
      const [ax, az, bx, bz] = path.slice(i, i + 4) as [number, number, number, number];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      const [ux, uz] = [((bx - ax) / length) * half, ((bz - az) / length) * half];
      pieces.push({
        ring: [
          ax - ux - uz,
          az - uz + ux,
          ax - ux + uz,
          az - uz - ux,
          bx + ux + uz,
          bz + uz - ux,
          bx + ux - uz,
          bz + uz + ux,
        ],
        holes: [],
      });
      for (let s = 0; s < length && !crosses; s += 0.5) {
        const [x, z] = [ax + ((bx - ax) * s) / length, az + ((bz - az) * s) / length];
        crosses = lots.some((lot) => inPolygon(lot, x, z));
      }
    }
    if (crosses) strips.push(...pieces);
  }
  if (!strips.length) return surfaces;
  const strip = unionOf(strips);
  return surfaces.flatMap((s) => {
    if (s.kind !== "parking") return [s];
    const lot = regionOf([s.ring, ...s.holes]);
    const taken = polygonsOf(intersect(lot, strip));
    if (!taken.length) return [s];
    return [
      ...polygonsOf(subtract(lot, strip)).map((p) => ({ ...s, ...p })),
      ...taken.map((p) => ({ ...s, ...p, kind: "road" as const })),
    ];
  });
}

export interface Inputs {
  ink: Uint8Array;
  roads: Roads;
  pedestrian: Map<OsmWay, Sample[]>;
  areas: OsmArea[];
  buildings: Polygon[];
  parcels: Polygon[];
  passages?: Region;
}

interface Layer {
  kind: SurfaceKind;
  material: SurfaceMaterial | ((p: Polygon) => SurfaceMaterial);
  region: Region;
}

export interface Built {
  surfaces: Surface[];
  buildings: Region;
  road: Region;
}

const square = regionOf([[-WIDE, -WIDE, WIDE, -WIDE, WIDE, WIDE, -WIDE, WIDE]]);

/** Everything the ground of the cell and its margin is made of, before it is cut at the borders. */
export async function buildSurfaces(input: Inputs): Promise<Built> {
  const { ink, roads, areas } = input;
  const { tone, tones } = await groundTone();
  const near = (a: Polygon) => {
    const b = bounds(a.ring);
    return b.x1 > -WIDE && b.x0 < WIDE && b.z1 > -WIDE && b.z0 < WIDE;
  };
  const buildings = subtract(intersect(footprints(input.buildings.filter(near)), square), input.passages ?? []);
  const free = subtract(square, buildings);
  const pick = (test: (t: Record<string, string>) => boolean): Region => {
    const found = areas.filter((a) => near(a) && test(a.tags));
    return found.length ? unionOf(found) : [];
  };

  // Closing first joins what symbols and thin lines cut apart.
  const joined = offset(offset(roads.asphalt, 0.6), -0.6);
  const traced = withoutHoles(tidy(joined, 0.35), 6);
  const asphalt = regionOf(polygonsOf(traced).flatMap((p) => [p.ring, ...p.holes].map(regularize)));
  const road = intersect(union(asphalt, input.passages ?? []), free);
  const roadMask = maskOf(union(asphalt, input.passages ?? []));
  const [strips, stripRoad] = pedestrianMasks(input, roadMask);
  const plazas = pick(
    (t) => t.highway === "pedestrian" || (t.place === "square" && t.leisure !== "park" && t.landuse === undefined),
  );
  const parks = pick((t) => t.leisure === "park" || t.leisure === "garden" || t.landuse === "village_green");
  const grass = pick((t) => t.landuse === "grass" || t.natural === "scrub");
  const wild = pick(
    (t) =>
      /^(meadow|forest|farmland|orchard|vineyard|greenfield)$/.test(t.landuse ?? "") ||
      /^(wood|grassland|heath)$/.test(t.natural ?? ""),
  );
  const pitches = pick((t) => /^(pitch|track)$/.test(t.leisure ?? ""));
  const parking = pick((t) => t.amenity === "parking" && t.parking === "surface");

  const pedestrian = union(plazas, regionOf(trace(strips).map((r) => simplify(r, 0.12))));
  const privateLand = subtract(privateGround(input, roadMask, [plazas, parks, parking]), offset(asphalt, 0.5));
  const beds = subtract(plantedBeds(ink, stripRoad), offset(asphalt, 0.3));
  const planted = (p: Polygon): SurfaceMaterial => (tone(p) === "grass" ? "grass" : "soil");
  const layers: Layer[] = [
    { kind: "road", material: "asphalt", region: road },
    { kind: "parking", material: "asphalt", region: tidy(parking, THIN) },
    { kind: "court", material: tone, region: subtract(pitches, offset(asphalt, 0.8)) },
    { kind: "green", material: "grass", region: subtract(grass, offset(asphalt, 0.8)) },
    { kind: "green", material: planted, region: subtract(subtract(wild, offset(asphalt, 2)), parks) },
    { kind: "green", material: planted, region: beds },
    { kind: "green", material: "soil", region: subtract(subtract(parks, offset(asphalt, 3)), privateLand) },
    { kind: "pedestrian", material: "stone", region: tidy(pedestrian, THIN) },
    { kind: "court", material: tone, region: tidy(privateLand, THIN) },
  ];

  let rest = free;
  const slivers: Polygon[] = [];
  const kept: Layer[] = [];
  const add = (layer: Layer, region: Region) => {
    const solid =
      layer.kind === "road" ? region : intersect(offset(offset(region, -THIN / 2), THIN / 2 + 0.02), region);
    const big = keepLarger(solid, 0.5);
    kept.push({ ...layer, region: big });
    return big;
  };
  for (const layer of layers) rest = subtract(rest, add(layer, intersect(layer.region, rest)));
  // What is left is paving: raised beside a kerb, level with the ground where no carriageway touches it.
  const curb = dilate(roadMask, 4);
  const raised: Polygon[] = [];
  const level: Polygon[] = [];
  for (const p of polygonsOf(rest)) {
    const a = netArea(p);
    if (a < 0.5 || areaOf(offset(regionOf([p.ring, ...p.holes]), -THIN / 2)) < 0.02 * a) slivers.push(p);
    else if (touches(p, curb)) raised.push(p);
    else level.push(p);
  }
  kept.push({ kind: "sidewalk", material: "panot", region: raised.length ? unionOf(raised) : [] });
  kept.push({ kind: "court", material: "concrete", region: level.length ? unionOf(level) : [] });
  mergeSlivers(kept, slivers);
  const paved = union(offset(asphalt, VERGE), offset(pedestrian, 0.5));
  const beside = dilate(maskOf(buildings), 8);
  const surfaces: Surface[] = kept.flatMap((l) =>
    polygonsOf(l.region).flatMap((p): Surface[] => {
      const material = typeof l.material === "string" ? l.material : l.material(p);
      if (l.kind === "green" && material === "soil") return splitOpen(p, tones);
      if (netArea(p) < COUNTRY || (l.kind !== "court" && l.kind !== "sidewalk"))
        return [{ kind: l.kind, material, ...p }];
      const whole = regionOf([p.ring, ...p.holes]);
      const open = l.kind === "sidewalk" ? keepLarger(subtract(whole, paved), COUNTRY / 4) : whole;
      const parts = (["grass", "soil"] as const).map((m) => ({
        m,
        region: keepLarger(intersect(open, tones[m]), SPOT),
      }));
      const rest = parts.reduce((left, { region }) => subtract(left, region), whole);
      return [
        ...parts.flatMap(({ m, region }) =>
          polygonsOf(region).map((q): Surface => ({ kind: "green", material: m, ...q })),
        ),
        ...polygonsOf(rest).map((q): Surface => {
          if (l.kind === "sidewalk") return { kind: l.kind, material, ...q };
          const shade = parts.some((k) => k.region.length) && netArea(q) < LEFTOVER && !touches(q, beside);
          return shade ? { kind: "green", material: "soil", ...q } : { kind: "court", material: "concrete", ...q };
        }),
      ];
    }),
  );
  return { surfaces: node(surfaces), buildings, road };
}

/** Meadows, woods and fields are green in some places and bare in others, whatever the map calls the whole of them. */
export function splitOpen(p: Polygon, tones: GroundTone["tones"]): Surface[] {
  if (netArea(p) < COUNTRY) return [{ kind: "green", material: "soil", ...p }];
  const whole = regionOf([p.ring, ...p.holes]);
  const grown = keepLarger(intersect(whole, tones.grass), SPOT);
  return [
    ...polygonsOf(grown).map((q): Surface => ({ kind: "green", material: "grass", ...q })),
    ...polygonsOf(subtract(whole, grown)).map((q): Surface => ({ kind: "green", material: "soil", ...q })),
  ];
}

/** Union of the buildings without hairline gaps between neighbours, drawn in 3 cm so the ground ends under the walls. */
function footprints(buildings: Polygon[]): Region {
  const joined = offset(offset(unionOf(buildings), 0.15, false), -0.18, false);
  return regionOf(polygonsOf(joined).flatMap((p) => [p.ring, ...p.holes].map((r) => simplify(r, 0.03))));
}

/** Rounds away spikes and notches narrower than 2r. */
function tidy(a: Region, r: number): Region {
  if (!a.length) return a;
  const opened = offset(offset(a, -r), 2 * r);
  return keepLarger(offset(opened, -r), 1);
}

/** Manholes and lettering leave holes in the carriageway that no traffic island is small enough to match. */
function withoutHoles(a: Region, below: number): Region {
  return unionOf(polygonsOf(a).map((p) => ({ ring: p.ring, holes: p.holes.filter((h) => -signedArea(h) >= below) })));
}

function keepLarger(a: Region, area: number): Region {
  const big = polygonsOf(a).filter((p) => netArea(p) >= area);
  return big.length ? unionOf(big) : [];
}

const netArea = (p: Polygon): number => signedArea(p.ring) + p.holes.reduce((s, h) => s + signedArea(h), 0);

function touches(p: Polygon, mask: Mask): boolean {
  for (const r of [p.ring, ...p.holes])
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const n = Math.ceil(Math.hypot(r[i]! - r[j]!, r[i + 1]! - r[j + 1]!) / 0.3) || 1;
      for (let k = 0; k < n; k++) {
        const at = index(r[j]! + ((r[i]! - r[j]!) * k) / n, r[j + 1]! + ((r[i + 1]! - r[j + 1]!) * k) / n);
        if (at >= 0 && mask[at]) return true;
      }
    }
  return false;
}

function maskOf(a: Region): Mask {
  const m = new Uint8Array(GRID * GRID);
  for (const p of polygonsOf(a)) fillRings([p.ring, ...p.holes], (i) => (m[i] = 1));
  return m;
}

/** Full width of pedestrian streets, plus the flush margins of single-platform streets. */
function pedestrianMasks({ roads, pedestrian }: Inputs, road: Mask): [strips: Mask, both: Mask] {
  const strips = new Uint8Array(road.length);
  for (const line of pedestrian.values())
    for (let i = 0; i + 1 < line.length; i++) stamp(strips, line[i]!, line[i + 1]!, (side) => side.reach);
  for (const line of roads.samples.values())
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, b] = [line[i]!, line[i + 1]!];
      if (a.left.edge === "kerb" && a.right.edge === "kerb") continue;
      stamp(strips, a, b, (side) => (side.edge === "kerb" ? 0 : Math.min(side.facade + 0.6, side.reach + 5)));
    }
  const both = strips.slice();
  for (let i = 0; i < road.length; i++) if (road[i]) both[i] = 1;
  return [strips, both];
}

/** Parcel ground that no open path joins to the street within a few metres. */
function privateGround({ ink, parcels }: Inputs, road: Mask, open: Region[]): Region {
  const owned = new Uint8Array(ink.length);
  for (const p of parcels) fillRings([p.ring, ...p.holes], (i) => (owned[i] = 1));
  for (const region of open) for (const p of polygonsOf(region)) fillRings([p.ring, ...p.holes], (i) => (owned[i] = 0));
  const wall = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++)
    if (ink[i] === Ink.Dark || ink[i] === Ink.Building || ink[i] === Ink.Pale) wall[i] = 1;
  const passable = dilate(wall, 3);
  for (let i = 0; i < passable.length; i++) passable[i]! ^= 1;
  function* seeds() {
    for (let i = 0; i < owned.length; i += 3) if (!owned[i] && !road[i]) yield i;
  }
  // A setback open to the street belongs to the sidewalk; deep ground behind it does not.
  const reached = flood(passable, seeds());
  components(
    reached.map((v, i) => (v && owned[i] ? 1 : 0)),
    (cells) => {
      if (cells.length * CELL ** 2 > SETBACK) for (const i of cells) reached[i] = 0;
    },
  );
  const street = dilate(reached, 4);
  for (let i = 0; i < owned.length; i++) if (street[i]) owned[i] = 0;
  return tidy(regionOf(trace(owned).map((r) => simplify(r, 0.12))), 0.25);
}

/** Beds the city map outlines in green inside pedestrian space; lone circles are tree crowns. */
function plantedBeds(ink: Uint8Array, within: Mask): Region {
  const wall = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) if (ink[i] === Ink.Green) wall[i] = 1;
  const inner = dilate(wall, 1);
  const outside = new Uint8Array(ink.length);
  for (let i = 0; i < ink.length; i++) outside[i] = inner[i] ? 0 : 1;
  const beds = new Uint8Array(ink.length);
  components(outside, (cells) => {
    const area = cells.length * CELL ** 2;
    if (area < 6 || area > 400) return;
    let inPublic = 0;
    for (const i of cells) inPublic += within[i]!;
    if (inPublic < cells.length * 0.9) return;
    for (const i of cells) beds[i] = 1;
  });
  return tidy(regionOf(trace(dilate(beds, 1)).map((r) => simplify(r, 0.15))), 0.5);
}

interface GroundTone {
  /** Colour under a polygon in the ICGC orthophoto, reduced to a ground material. */
  tone: (p: Polygon) => SurfaceMaterial;
  /** Where open country looks green and where it looks like earth. The shade of trees is green too. */
  tones: Record<"grass" | "soil", Region>;
}

export async function groundTone(): Promise<GroundTone> {
  const { e, n } = ORIGIN;
  const size = 4000;
  const path = await download(
    `${CELL_CACHE}/streets_ortho.jpg`,
    "https://geoserveis.icgc.cat/servei/catalunya/orto-territorial/wms?service=WMS&version=1.1.1&request=GetMap" +
      `&layers=ortofoto_color_vigent&styles=&srs=EPSG:25831&format=image/jpeg&width=${size}&height=${size}` +
      `&bbox=${e - HALF},${n - HALF},${e + HALF},${n + HALF}`,
  );
  const { data } = await sharp(path).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  // Squares of 2 m, each with the look of the 10 m around it, so that a tree or a path does not end as a chequerboard.
  const side = 2;
  const count = (2 * HALF) / side;
  const small = await sharp(path).removeAlpha().resize(count, count, { kernel: "cubic" }).blur(1.2).raw().toBuffer();
  const look = new Uint8Array(count * count);
  for (let i = 0; i < look.length; i++) {
    const [r, g, b] = [small[3 * i]!, small[3 * i + 1]!, small[3 * i + 2]!];
    const dark = r + g + b < 230;
    if ((g >= r - 3 && g > b + 8) || (dark && g >= b)) look[i] = 1;
    else if (r > g + 6 && r > b + 22) look[i] = 2;
  }
  const looksLike = (value: number): Region => {
    const rows: Polygon[] = [];
    const reach = WIDE - HALF;
    const at = (k: number, outer: 1 | -1) => (k === (outer < 0 ? 0 : count) ? outer * (HALF + reach) : k * side - HALF);
    for (let row = 0; row < count; row++)
      for (let c = 0; c < count; c++) {
        if (look[row * count + c] !== value) continue;
        const from = c;
        while (c < count && look[row * count + c] === value) c++;
        const [x0, x1] = [at(from, -1), at(c, 1)];
        const [z0, z1] = [at(row, -1), at(row + 1, 1)];
        rows.push({ ring: [x0, z0, x1, z0, x1, z1, x0, z1], holes: [] });
      }
    if (!rows.length) return [];
    const smooth = offset(offset(unionOf(rows), -1.4), 1.4);
    return regionOf(polygonsOf(smooth).flatMap((p) => [p.ring, ...p.holes].map((r) => simplify(r, 0.5))));
  };
  const tones = { grass: looksLike(1), soil: looksLike(2) };

  const tone = (p: Polygon): SurfaceMaterial => {
    const all = bounds(p.ring);
    const inside = (v: number) => Math.min(HALF, Math.max(-HALF, v));
    const b = { x0: inside(all.x0), x1: inside(all.x1), z0: inside(all.z0), z1: inside(all.z1) };
    const step = Math.max(0.5, Math.sqrt(((b.x1 - b.x0) * (b.z1 - b.z0)) / 400));
    let green = 0;
    let earth = 0;
    let count = 0;
    for (let z = b.z0 + step / 2; z < b.z1; z += step)
      for (let x = b.x0 + step / 2; x < b.x1; x += step) {
        if (!inPolygon(p, x, z)) continue;
        const col = Math.min(size - 1, Math.max(0, Math.floor(((x + HALF) * size) / (2 * HALF))));
        const row = Math.min(size - 1, Math.max(0, Math.floor(((z + HALF) * size) / (2 * HALF))));
        const i = (row * size + col) * 3;
        const [r, g, bl] = [data[i]!, data[i + 1]!, data[i + 2]!];
        count++;
        if (g >= r && g > bl + 12) green++;
        else if (r > g + 12 && r > bl + 35) earth++;
      }
    if (count && green / count > 0.4) return "grass";
    if (count && earth / count > 0.5) return "soil";
    return "concrete";
  };
  return { tone, tones };
}

/** Gives each sliver to the surface that surrounds most of it. */
function mergeSlivers(layers: Layer[], slivers: Polygon[]): void {
  const label = new Uint8Array(GRID * GRID);
  layers.forEach((l, k) => {
    for (const p of polygonsOf(l.region)) fillRings([p.ring, ...p.holes], (i) => (label[i] = k + 1));
  });
  const given = layers.map((): Polygon[] => []);
  for (const p of slivers) {
    const votes = new Float64Array(layers.length + 1);
    const r = p.ring;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const l = Math.hypot(r[i]! - r[j]!, r[i + 1]! - r[j + 1]!);
      const x = (r[i]! + r[j]!) / 2;
      const z = (r[i + 1]! + r[j + 1]!) / 2;
      for (const d of [-0.15, 0.15]) {
        const at = index(x + ((r[i + 1]! - r[j + 1]!) / (l || 1)) * d, z - ((r[i]! - r[j]!) / (l || 1)) * d);
        if (at >= 0) votes[label[at]!]! += l;
      }
    }
    votes[0] = 0;
    const best = votes.indexOf(Math.max(...votes));
    // Enclosed by walls on all sides: a light shaft.
    given[best > 0 ? best - 1 : layers.length - 1]!.push(p);
  }
  layers.forEach((l, k) => {
    if (given[k]!.length) l.region = union(l.region, unionOf(given[k]!));
  });
}

/** Boolean operations on a centimetre grid leave needles behind; no wall or kerb runs around so little ground. */
export function withoutCrumbs(s: Surface): Surface[] {
  const holes = s.holes.filter((h) => signedArea(h) < -0.01);
  return netArea({ ring: s.ring, holes }) >= CRUMB ? [{ ...s, holes }] : [];
}

/** Inserts every vertex that touches another surface's edge into that edge, so shared borders have no cracks. */
export function node(surfaces: Surface[]): Surface[] {
  const cell = 5;
  const key = (x: number, z: number) => Math.floor((x + WIDE) / cell) * 1000 + Math.floor((z + WIDE) / cell);
  const grid = new Map<number, [number, number][]>();
  const seen = new Set<string>();
  const rings = (s: Surface): Ring[] => [s.ring, ...s.holes];
  for (const s of surfaces)
    for (const r of rings(s))
      for (let i = 0; i < r.length; i += 2) {
        const id = `${r[i]},${r[i + 1]}`;
        if (seen.has(id)) continue;
        seen.add(id);
        const k = key(r[i]!, r[i + 1]!);
        const bucket = grid.get(k);
        if (bucket) bucket.push([r[i]!, r[i + 1]!]);
        else grid.set(k, [[r[i]!, r[i + 1]!]]);
      }
  const refine = (r: Ring): Ring => {
    const out: Ring = [];
    for (let i = 0; i < r.length; i += 2) {
      const [ax, az, bx, bz] = [r[i]!, r[i + 1]!, r[(i + 2) % r.length]!, r[(i + 3) % r.length]!];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz;
      // Snapping a corner to the cell border can collapse an edge. It has no vertices to insert.
      if (l2 === 0) continue;
      out.push(ax, az);
      const found: [number, number, number][] = [];
      for (
        let gx = Math.floor((Math.min(ax, bx) + WIDE - 0.02) / cell);
        gx <= (Math.max(ax, bx) + WIDE + 0.02) / cell;
        gx++
      )
        for (
          let gz = Math.floor((Math.min(az, bz) + WIDE - 0.02) / cell);
          gz <= (Math.max(az, bz) + WIDE + 0.02) / cell;
          gz++
        )
          for (const [x, z] of grid.get(gx * 1000 + gz) ?? []) {
            const t = ((x - ax) * dx + (z - az) * dz) / l2;
            if (t <= 0 || t >= 1 || (x === ax && z === az) || (x === bx && z === bz)) continue;
            if (Math.abs((x - ax) * dz - (z - az) * dx) <= 0.011 * Math.sqrt(l2)) found.push([t, x, z]);
          }
      found.sort((a, b) => a[0] - b[0]);
      for (const [, x, z] of found) out.push(x, z);
    }
    return out;
  };
  return surfaces.map((s) => ({ ...s, ring: refine(s.ring), holes: s.holes.map(refine) }));
}
