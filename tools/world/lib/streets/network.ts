import { MAP_BOX, mapCache } from "../cell";
import { overpass } from "./sources/fetch";

export const DRIVABLE = /^(primary|secondary|tertiary|residential|unclassified|living_street|service)(_link)?$/;

interface Way {
  type: string;
  id: number;
  nodes?: number[];
  tags?: Record<string, string>;
}

export interface Network {
  /** Ids of the streets on the surface that others lead to. Stubs such as a mapped lane inside a square are left out. */
  streets: Set<number>;
  /** Those that lead only into a tunnel or out of one. They are paved, but nobody can drive on from them. */
  ramps: Set<number>;
}

/**
 * Asked of the whole map: from inside one cell, a street that joins the others beyond the border would look like a
 * stub. Streets in a tunnel are left out: the ground above them is something else.
 */
export async function loadNetwork(): Promise<Network> {
  const body = (await overpass(mapCache("osm-streets"), MAP_BOX, "way[highway];out;")) as { elements: Way[] };
  const all = body.elements.flatMap(({ type, id, nodes, tags }) =>
    type === "way" && nodes && DRIVABLE.test(tags?.highway ?? "") && !tags?.service
      ? [{ id, nodes, buried: tags?.tunnel === "yes" }]
      : [],
  );
  const ways = all.filter((w) => !w.buried);
  const parent = new Map<number, number>();
  const find = (n: number): number => {
    let root = n;
    while (parent.has(root)) root = parent.get(root)!;
    return root;
  };
  for (const w of ways)
    for (const n of w.nodes) {
      const [a, b] = [find(n), find(w.nodes[0]!)];
      if (a !== b) parent.set(a, b);
    }
  const size = new Map<number, number>();
  for (const w of ways) size.set(find(w.nodes[0]!), (size.get(find(w.nodes[0]!)) ?? 0) + 1);
  const streets = ways.filter((w) => size.get(find(w.nodes[0]!))! > 3);

  const uses = new Map<number, number>();
  for (const w of streets) for (const n of new Set(w.nodes)) uses.set(n, (uses.get(n) ?? 0) + 1);
  const mouths = new Set(all.filter((w) => w.buried).flatMap((w) => [w.nodes[0]!, w.nodes.at(-1)!]));
  const ramps = new Set<number>();
  for (let grown = true; grown;) {
    grown = false;
    for (const w of streets) {
      const ends = [w.nodes[0]!, w.nodes.at(-1)!];
      if (ramps.has(w.id) || !ends.some((n) => mouths.has(n) && uses.get(n) === 1)) continue;
      ramps.add(w.id);
      grown = true;
      for (const n of new Set(w.nodes)) uses.set(n, uses.get(n)! - 1);
      for (const n of ends) mouths.add(n);
    }
  }
  return { streets: new Set(streets.map((w) => w.id)), ramps };
}
