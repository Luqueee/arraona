// Draws the ground of a cell and of the margin around it: carriageways vectorised from the city's 1:500 base map,
// everything else derived from it, the cadastre and OpenStreetMap. The result waits in data/cache/cells/<cell>/ for
// tools/world/stages/geometry/join.ts, which fits the cells together. `bun tools/world/stages/geometry/streets.ts [cell]`
import { mkdir, rename } from "node:fs/promises";
import type { Marking, Surface } from "@arraona/shared";
import { loadParcels, loadParts } from "../../lib/buildings/catastro";
import { GRID, Ink, loadInk } from "../../lib/streets/sources/btm";
import { buildOutsOf } from "../../lib/streets/features/lanes";
import { loadLuminance } from "../../lib/streets/sources/ortho";
import { DRIVABLE, loadNetwork } from "../../lib/streets/network";
import { loadOsm } from "../../lib/streets/sources/osm";
import { passageRoads } from "../../lib/streets/features/passages";
import { fillRings, type Mask } from "../../lib/streets/sources/raster";
import { polygonsOf } from "../../lib/streets/region";
import { fitTo, index, measureWays, traceRoads } from "../../lib/streets/roads";
import type { Drawing } from "../../lib/streets/seams";
import { buildSurfaces } from "../../lib/streets/surfaces";
import {
  buildCrossings,
  buildLaneLines,
  buildParking,
  buildSignals,
  buildWays,
  clearOfLanes,
  fitWidths,
} from "../../lib/streets/traffic";
import { CELL_CACHE } from "../../lib/cell";
import { eachWall } from "../../lib/ground";

const [osm, network] = [await loadOsm(`${CELL_CACHE}/osm.json`), await loadNetwork()];
for (const way of osm.highways)
  if (way.tags.oneway === "-1") {
    way.tags.oneway = "yes";
    way.nodes.reverse();
    const points = way.path.splice(0);
    for (let i = points.length - 2; i >= 0; i -= 2) way.path.push(points[i]!, points[i + 1]!);
  }
const aisleWays = osm.highways.filter((w) => w.tags.service === "parking_aisle");
const drivable = osm.highways.filter((w) => network.streets.has(w.id));
const walkways = osm.highways.filter((w) => w.tags.highway === "pedestrian");
const squares = osm.areas.filter(
  (a) => a.tags.highway === "pedestrian" || a.tags.leisure === "park" || a.tags.place === "square",
);

const [ink, parts, parcels] = await Promise.all([loadInk(CELL_CACHE), loadParts(), loadParcels()]);
// A covered road is open at ground level even when the map draws the building above it.
const passages = passageRoads(drivable, parts);
for (const p of polygonsOf(passages)) fillRings([p.ring, ...p.holes], (i) => (ink[i] = Ink.None));
// The city map does not draw every retaining wall. No carriageway runs across one.
const bounded = ink.slice();
await eachWall((x, z) => {
  for (let dx = -0.2; dx < 0.25; dx += 0.1)
    for (let dz = -0.2; dz < 0.25; dz += 0.1) {
      const i = index(x + dx, z + dz);
      if (i >= 0 && bounded[i] !== Ink.Building) bounded[i] = Ink.Dark;
    }
});
const roads = traceRoads(bounded, drivable, squares);
const pedestrian = measureWays(walkways, ink);
const aisles = measureWays(aisleWays, ink);
const { surfaces, buildings } = await buildSurfaces({
  ink,
  roads,
  pedestrian,
  areas: osm.areas,
  buildings: parts,
  parcels,
  passages,
});
const maskOf = (kind: Surface["kind"]): Mask => {
  const mask = new Uint8Array(GRID * GRID);
  for (const s of surfaces) if (s.kind === kind) fillRings([s.ring, ...s.holes], (i) => (mask[i] = 1));
  return mask;
};
const road = maskOf("road");
fitTo(road, roads.samples);
const crossings = buildCrossings(osm, roads.samples, await loadLuminance());
const {
  parking: cars,
  bays,
  corridors,
} = buildParking(osm, roads.samples, aisles, ink, { road, lot: maskOf("parking") }, crossings);
const { signals, stops } = buildSignals(osm, roads.samples, corridors, crossings);
const markings: Marking[] = [...buildLaneLines(roads.samples, corridors, crossings), ...stops, ...bays];
const ways = buildWays(new Map([...roads.samples, ...pedestrian]), corridors).filter((w) => !network.ramps.has(w.id));
const streets = ways.filter((w) => DRIVABLE.test(w.highway));
fitWidths(streets, road);
const parking = clearOfLanes(cars, streets);
const drawing: Drawing = {
  surfaces,
  crossings,
  markings,
  ways,
  signals,
  parking,
  buildings: polygonsOf(buildings).map((p) => [p.ring, ...p.holes]),
};
const buildOuts = buildOutsOf(roads.samples);
console.log(
  `${buildOuts.length} build-outs: ${buildOuts.map((b) => `${b.street} (${b.x}, ${b.z}) ${b.length} x ${b.depth} m`).join("; ")}`,
);

await mkdir(CELL_CACHE, { recursive: true });
await Bun.write(`${CELL_CACHE}/passages.json`, JSON.stringify(polygonsOf(passages)));
await Bun.write(`${CELL_CACHE}/drawing.json.tmp`, JSON.stringify(drawing));
await rename(`${CELL_CACHE}/drawing.json.tmp`, `${CELL_CACHE}/drawing.json`);
