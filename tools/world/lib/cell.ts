// Paths and coordinates of the cell a tool works on: its first argument that is not an option (`2_1`), or the centre.
import { existsSync } from "node:fs";
import { CELL, cellAt, cellCentre, type CellId, HALF, ORIGIN as MAP_ORIGIN, TERRAIN_MARGIN } from "@arraona/shared";

/**
 * Every cell of the map. Where two of them meet, the one listed first decides what the ground looks like, so new cells
 * go at the end: they adapt to the ones that exist.
 */
export const CELLS: CellId[] = [
  ...(["0_0", "1_0", "2_1", "3_1", "2_2", "3_2", "1_1", "2_0", "3_0", "0_1", "0_2", "1_2"] as const),
  // The rest of the municipality, in the order in which it is built: rings around the centre, streets before fields.
  ...([
    "0_-1",
    "-1_0",
    "1_-1",
    "-1_-1",
    "-1_1",
    "2_-1",
    "0_-2",
    "1_-2",
    "-1_-2",
    "-2_0",
    "-2_-1",
    "-2_1",
    "-1_2",
  ] as const),
  ...(["3_-1", "2_-2", "-2_-2", "0_3", "-1_3", "1_3", "0_-3", "1_-3", "-1_-3", "-2_-3", "2_-3"] as const),
  ...([
    "-3_0",
    "-3_-1",
    "-3_-2",
    "-3_1",
    "-3_-3",
    "0_-4",
    "1_-4",
    "-1_-4",
    "-2_-4",
    "-3_-4",
    "-4_-4",
    "-5_-4",
  ] as const),
  ...(["0_4", "-1_4", "-4_-3", "-4_-2", "-4_-1", "-4_0", "0_-5", "1_-5", "-5_-5", "0_5", "4_1"] as const),
];

const [asked = "0_0"] = process.argv.slice(2).filter((argument) => !argument.startsWith("--"));
const known = CELLS.find((id) => id === asked);
if (!known) throw new Error(`There is no cell ${asked}. The map has ${CELLS.join(", ")}`);
export const CELL_ID = known;

/** Middle of the cell in map coordinates. */
export const CENTRE = cellCentre(CELL_ID);
/** Middle of the cell, EPSG:25831. */
export const ORIGIN = { e: MAP_ORIGIN.e + CENTRE.x, n: MAP_ORIGIN.n - CENTRE.z, alt: MAP_ORIGIN.alt };

/** Half a side of the ground the tools read: far enough past the border that nothing is decided by the cut. */
export const REACH = HALF + TERRAIN_MARGIN;
/** Half a side of the ground they draw: what they read, less what the end of the rasters spoils. */
export const WIDE = REACH - 4;

/** Whether a point in the cell's own coordinates belongs to it. A point on a shared border belongs to one cell only. */
export const holds = (x: number, z: number): boolean => cellAt(CENTRE.x + x, CENTRE.z + z) === CELL_ID;
/** What to add to another cell's own coordinates to get this one's. */
export const offsetOf = (id: CellId): { x: number; z: number } => {
  const other = cellCentre(id);
  return { x: other.x - CENTRE.x, z: other.z - CENTRE.z };
};
/** Cells that share a side or a corner with this one, in the order in which they decide. */
export const NEIGHBOURS = CELLS.filter((id) => {
  const { x, z } = offsetOf(id);
  return id !== CELL_ID && Math.abs(x) <= CELL && Math.abs(z) <= CELL;
});

/** What belongs to the whole map, in map coordinates. tools/world/build.ts builds elsewhere and publishes at the end. */
export const MAP = process.env.WORLD_FOLDER ?? "public/world";
/** What belongs to the cell, in its own coordinates. */
export const WORLD = `${MAP}/cells/${CELL_ID}`;
/** Downloads that serve every cell. */
export const CACHE = "data/cache";
export const cacheOf = (id: CellId): string => `${CACHE}/cells/${id}`;
const wanted = process.env.WORLD_CELLS?.split(",");
/** The cells the map is made of: those whose ground tools/world/stages/geometry/streets.ts has drawn, or fewer to publish only a part. */
export const DRAWN = CELLS.filter(
  (id) => existsSync(`${cacheOf(id)}/drawing.json`) && (!wanted || wanted.includes(id)),
);
/** Whether a point in the cell's own coordinates belongs to a cell that is part of the map. */
export const onMap = (x: number, z: number): boolean => DRAWN.includes(cellAt(CENTRE.x + x, CENTRE.z + z));
const middles = CELLS.map(cellCentre);
/** Everything the tools read around the whole map: west, south, east, north, EPSG:25831. */
export const MAP_BOX: [west: number, south: number, east: number, north: number] = [
  MAP_ORIGIN.e + Math.min(...middles.map((c) => c.x)) - REACH,
  MAP_ORIGIN.n - Math.max(...middles.map((c) => c.z)) - REACH,
  MAP_ORIGIN.e + Math.max(...middles.map((c) => c.x)) + REACH,
  MAP_ORIGIN.n - Math.min(...middles.map((c) => c.z)) + REACH,
];
/** Cache of a question asked for all of MAP_BOX. The box is part of the name: more cells need a new answer. */
export const mapCache = (name: string): string => `${CACHE}/${name}-${MAP_BOX.join("_")}.json`;
/** Everything cut to the cell or computed from it. */
export const CELL_CACHE = cacheOf(CELL_ID);

export const toLocal = (e: number, n: number): [x: number, z: number] => [e - ORIGIN.e, ORIGIN.n - n];
export const toUtm = (x: number, z: number): [e: number, n: number] => [x + ORIGIN.e, ORIGIN.n - z];
