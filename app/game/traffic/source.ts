import type { Deck, Placed, Ring, StreetWay, Turn, WorldData } from "../contracts";
import { findCuts, type StreetCut } from "../world/closures/cuts";
import { paintRoad, paintSight } from "./raster";

/** What traffic needs to know about a cell, in the cell's own coordinates. */
export interface TrafficSource {
  ways: StreetWay[];
  crossings: WorldData["streets"]["crossings"];
  signals: Placed[];
  /** Stop lines. */
  stops: Ring[];
  /** Give-way lines. */
  gives: Ring[];
  turns: Turn[];
  decks: Deck[];
  /** Streets that cross a side of the cell. */
  cuts: StreetCut[];
  road: Uint8Array<ArrayBuffer>;
  sight: Uint8Array<ArrayBuffer>;
  /** To be transferred when this goes to another thread. */
  buffers: ArrayBuffer[];
}

/** Takes some 200 ms in steps: meant for a worker. */
export function* trafficSource({
  streets,
  buildings,
}: Pick<WorldData, "streets" | "buildings">): Generator<void, TrafficSource, void> {
  const road = paintRoad(streets);
  yield;
  const sight = paintSight(buildings);
  yield;
  const cuts = yield* findCuts(streets);
  return {
    ways: streets.ways,
    crossings: streets.crossings,
    signals: streets.signals,
    stops: streets.markings.filter((m) => m.kind === "stop").map((m) => m.path),
    gives: streets.markings.filter((m) => m.kind === "yield").map((m) => m.path),
    turns: streets.turns ?? [],
    decks: streets.decks ?? [],
    cuts,
    road,
    sight,
    buffers: [road.buffer, sight.buffer],
  };
}
