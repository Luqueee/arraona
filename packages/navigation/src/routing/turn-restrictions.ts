import { type CellId, cellCentre } from "@arraona/shared";
import type { Edge, Roads } from "./graph";

/** Junctions use the same rounded coordinates when gathering streets and restrictions. */
export const nodeKey = (x: number, z: number) => `${Math.round(x * 20)},${Math.round(z * 20)}`;

export function turnRestrictions(
  cells: ReadonlyMap<CellId, Roads>,
  ids: Map<string, number>,
  edges: Edge[],
  junctions: { arriving: number[][]; out: number[][]; turnKey: (from: number, to: number) => number },
): Set<number> {
  const banned = new Set<number>();
  const context = { edges, banned, turnKey: junctions.turnKey };
  for (const [id, { turns }] of cells) {
    const { x, z } = cellCentre(id);
    for (const turn of turns) {
      const node = ids.get(nodeKey(turn.x + x, turn.z + z));
      // The junction may lie on a street that cars do not use.
      if (node === undefined) continue;
      for (const a of junctions.arriving[node]!) banTurns(turn, a, junctions.out[node]!, context);
    }
  }
  return banned;
}

function banTurns(
  { from, to, only }: Roads["turns"][number],
  a: number,
  outgoing: number[],
  { edges, banned, turnKey }: { edges: Edge[]; banned: Set<number>; turnKey: (from: number, to: number) => number },
) {
  if (edges[a]!.way !== from) return;
  for (const b of outgoing) {
    const back = edges[a]!.twin === b;
    // The same way twice: its other direction when forbidden, straight on when obligatory.
    const named = edges[b]!.way === to && (only ? !back : from !== to || back);
    if (only ? !named : named) banned.add(turnKey(a, b));
  }
}
