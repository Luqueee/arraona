import { HALF } from "@arraona/shared";
import { PLACE_SIZE, PROP_KINDS, TILE, type CellPhysics } from "../collisions";
import { KINDS, type PropKind } from "./damage-kinds";

export const PER_SIDE = (2 * HALF) / TILE;
export const TREE = PROP_KINDS.indexOf("tree");
const TABLE = PROP_KINDS.map((name) => (name === "tree" ? undefined : KINDS[name]));
export const kindOf = (kind: number): PropKind | undefined => TABLE[kind];

export function indexTiles({ kinds, places }: CellPhysics["props"]) {
  const starts = new Uint32Array(PER_SIDE * PER_SIDE + 1);
  const tileOf = (i: number) => {
    const column = Math.floor((places[i * PLACE_SIZE]! + HALF) / TILE);
    const row = Math.floor((places[i * PLACE_SIZE + 2]! + HALF) / TILE);
    return Math.min(PER_SIDE - 1, Math.max(0, row)) * PER_SIDE + Math.min(PER_SIDE - 1, Math.max(0, column));
  };
  const counts = (i: number) => kinds[i] === TREE || kindOf(kinds[i]!) !== undefined;
  for (let i = 0; i < kinds.length; i++) if (counts(i)) starts[tileOf(i) + 1]!++;
  for (let t = 0; t < PER_SIDE * PER_SIDE; t++) starts[t + 1]! += starts[t]!;
  const order = new Uint16Array(starts.at(-1)!);
  const next = starts.slice();
  for (let i = 0; i < kinds.length; i++) if (counts(i)) order[next[tileOf(i)]!++] = i;
  return { order, starts };
}
