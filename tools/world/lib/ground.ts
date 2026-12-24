// The ground of a cell and its margin as surveyed, on the nodes of terrain.bin but before pits are closed.
import { readTerrain, type Terrain } from "@arraona/shared";
import { CELL_CACHE, CELL_ID, REACH } from "./cell";

export const RAW_GROUND = `${CELL_CACHE}/terrain-raw.bin`;

/** Retaining walls and steep banks: ground that falls this much between two samples two metres apart, metres. */
const WALL = 1.8;

/** Where the survey sees a wall in the ground, `visit` gets the middle of each half metre of it. */
export async function eachWall(visit: (x: number, z: number) => void): Promise<void> {
  const ground = new Float32Array(await Bun.file(`${CELL_CACHE}/dtm05.bin`).arrayBuffer());
  const n = Math.round(Math.sqrt(ground.length));
  for (let r = 2; r < n - 2; r++)
    for (let c = 2; c < n - 2; c++) {
      const i = r * n + c;
      if (Math.abs(ground[i + 2]! - ground[i - 2]!) > WALL || Math.abs(ground[i + 2 * n]! - ground[i - 2 * n]!) > WALL)
        visit(c / 2 - REACH, r / 2 - REACH);
    }
}

export async function loadGround(): Promise<Terrain> {
  const file = Bun.file(RAW_GROUND);
  if (!(await file.exists()))
    throw new Error(`${RAW_GROUND} is missing: run \`bun tools/world/stages/geometry/terrain.ts ${CELL_ID}\` first`);
  return readTerrain(await file.arrayBuffer());
}
