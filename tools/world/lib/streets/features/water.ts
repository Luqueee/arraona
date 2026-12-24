import { HALF, ORIGIN as MAP, type Ring, type Surface, type Water } from "@arraona/shared";
import { inPolygon, type Polygon, ringDistance, signedArea } from "../../buildings/geom";
import { MAP_BOX, mapCache } from "../../cell";
import { overpass } from "../sources/fetch";
import { intersect, offset, polygonsOf, type Region, regionOf, subtract, union } from "../region";
import { node } from "../surfaces";
import { toEN } from "../sources/utm";

/** Surveyed height at a whole metre of the map, if any cell knows it. */
type Ground = (x: number, z: number) => number | undefined;

/** A body of water in map coordinates. */
export interface Body extends Polygon {
  kind: Water["kind"];
  /** y of its surface; a river falls along its way. */
  level: (x: number, z: number) => number;
  /** Depth at a distance from the bank, metres. */
  depth: (d: number) => number;
  /** Every whole metre of the map that is under water. */
  each: (visit: (x: number, z: number) => void) => void;
}

interface LatLon {
  lat: number;
  lon: number;
}
interface Raw {
  id: number;
  tags?: Record<string, string>;
  geometry?: LatLon[];
  members?: { role: string; geometry?: LatLon[] }[];
}

/** Banks have a vertex at least this often, so that the sheet follows the fall of the river, metres. */
const STEP = 6;
/** The level at a place is taken from the bed this far around it, metres. */
const AROUND = 14;

/**
 * La Bassa, the round pool of Sant Oleguer: 0.60 m deep at the edge and 1.80 m in the deepest part (town council,
 * Viquipèdia). Its level, that of the paving around it, is from LiDAR; the rest is read off the ICGC orthophoto.
 */
const BASSA = {
  relation: 1772474,
  level: -65.28,
  depth: { edge: 0.6, deepest: 1.8, reach: 47 },
  beach: 5,
  /** The planted middle of the island. */
  planted: { x: 1546.7, z: 1209.2, radius: 6.5 },
  /** Paved terraces on the beach: centre, half sizes and turn in degrees. */
  terraces: [
    { x: 1620.6, z: 1241.9, half: [5.5, 4.5], turn: 38 },
    { x: 1550.7, z: 1260.4, half: [5.5, 4.5], turn: 25 },
    { x: 1539.0, z: 1160.0, half: [5.5, 4.5], turn: -35 },
    { x: 1587.0, z: 1271.0, half: [5.5, 15], turn: -14 },
    { x: 1612.0, z: 1153.5, half: [14, 11], turn: -20 },
  ],
} as const;

/** The rivers, ponds and basins of OpenStreetMap. */
export async function loadWater(ground: Ground): Promise<Body[]> {
  const { elements } = (await overpass(
    mapCache("osm-water"),
    MAP_BOX,
    "(way[natural=water];relation[natural=water];way[waterway];relation[waterway=riverbank];);out body geom;",
  )) as { elements: Raw[] };
  const bodies: Body[] = [];
  for (const { id, tags, geometry, members = [] } of elements) {
    if (tags?.natural !== "water") continue;
    const rings = (role: string) =>
      stitched(members.flatMap((m) => (m.role === role && m.geometry ? [m.geometry] : [])));
    const inner = rings("inner");
    for (const outline of geometry ? [ringOf(geometry)] : rings("outer")) {
      const ring = dense(turned(outline, 1));
      const holes = inner.filter((h) => inPolygon({ ring, holes: [] }, h[0]!, h[1]!)).map((h) => dense(turned(h, -1)));
      const shape: Polygon = { ring, holes };
      const { each, has } = metresOf(shape);
      if (id === BASSA.relation) {
        const { edge, deepest, reach } = BASSA.depth;
        bodies.push({
          kind: "pool",
          ...shape,
          each,
          level: () => BASSA.level,
          depth: (d) => edge + (deepest - edge) * Math.min(1, d / reach),
        });
        continue;
      }
      const bed: number[] = [];
      each((px, pz) => {
        const y = ground(px, pz);
        if (y !== undefined) bed.push(y);
      });
      if (!bed.length) continue;
      if (tags.water === "river")
        bodies.push({
          kind: "river",
          ...shape,
          each,
          level: riverLevel(has, ground),
          depth: (d) => Math.min(0.6, 0.12 + 0.12 * d),
        });
      else {
        const still = low(bed, 0.25) - 0.05;
        bodies.push({ kind: "pond", ...shape, each, level: () => still, depth: (d) => Math.min(1.2, 0.4 + 0.3 * d) });
      }
    }
  }
  return bodies;
}

const ringOf = (g: LatLon[]): Ring =>
  g.slice(0, -1).flatMap((p) => {
    const [e, n] = toEN(p.lat, p.lon);
    return [e - MAP.e, MAP.n - n];
  });

/** The ring with its area positive or negative, as asked. */
function turned(r: Ring, sign: 1 | -1): Ring {
  if (Math.sign(signedArea(r)) === sign) return r;
  const out: Ring = [];
  for (let i = r.length - 2; i >= 0; i -= 2) out.push(r[i]!, r[i + 1]!);
  return out;
}

/** Outlines that OpenStreetMap keeps in pieces, joined end to end. */
function stitched(pieces: LatLon[][]): Ring[] {
  const same = (a: LatLon | undefined, b: LatLon | undefined) => a?.lat === b?.lat && a?.lon === b?.lon;
  const open = pieces.filter((p) => p.length > 1);
  const out: Ring[] = [];
  while (open.length) {
    const line = open.pop()!.slice();
    while (!same(line[0], line.at(-1))) {
      const k = open.findIndex((p) => same(p[0], line.at(-1)) || same(p.at(-1), line.at(-1)));
      if (k < 0) break;
      const next = open.splice(k, 1)[0]!;
      line.push(...(same(next[0], line.at(-1)) ? next : next.toReversed()).slice(1));
    }
    if (same(line[0], line.at(-1))) out.push(ringOf(line));
  }
  return out;
}

function dense(r: Ring): Ring {
  const out: Ring = [];
  for (let i = 0; i < r.length; i += 2) {
    const [ax, az, bx, bz] = [r[i]!, r[i + 1]!, r[(i + 2) % r.length]!, r[(i + 3) % r.length]!];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / STEP));
    for (let k = 0; k < n; k++) out.push(ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n);
  }
  return out;
}

/** The whole metres inside a shape, row by row. */
function metresOf({ ring, holes }: Polygon): { each: Body["each"]; has: (x: number, z: number) => boolean } {
  const xs = ring.filter((_, i) => i % 2 === 0);
  const zs = ring.filter((_, i) => i % 2 === 1);
  const [x0, z0] = [Math.floor(Math.min(...xs)), Math.floor(Math.min(...zs))];
  const [w, h] = [Math.ceil(Math.max(...xs)) - x0 + 1, Math.ceil(Math.max(...zs)) - z0 + 1];
  const mask = new Uint8Array(w * h);
  for (let row = 0; row < h; row++) {
    const z = z0 + row;
    const cuts: number[] = [];
    for (const r of [ring, ...holes])
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const [az, bz] = [r[j + 1]!, r[i + 1]!];
        if (az > z !== bz > z) cuts.push(r[j]! + ((r[i]! - r[j]!) * (z - az)) / (bz - az));
      }
    cuts.sort((a, b) => a - b);
    for (let k = 0; k + 1 < cuts.length; k += 2)
      for (let x = Math.ceil(cuts[k]!); x <= cuts[k + 1]!; x++) mask[row * w + x - x0] = 1;
  }
  return {
    each: (visit) => mask.forEach((v, i) => v && visit(x0 + (i % w), z0 + Math.floor(i / w))),
    has: (x, z) => x >= x0 && z >= z0 && x < x0 + w && z < z0 + h && mask[(z - z0) * w + x - x0] === 1,
  };
}

/** Height below which a share of the bed lies. */
const low = (heights: number[], share: number): number =>
  heights.sort((a, b) => a - b)[Math.floor(heights.length * share)]!;

/** LiDAR sees the banks and the reeds, and little of the water: a low share of the bed around a place is its level. */
function riverLevel(has: (x: number, z: number) => boolean, ground: Ground): Body["level"] {
  const LATTICE = 4;
  const known = new Map<string, number>();
  const at = (i: number, k: number): number => {
    const key = `${i},${k}`;
    const before = known.get(key);
    if (before !== undefined) return before;
    let y = 0;
    // Where little of the bed is near, at an end or off the surveyed ground, look further.
    for (let r = AROUND; r < 300; r *= 2) {
      const found: number[] = [];
      const step = Math.ceil(r / AROUND);
      for (let dx = -r; dx <= r; dx += step)
        for (let dz = -r; dz <= r; dz += step) {
          const [x, z] = [i * LATTICE + dx, k * LATTICE + dz];
          const height = dx * dx + dz * dz <= r * r && has(x, z) ? ground(x, z) : undefined;
          if (height !== undefined) found.push(height);
        }
      if (found.length < 12) continue;
      y = low(found, 0.3);
      break;
    }
    known.set(key, y);
    return y;
  };
  return (x, z) => {
    const [i, k] = [Math.floor(x / LATTICE), Math.floor(z / LATTICE)];
    const [u, v] = [x / LATTICE - i, z / LATTICE - k];
    return (at(i, k) * (1 - u) + at(i + 1, k) * u) * (1 - v) + (at(i, k + 1) * (1 - u) + at(i + 1, k + 1) * u) * v;
  };
}

/** Bottom of the water at a place under it. */
export const bedAt = (b: Body, x: number, z: number): number =>
  b.level(x, z) - b.depth(Math.min(...[b.ring, ...b.holes].map((r) => ringDistance(r, x, z))));

export interface Patch {
  kind: Surface["kind"];
  material: Surface["material"];
  region: Region;
}
interface Centre {
  x: number;
  z: number;
}

const square = regionOf([[-HALF, -HALF, HALF, -HALF, HALF, HALF, -HALF, HALF]]);
/** The part of a shape that lies in a cell, in its own coordinates. */
const within = (rings: Ring[], { x, z }: Centre, grown = 0): Region => {
  const region = regionOf(rings.map((r) => r.map((v, i) => v - (i % 2 ? z : x))));
  return intersect(grown ? offset(region, grown) : region, square);
};

/** Ground under and around the water of a cell; where two overlap, the first counts. */
export function bedsOf(bodies: Body[], centre: Centre): Patch[] {
  return bodies
    .flatMap((b): Patch[] => {
      if (b.kind === "river")
        return [{ kind: "green", material: "soil", region: within([b.ring, ...b.holes], centre) }];
      if (b.kind === "pond")
        return [{ kind: "court", material: "concrete", region: within([b.ring, ...b.holes], centre) }];
      const { x, z, radius } = BASSA.planted;
      const planted: Ring = Array.from({ length: 24 }, (_, k) => [
        x + radius * Math.cos((k * Math.PI) / 12),
        z + radius * Math.sin((k * Math.PI) / 12),
      ]).flat();
      const terraces = BASSA.terraces.map(({ half: [a, c], turn, ...at }): Ring => {
        const [cos, sin] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
        return [
          [-a, -c],
          [a, -c],
          [a, c],
          [-a, c],
        ].flatMap(([u, v]) => [at.x + u! * cos - v! * sin, at.z + u! * sin + v! * cos]);
      });
      return [
        { kind: "green", material: "soil", region: within([planted], centre) },
        ...[within([b.ring], centre, BASSA.beach), ...terraces.map((t) => within([t], centre))].map(
          (region): Patch => ({ kind: "court", material: "concrete", region }),
        ),
      ];
    })
    .filter((p) => p.region.length > 0);
}

/** Lays patches of ground over the surfaces that are there. Carriageways and buildings stay. */
export function repaint(surfaces: Surface[], patches: Patch[]): Surface[] {
  if (!patches.length) return surfaces;
  const all = patches.reduce<Region>((sum, p) => union(sum, p.region), []);
  let free: Region = [];
  const kept = surfaces.flatMap((s): Surface[] => {
    if (s.kind === "road") return [s];
    const region = regionOf([s.ring, ...s.holes]);
    const covered = intersect(region, all);
    if (!covered.length) return [s];
    free = union(free, covered);
    return polygonsOf(subtract(region, all)).map((p) => ({ ...s, ...p }));
  });
  const laid = patches.flatMap((p): Surface[] => {
    const region = intersect(p.region, free);
    free = subtract(free, p.region);
    return polygonsOf(region).map((q) => ({ kind: p.kind, material: p.material, ...q }));
  });
  return node([...kept, ...laid]);
}

/** The sheets of a cell, cut at its border and around the carriageways that cross without a bridge. */
export function sheetsOf(bodies: Body[], centre: Centre, surfaces: Surface[]): Water[] {
  const roads = surfaces.filter((s) => s.kind === "road").map((s) => regionOf([s.ring, ...s.holes]));
  return bodies.flatMap((b): Water[] => {
    const wet = roads.reduce<Region>(
      (left, road) => (intersect(left, road).length ? subtract(left, road) : left),
      within([b.ring, ...b.holes], centre),
    );
    return polygonsOf(wet).map(({ ring, holes }) => {
      const levels: number[] = [];
      for (const r of [ring, ...holes])
        for (let i = 0; i < r.length; i += 2)
          levels.push(Math.round(b.level(r[i]! + centre.x, r[i + 1]! + centre.z) * 1000) / 1000);
      return { kind: b.kind, ring, holes, levels };
    });
  });
}
