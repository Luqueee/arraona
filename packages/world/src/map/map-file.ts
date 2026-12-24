import type { Placed, Ring, StreetsFile, StreetWay, SurfaceKind } from "@arraona/shared";

export type Layer = SurfaceKind | "water" | "building" | "landmark";

export type MapStreet = Pick<
  StreetWay,
  "id" | "name" | "highway" | "oneway" | "lanes" | "width" | "maxspeed" | "roundabout" | "path"
>;

export interface MapLandmark {
  name: string;
  x: number;
  z: number;
  /** Square metres, for choosing which names to show. */
  area: number;
}

/*
 * Three files per cell, all written by tools/world/stages/map.ts in the cell's own coordinates. Each is only fetched for what it
 * serves: the names of the whole map need no outlines, and the whole map seen from afar only the pictures.
 */

/** /world/cells/<id>/map.json */
export interface MapFile {
  streets: MapStreet[];
  landmarks: MapLandmark[];
  /** Traffic lights, and the turns that signs forbid: for the routes. */
  signals: Placed[];
  turns: NonNullable<StreetsFile["turns"]>;
}

/** /world/cells/<id>/outlines.json: shapes, each its outline and then its holes, closed and packed by `packRing`. */
export type OutlinesFile = Partial<Record<Layer, number[][][]>>;

/** /world/cells/<id>/overview.webp and overview-night.webp: the cell from afar, in pixels per metre, with room for what reaches past its border. */
export const OVERVIEW = { resolution: 0.5, margin: 32 };

/** Metres to which outlines are rounded. */
const STEP = 0.2;

/** Whole steps, each point as the difference from the one before: a third of the size of plain metres. */
export function packRing(ring: Ring): number[] {
  const packed: number[] = [];
  let x = 0;
  let z = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const nextX = Math.round(ring[i]! / STEP);
    const nextZ = Math.round(ring[i + 1]! / STEP);
    if (i > 0 && nextX === x && nextZ === z) continue;
    packed.push(nextX - x, nextZ - z);
    x = nextX;
    z = nextZ;
  }
  return packed;
}

export function eachPoint(packed: number[], visit: (x: number, z: number, first: boolean) => void) {
  let x = 0;
  let z = 0;
  for (let i = 0; i < packed.length; i += 2) {
    x += packed[i]!;
    z += packed[i + 1]!;
    visit(x * STEP, z * STEP, i === 0);
  }
}
