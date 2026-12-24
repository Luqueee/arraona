// Drives every street of a built map on paper: none may be steeper than the survey says the ground is, none may cross a
// valley where OpenStreetMap has a bridge that the map lacks, and what the maps on the screen read has to be there and
// belong to these streets. `bun tools/world/checks/check-streets.ts`; exits with 1 when anything is off.
import {
  cellCentre,
  type CellId,
  type CellsFile,
  type Deck,
  readTerrain,
  sampleTerrain,
  type StreetsFile,
} from "@arraona/shared";
import type { MapFile } from "@arraona/world";
import { cacheOf, MAP, REACH } from "../lib/cell";
import { DRIVABLE } from "../lib/streets/network";

/** Slopes are measured over this length, metres. */
const RUN = 8;
/** Streets up to this slope need no proof. */
const USUAL = 0.15;
/** How much steeper than the survey a street may come out. */
const MARGIN = 0.05;
/** Nothing that a car drives in the city is steeper than this: a wall or a missing bridge, whatever the survey says. */
const STEEPEST = 0.3;
/** Steeper than STEEPEST in the LiDAR as well, and looked at. */
const PROVEN = new Map([[302026985, "Carrer del Duero climbs 3 m in 13 m beside Carrer de Terradets"]]);

interface Tagged {
  type: string;
  id: number;
  tags?: Record<string, string>;
}

const errors: string[] = [];
const steep: string[] = [];
let metres = 0;
const { cells } = (await Bun.file(`${MAP}/cells.json`).json()) as CellsFile;
for (const { id } of cells) {
  const folder = `${MAP}/cells/${id}`;
  const c = cellCentre(id);
  const streets = (await Bun.file(`${folder}/streets.json`).json()) as StreetsFile;
  const terrain = readTerrain(await Bun.file(`${folder}/terrain.bin`).arrayBuffer());
  const survey = await surveyOf(id);
  const { elements } = (await Bun.file(`${cacheOf(id)}/osm.json`).json()) as { elements: Tagged[] };
  const bridges = new Set(
    elements.flatMap((e) => (e.type === "way" && e.tags?.bridge && e.tags.bridge !== "no" ? [e.id] : [])),
  );
  const decks = (streets.decks ?? []).filter((d) => !d.foot);

  for (const way of streets.ways) {
    if (!DRIVABLE.test(way.highway)) continue;
    // Surveyed decks can extend beyond the OSM bridge way onto its connected approaches.
    // Do not match an unrelated road passing underneath.
    const over = decks.filter(
      (d) =>
        d.way === way.id ||
        streets.ways.some(
          (span) =>
            span.id === d.way &&
            [0, span.path.length - 2].some((i) =>
              [0, way.path.length - 2].some(
                (j) => span.path[i] === way.path[j] && span.path[i + 1] === way.path[j + 1],
              ),
            ),
        ),
    );
    const dots: { x: number; z: number; y: number; real: number }[] = [];
    for (let i = 0; i + 3 < way.path.length; i += 2) {
      const [ax, az, bx, bz] = way.path.slice(i, i + 4) as [number, number, number, number];
      const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az)));
      for (let k = 0; k < n; k++) {
        const [x, z] = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
        dots.push({ x, z, y: onDeck(over, x, z) ?? sampleTerrain(terrain, x, z), real: survey(x, z) });
      }
    }
    metres += dots.length;
    let worst = { slope: 0, real: 0, at: 0 };
    for (let i = 0; i + RUN < dots.length; i++) {
      const slope = Math.abs(dots[i + RUN]!.y - dots[i]!.y) / RUN;
      if (slope > worst.slope) worst = { slope, real: Math.abs(dots[i + RUN]!.real - dots[i]!.real) / RUN, at: i };
    }
    if (worst.slope <= USUAL) continue;
    const { x, z } = dots[worst.at]!;
    const percent = (v: number) => `${(v * 100).toFixed(0)} %`;
    const line = `${id}: ${way.name || way.highway} (${way.id}) ${percent(worst.slope)}, survey ${percent(worst.real)}, at ${(x + c.x).toFixed(0)}, ${(z + c.z).toFixed(0)}`;
    steep.push(line);
    if (PROVEN.has(way.id)) continue;
    if (bridges.has(way.id) && !over.some((d) => d.way === way.id)) errors.push(`${line}: a bridge is missing`);
    else if (worst.slope > STEEPEST) errors.push(`${line}: too steep to be a street`);
    else if (worst.slope > worst.real + MARGIN) errors.push(`${line}: steeper than it is`);
  }

  const map = (await Bun.file(`${folder}/map.json`).json()) as Partial<MapFile>;
  if (map.streets?.length !== streets.ways.length)
    errors.push(`${id}: map.json has ${map.streets?.length} streets, streets.json ${streets.ways.length}`);
  if (map.signals?.length !== streets.signals.length)
    errors.push(`${id}: map.json has ${map.signals?.length} lights, streets.json ${streets.signals.length}`);
  if (map.turns?.length !== (streets.turns ?? []).length)
    errors.push(`${id}: map.json has ${map.turns?.length} turns, streets.json ${streets.turns?.length}`);
  for (const name of ["outlines.json", "overview.webp", "overview-night.webp"])
    if (!Bun.file(`${folder}/${name}`).size) errors.push(`${id}: ${name} is missing`);
}
console.log(
  `${cells.length} cells, ${(metres / 1000).toFixed(1)} km of streets, ${steep.length} over ${USUAL * 100} %, ${errors.length} errors`,
);
console.log(steep.map((s) => `  ${s}`).join("\n"));
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

/** Bare ground as surveyed, 0.5 m apart, as height of the map. */
async function surveyOf(id: CellId): Promise<(x: number, z: number) => number> {
  const ground = new Float32Array(await Bun.file(`${cacheOf(id)}/dtm05.bin`).arrayBuffer());
  const side = Math.round(4 * REACH) + 1;
  return (x, z) => {
    // The mean of 1.5 m: a kerb or a parked car is no slope.
    let sum = 0;
    const [column, row] = [Math.round((x + REACH) * 2), Math.round((z + REACH) * 2)];
    for (let r = -1; r <= 1; r++) for (let c = -1; c <= 1; c++) sum += ground[(row + r) * side + column + c]!;
    return sum / 9;
  };
}

function onDeck(decks: Deck[], x: number, z: number): number | undefined {
  for (const { path, width } of decks)
    for (let i = 0; i + 5 < path.length; i += 3) {
      const [ax, ay, az, bx, by, bz] = path.slice(i, i + 6) as [number, number, number, number, number, number];
      const t = ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2);
      if (t >= 0 && t <= 1 && Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z) <= width / 2)
        return ay + (by - ay) * t;
    }
  return undefined;
}
