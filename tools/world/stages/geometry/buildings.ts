// Buildings slice: Catastro footprints + LiDAR heights + orthophoto roof colours -> public/world/cells/<cell>/buildings.json
//   bun tools/world/stages/geometry/buildings.ts [cell]
import { mkdir } from "node:fs/promises";
import { sampleTerrain, type BuildingPart, type BuildingsFile, type Ring } from "@arraona/shared";
import { loadParcels, loadParts, type RawPart } from "../../lib/buildings/catastro";
import { buildSite, classify, maskAt, maskParcels, openPublicSpace } from "../../lib/buildings/edges";
import { bounds, Grid } from "../../lib/buildings/geom";
import { findLandmarks, tagTower } from "../../lib/buildings/landmarks";
import { recutMarket } from "../../lib/buildings/market";
import { dropOverhangs, mergeLevels } from "../../lib/buildings/merge";
import { loadOsm, publicSpace } from "../../lib/buildings/osm";
import { loadOrtho, roofColors } from "../../lib/buildings/ortho";
import { loadRoofGrid, lowestTerrain, shapePart } from "../../lib/buildings/roof";
import { validate } from "../../lib/buildings/validate";
import { weld } from "../../lib/buildings/weld";
import { CELL_CACHE, CELL_ID, WORLD } from "../../lib/cell";
import { loadGround } from "../../lib/ground";
import { intersect, polygonsOf, regionOf, unionOf } from "../../lib/streets/region";

const OUT = `${WORLD}/buildings.json`;
const started = performance.now();

const [terrain, cadastre, parcels, roofGrid, ortho, osm] = await Promise.all([
  loadGround(),
  loadParts(),
  loadParcels(),
  loadRoofGrid(),
  loadOrtho(),
  loadOsm(),
]);
if (!roofGrid) console.warn(`${CELL_CACHE}/ndsm05.bin is missing: heights come from floor counts`);

const parcelMask = maskParcels(parcels);

function shapeAll(list: RawPart[]) {
  const grid = new Grid<RawPart>();
  for (const p of list) grid.add(bounds(p.ring), p);
  const names = findLandmarks(osm, list);
  const shapes = list.map((p, i) => shapePart(p, lowestTerrain(terrain, p), roofGrid, grid, names[i] !== undefined));
  return { names, shapes };
}

const grounded = dropOverhangs(cadastre, (x, z) => maskAt(parcelMask, x, z) === 1);
const standing = CELL_ID === "0_0" ? recutMarket(grounded) : grounded;
const { parts, moved, kept } = weld(mergeLevels(standing, shapeAll(standing).shapes));
const { names: landmarks, shapes } = shapeAll(parts);
tagTower(landmarks, shapes);
const { hex, lifted } = roofColors(ortho, parts, roofGrid);

const byIndex = new Grid<number>();
parts.forEach((p, i) => byIndex.add(bounds(p.ring), i));
const site = buildSite(parts, shapes, byIndex, openPublicSpace(parcelMask, publicSpace(osm)));

const cm = (v: number) => Math.round(v * 100) / 100;
// Finer than the survey: a wall cut in two must stay on its neighbour's line.
const ringMm = (r: Ring): Ring => r.map((v) => Math.round(v * 1000) / 1000);

const passageFile = Bun.file(`${CELL_CACHE}/passages.json`);
const passageAreas = (await passageFile.exists()) ? unionOf(await passageFile.json()) : [];
const output: BuildingPart[] = [];
let measured = 0;
parts.forEach((p, i) => {
  if (!p.inside) return;
  const s = shapes[i]!;
  if (s.measured) measured++;
  const { ring, edges } = classify(site, i);
  const y0 = cm(s.y0);
  // Only the plinth is an enclosed volume. The open supports, stair and tank are drawn above it.
  const tower = p.ref === "6012402DG2061B";
  const y1 = tower ? cm(y0 + 2.2) : cm(s.y1);
  const kind = tower ? "flat" : s.roof.kind;
  const ridgeY = kind === "flat" ? y1 : Math.max(y1, cm(s.roof.ridgeY));
  const landmark = tower ? "Torre de l'Aigua" : landmarks[i];
  const openings = polygonsOf(intersect(regionOf([ring, ...p.holes]), passageAreas)).map((opening) => {
    let high = -Infinity;
    for (let k = 0; k < opening.ring.length; k += 2)
      high = Math.max(high, sampleTerrain(terrain, opening.ring[k]!, opening.ring[k + 1]!));
    // The cadastral and OSM datasets have no measured clearance; use one storey's estimated clearance.
    const ceiling = cm(high + 3.2);
    if (ceiling >= y1) throw new Error(`${p.id}: passage ceiling reaches the roof`);
    return { ...opening, ceiling };
  });
  output.push({
    id: p.id.replace("_part", "."),
    ref: p.ref,
    ring: ringMm(ring),
    holes: p.holes.map(ringMm),
    y0,
    y1,
    floors: s.floors,
    year: p.year,
    use: p.use,
    roof: { kind, color: hex[i]!, ridgeY, axis: Math.round(s.roof.axis * 1000) / 1000 },
    edges: edges.map((e) => ({ k: e.k, lo: Math.min(ridgeY, Math.max(y0, cm(e.lo))) })),
    ...(landmark && { landmark }),
    ...(openings.length && { passages: openings }),
  });
});
output.sort((a, b) => (a.id < b.id ? -1 : 1));
validate(output);

const file: BuildingsFile = { parts: output };
const json = JSON.stringify(file);
await mkdir(WORLD, { recursive: true });
await Bun.write(OUT, json);

function tally(values: (string | number)[]): string {
  const m = new Map<string | number, number>();
  for (const v of values) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m]
    .sort((a, b) => (a[0] < b[0] ? -1 : 1))
    .map(([k, v]) => `${k} ${v}`)
    .join(", ");
}

const count = (list: RawPart[]) => list.filter((p) => p.inside).length;
console.log(`cadastre   ${count(cadastre)} parts, ${count(cadastre) - count(grounded)} overhangs dropped`);
console.log(
  `parts      ${output.length} after merging level neighbours, in ${new Set(output.map((p) => p.ref)).size} buildings`,
);
console.log(`welded     ${moved} footprints onto their neighbours, ${kept} left as surveyed`);
console.log(`lidar      ${((100 * measured) / output.length).toFixed(1)} % of heights`);
console.log(`roofs      ${tally(output.map((p) => p.roof.kind))}; ${lifted} colours lifted from shade`);
console.log(`edges      ${tally(output.flatMap((p) => p.edges.map((e) => e.k)))}`);
console.log(`years      ${tally(output.map((p) => Math.floor(p.year / 20) * 20))}`);
console.log(`landmarks  ${tally(output.flatMap((p) => p.landmark ?? []))}`);
console.log(`${OUT}  ${(json.length / 1e6).toFixed(2)} MB, ${((performance.now() - started) / 1000).toFixed(1)} s`);
