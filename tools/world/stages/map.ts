// Map of a cell for the minimap, the full map, the address search and the trials screen: bun tools/world/stages/map.ts [cell]
import sharp from "sharp";
import { type BuildingsFile, HALF, type Ring, type StreetsFile } from "@arraona/shared";
import { type Layer, type MapFile, type MapLandmark, type OutlinesFile, OVERVIEW, packRing } from "@arraona/world";
import { isAvenue, type MapTheme, THEMES } from "../../../apps/web/src/shared/map-theme";
import { WORLD } from "../lib/cell";

const streets = (await Bun.file(`${WORLD}/streets.json`).json()) as StreetsFile;
const { parts } = (await Bun.file(`${WORLD}/buildings.json`).json()) as BuildingsFile;

// Name the complete cadastral footprint, including adjoining volumes without their own OSM label.
const sites: Record<string, string> = {
  "4909002DG2040A": "Torre Millenium",
  "4909001DG2040A": "El Corte Inglés",
  "4811102DG2041A": "Gran Hotel Verdi",
  "4410001DG2041A": "Estadi Municipal de la Nova Creu Alta",
  "6599005DF2969H": "Fira de Sabadell",
};
for (const part of parts) part.landmark ??= sites[part.ref];

const layers: OutlinesFile = {};
/** The same shapes as SVG path data. */
const drawn: Partial<Record<Layer, string>> = {};
function add(layer: Layer, ring: Ring, holes: Ring[]) {
  drawn[layer] =
    `${drawn[layer] ?? ""}${[ring, ...holes].map((points) => `M${points.map((v) => v.toFixed(1)).join(" ")}Z`).join("")}`;
  // Once rounded, some have less than a triangle left.
  const [outline, ...inner] = [ring, ...holes].map(packRing);
  if (outline!.length >= 6) (layers[layer] ??= []).push([outline!, ...inner.filter((hole) => hole.length >= 6)]);
}
for (const { kind, ring, holes } of streets.surfaces) add(kind, ring, holes);
for (const { ring, holes } of streets.water ?? []) add("water", ring, holes);
for (const {
  path,
  width,
  walks: [left, right],
} of streets.decks ?? []) {
  add("sidewalk", ribbon(path, width / 2 + left, width / 2 + right), []);
  add("road", ribbon(path, width / 2, width / 2), []);
}
for (const { ring, holes, landmark } of parts) add(landmark ? "landmark" : "building", ring, holes);

const file: MapFile = {
  streets: streets.ways.map(({ id, name, highway, oneway, lanes, width, maxspeed, roundabout, path }) => ({
    id,
    name,
    highway,
    oneway,
    lanes,
    width,
    maxspeed,
    roundabout,
    path,
  })),
  landmarks: landmarksOf(),
  signals: streets.signals.map(({ x, z, heading }) => ({ x, z, heading })),
  turns: streets.turns ?? [],
};

await Bun.write(`${WORLD}/map.json`, JSON.stringify(file));
await Bun.write(`${WORLD}/outlines.json`, JSON.stringify(layers));
await drawOverview(THEMES.day, "overview");
await drawOverview(THEMES.night, "overview-night");
for (const name of ["map.json", "outlines.json", "overview.webp", "overview-night.webp"])
  console.log(`${WORLD}/${name}: ${(Bun.file(`${WORLD}/${name}`).size / 1000).toFixed(0)} kB`);

/** From afar a street is thinner than a pixel, so streets go over the blocks and are drawn wider, in pixels. */
function drawOverview({ layers: colours, avenue }: MapTheme, name: string) {
  const strokes: [Layer, number][] = [
    ["court", 0.8],
    ["green", 0.8],
    ["parking", 0.8],
    ["water", 0.8],
    ["sidewalk", 0.8],
    ["building", 0.3],
    ["landmark", 0.8],
    ["pedestrian", 0.8],
    ["road", 1.3],
  ];
  const reach = HALF + OVERVIEW.margin;
  const side = 2 * reach * OVERVIEW.resolution;
  const shapes = strokes.map(
    ([layer, width]) =>
      `<path d="${drawn[layer] ?? ""}" fill="${colours[layer]}" stroke="${colours[layer]}" stroke-width="${width / OVERVIEW.resolution}"/>`,
  );
  const avenues = streets.ways
    .filter(({ highway }) => isAvenue(highway))
    .map(
      ({ path, width }) =>
        `<polyline points="${path.join(" ")}" fill="none" stroke="${avenue}" stroke-linejoin="round" stroke-width="${Math.max(width, 1.3 / OVERVIEW.resolution)}"/>`,
    );
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}" viewBox="${-reach} ${-reach} ${2 * reach} ${2 * reach}">
    <rect x="${-HALF}" y="${-HALF}" width="${2 * HALF}" height="${2 * HALF}" fill="${colours.court}"/>${shapes.join("")}${avenues.join("")}</svg>`;
  return sharp(Buffer.from(svg), { unlimited: true }).webp({ quality: 86 }).toFile(`${WORLD}/${name}.webp`);
}

/** Outline of a bridge from its middle line of x, y, z triples: along the right, back along the left. */
function ribbon(path: number[], left: number, right: number): Ring {
  const there: Ring = [];
  const back: Ring = [];
  for (let i = 0; i < path.length; i += 3) {
    const before = Math.max(0, i - 3);
    const after = Math.min(path.length - 3, i + 3);
    const dx = path[after]! - path[before]!;
    const dz = path[after + 2]! - path[before + 2]!;
    const length = Math.hypot(dx, dz);
    const x = path[i]!;
    const z = path[i + 2]!;
    there.push(x - (dz / length) * right, z + (dx / length) * right);
    back.unshift(x + (dz / length) * left, z - (dx / length) * left);
  }
  return [...there, ...back];
}

/** One entry per notable building, largest first, at the middle of its footprint. */
function landmarksOf(): MapLandmark[] {
  const landmarks = new Map<string, MapLandmark>();
  for (const { ring, landmark } of parts) {
    if (!landmark) continue;
    let sum = landmarks.get(landmark);
    if (!sum) landmarks.set(landmark, (sum = { name: landmark, x: 0, z: 0, area: 0 }));
    // Each part pulls the name towards its middle in proportion to its footprint.
    let area = 0;
    let x = 0;
    let z = 0;
    for (let i = 0; i < ring.length; i += 2) {
      const j = (i + 2) % ring.length;
      area += (ring[i]! * ring[j + 1]! - ring[j]! * ring[i + 1]!) / 2;
      x += (ring[i]! * 2) / ring.length;
      z += (ring[i + 1]! * 2) / ring.length;
    }
    area = Math.abs(area);
    sum.x += x * area;
    sum.z += z * area;
    sum.area += area;
  }
  return [...landmarks.values()]
    .sort((a, b) => b.area - a.area)
    .map(({ name, x, z, area }) => ({
      name,
      x: Math.round(x / area),
      z: Math.round(z / area),
      area: Math.round(area),
    }));
}
