// bun tools/world/stages/shop-fronts.ts after generating buildings. Keep POI categories, not trading names.
import { cellAt, cellCentre, ORIGIN, type BuildingPart } from "@arraona/shared";
import { cacheOf, CELLS, MAP } from "../lib/cell";
import { inPolygon, segmentDistance } from "../lib/buildings/geom";
import { toEN } from "../lib/streets/sources/utm";

// Slots of the local signs atlas, row-major.
const signs: Record<string, number> = {
  bakery: 0,
  cafe: 1,
  sewing: 2,
  greengrocer: 3,
  hardware: 4,
  shoes: 5,
  optician: 6,
  hairdresser: 7,
  books: 8,
  stationery: 9,
  pharmacy: 10,
  bar: 11,
  wine: 12,
  fabric: 13,
  jewelry: 14,
  watches: 15,
  florist: 16,
  butcher: 17,
  seafood: 18,
  cheese: 19,
  convenience: 20,
  supermarket: 20,
  grocery: 20,
  alcohol: 21,
  restaurant: 22,
  ice_cream: 24,
  chocolate: 25,
  clothes: 27,
  bicycle: 28,
  electronics: 29,
  computer: 30,
  mobile_phone: 31,
  travel_agency: 32,
  dentist: 35,
  toys: 41,
  pet: 42,
  veterinary: 43,
  herbalist: 44,
  variety_store: 45,
  photo: 46,
  copyshop: 48,
  furniture: 49,
  lighting: 53,
  paint: 54,
  dry_cleaning: 56,
  laundry: 57,
  beauty: 58,
  pub: 60,
  pastry: 62,
};
interface Point {
  lat: number;
  lon: number;
}
interface Element extends Point {
  id: number;
  type: string;
  tags?: Record<string, string>;
  geometry?: Point[];
}
const fronts: Record<string, number[][]> = {};
const seen = new Set<string>();
for (const id of CELLS) {
  const osm = Bun.file(`${cacheOf(id)}/osm.json`);
  const buildings = Bun.file(`${MAP}/cells/${id}/buildings.json`);
  if (!(await osm.exists()) || !(await buildings.exists())) continue;
  const { parts }: { parts: BuildingPart[] } = await buildings.json();
  const origin = cellCentre(id);
  const { elements }: { elements: Element[] } = await osm.json();
  for (const item of elements) {
    const tags = item.tags;
    if (!tags || (tags.level && tags.level !== "0")) continue;
    const slot = signs[tags.shop ?? tags.amenity ?? ""];
    const points = item.type === "node" ? [item] : item.geometry;
    if (typeof slot !== "number" || !points?.length) continue;
    let x = 0,
      z = 0;
    for (const point of points) {
      const [e, n] = toEN(point.lat, point.lon);
      x += e - ORIGIN.e;
      z += ORIGIN.n - n;
    }
    x /= points.length;
    z /= points.length;
    const key = `${item.type}/${item.id}`;
    if (cellAt(x, z) !== id || seen.has(key)) continue;
    seen.add(key);
    x -= origin.x;
    z -= origin.z;
    let score = Infinity;
    let best: { id: string; front: number[] } | undefined;
    for (const part of parts) {
      if (part.landmark || part.use === "industrial" || part.y1 - part.y0 < 2.8) continue;
      const r = part.ring;
      for (let i = 0; i < part.edges.length; i++) {
        const edge = part.edges[i]!;
        if (edge.k !== "street" || edge.lo > part.y0 + 0.1) continue;
        const j = (2 * i + 2) % r.length;
        const a = r[2 * i]!,
          b = r[2 * i + 1]!,
          dx = r[j]! - a,
          dz = r[j + 1]! - b;
        const d = segmentDistance(x, z, a, b, a + dx, b + dz);
        if (d > 18 || d >= score || dx * dx + dz * dz < 6.25) continue;
        const inside = inPolygon(part, x, z);
        if (!inside && d > 2.5) continue;
        const cost = d + (inside ? 0 : 20);
        if (cost >= score) continue;
        score = cost;
        const u = Math.max(0.05, Math.min(0.95, ((x - a) * dx + (z - b) * dz) / (dx * dx + dz * dz)));
        best = { id: part.id, front: [Number((a + dx * u).toFixed(2)), Number((b + dz * u).toFixed(2)), slot] };
      }
    }
    if (best) (fronts[best.id] ??= []).push(best.front);
  }
}
if (!seen.size) throw new Error("Missing shop data");
await Bun.write("packages/engine/src/world/buildings/shop-fronts.json", JSON.stringify(fronts) + "\n");
console.log(`${Object.values(fronts).flat().length} matched shops on ${Object.keys(fronts).length} building parts`);
