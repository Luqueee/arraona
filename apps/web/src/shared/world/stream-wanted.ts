import { HALF, cellCentre, type CellId } from "@arraona/shared";
import { useCells } from "./cells";

/** Cells closer than this to the player or their trajectory are loaded, metres. */
const NEAR = 350;
/** Seconds ahead covered by the time a cell takes to build. */
const AHEAD = 9;

/** Loaded at once, those that a request holds aside. One of them takes up to 200 MB. */
export const MOST = 5;
let knownCells: readonly CellId[] | null = null;
let centres: { id: CellId; x: number; z: number }[] = [];

export function resetWanted() {
  knownCells = null;
  centres = [];
}

function updateCentres() {
  const { known } = useCells.getState();
  if (known !== knownCells) {
    knownCells = known;
    centres = known.map((id) => ({ id, ...cellCentre(id) }));
  }
}

export function wantedCells(x: number, z: number, vx: number, vz: number): CellId[] {
  updateCentres();
  const urgency = new Map<CellId, number>();
  const speed = Math.hypot(vx, vz);
  const horizon = speed === 0 ? 0 : AHEAD;
  const endX = x + vx * horizon;
  const endZ = z + vz * horizon;
  const minX = Math.min(x, endX),
    maxX = Math.max(x, endX);
  const minZ = Math.min(z, endZ),
    maxZ = Math.max(z, endZ);
  for (const centre of centres) {
    if (
      centre.x - maxX > HALF + NEAR ||
      minX - centre.x > HALF + NEAR ||
      centre.z - maxZ > HALF + NEAR ||
      minZ - centre.z > HALF + NEAR
    )
      continue;
    for (let t = 0; t <= horizon; t += 1.5) {
      const distance = Math.hypot(
        Math.max(0, Math.abs(x + vx * t - centre.x) - HALF),
        Math.max(0, Math.abs(z + vz * t - centre.z) - HALF),
      );
      if (distance > NEAR) continue;
      urgency.set(centre.id, distance + speed * t);
      break;
    }
  }
  return [...urgency.keys()].sort((a, b) => urgency.get(a)! - urgency.get(b)!).slice(0, MOST);
}
