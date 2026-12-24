import type { CellId } from "../contracts";
import { buildGraph, type Graph, type Roads } from "./graph";
import { type Origin, type Place, type Plan, planRoute } from "./route";

// Finds routes off the main thread, over every cell of the map whether it is loaded or not.

export interface RouteOrder {
  id: number;
  cells: readonly CellId[];
  /** Null only gets the streets ready. */
  route: { from: Origin; goal: Place; pin: Place } | null;
}
export type RouteReply = { id: number; plan: Plan | null } | { id: number; error: string };

let graph: Promise<Graph> | null = null;

async function load(cells: readonly CellId[]): Promise<Graph> {
  const files = await Promise.allSettled(
    cells.map(async (id) => {
      // The cells around the player go first.
      const response = await fetch(`/world/cells/${id}/map.json`, { priority: "low" });
      if (!response.ok) throw new Error(`map.json of ${id}: HTTP ${response.status}`);
      const { streets, signals = [], turns = [] } = (await response.json()) as Pick<Roads, "streets"> & Partial<Roads>;
      return [id, { streets, signals, turns }] as const;
    }),
  );
  // A cell that cannot be read is a hole that routes go round; without any there is nothing to go by.
  const read = files.flatMap((file) => {
    if (file.status === "fulfilled") return [file.value];
    console.error(file.reason);
    return [];
  });
  if (read.length === 0) throw new Error("No streets");
  return buildGraph(new Map(read));
}

self.onmessage = async ({ data: { id, cells, route } }: MessageEvent<RouteOrder>) => {
  try {
    graph ??= load(cells);
    const streets = await graph;
    const plan = route && planRoute(streets, route.from, route.goal, route.pin);
    const transfer = plan ? [plan.line.buffer, plan.at.buffer, plan.time.buffer, plan.half.buffer] : [];
    self.postMessage({ id, plan } satisfies RouteReply, { transfer });
  } catch (cause) {
    // The next question tries again.
    graph = null;
    self.postMessage({ id, error: String(cause) } satisfies RouteReply);
  }
};
