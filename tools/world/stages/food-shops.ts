// Small neighbourhood shops from the same OpenStreetMap extracts as the streets, in map metres.
import { ORIGIN } from "@arraona/shared";
import { CELLS, cacheOf } from "../lib/cell";
import { toEN } from "../lib/streets/sources/utm";

interface Point {
  lat: number;
  lon: number;
}
interface Element extends Point {
  id: number;
  type: string;
  tags?: { shop?: string };
  geometry?: Point[];
}
const shops = new Map<string, number[]>();
const food = [
  "convenience",
  "grocery",
  "greengrocer",
  "food",
  "supermarket",
  "bakery",
  "butcher",
  "deli",
  "frozen_food",
];
for (const id of CELLS) {
  const file = Bun.file(`${cacheOf(id)}/osm.json`);
  if (!(await file.exists())) continue;
  const { elements }: { elements: Element[] } = await file.json();
  for (const el of elements) {
    if (!el.tags?.shop || !food.includes(el.tags.shop)) continue;
    const points = el.type === "node" ? [el] : el.geometry;
    if (!points?.length) continue;
    let x = 0,
      z = 0;
    for (const point of points) {
      const [e, n] = toEN(point.lat, point.lon);
      x += e - ORIGIN.e;
      z += ORIGIN.n - n;
    }
    shops.set(`${el.type}/${el.id}`, [Math.round(x / points.length), Math.round(z / points.length)]);
  }
}
if (!shops.size) throw new Error("Missing OSM extracts");
await Bun.write(
  "apps/web/src/app/engine/player/food-shops.json",
  JSON.stringify([...shops.values()].sort((a, b) => a[0]! - b[0]!)) + "\n",
);
console.log(`${shops.size} food shops`);
