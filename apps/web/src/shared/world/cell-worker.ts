/// <reference lib="webworker" />
import { type CellId, type Deck, type Water, type WorldData, cellCentre, sampleTerrain } from "@arraona/shared";
import { buildLightMap, type LightMap, type ShopLight } from "./light-map";
import { type CellPhysics, prepareCellPhysics } from "@arraona/simulation";
import { type TrafficSource, trafficSource } from "@arraona/traffic";
import {
  buildBuildings,
  type Sink,
  type Chunked,
  DeckHeights,
  buildLayers,
  type GroundLayer as Layer,
  parkAccessFences,
  type Joined,
  type Heights,
  buildCollision,
  buildGround,
  heightAt,
  heightsOf,
  buildPlaques,
  buildWater,
  geometryPositions,
  type GeometryProcessor,
  type GeometryVariant,
} from "@arraona/engine";
import { type Far, buildFar } from "./far/build";
import { type PropModels, loadPropModels } from "./props/models";
import { type CellProps, placeProps } from "./props/placement";
import { addLightVisibility } from "./light-visibility";
import { geometryProcessor } from "./worker-geometry";
import { loadCell, buffersIn } from "./worker-io";

/** Work for this thread: one cell at a time, or the far view. */
export type Order =
  | {
      type: "build";
      id: CellId;
      request: number;
      joined: Joined;
      geometry?: GeometryVariant | "ts";
    }
  | { type: "cancel"; id: CellId; request: number }
  | { type: "far"; known: readonly CellId[] };

/** Everything there is to see of a cell. */
export interface Visuals {
  ground: Map<Layer, Chunked>;
  buildings: Record<keyof Sink, Chunked | null>;
  lights: LightMap;
  props: CellProps;
  water: Chunked | null;
  plaques: Chunked | null;
}

export type Report =
  | {
      type: "ground";
      id: CellId;
      request: number;
      heights: Heights;
      decks: Deck[];
      water: Water[];
      physics: CellPhysics;
      traffic: TrafficSource;
    }
  | {
      type: "visuals";
      id: CellId;
      request: number;
      visuals: Visuals;
      effective: GeometryVariant | "ts" | "mixed";
    }
  | { type: "far"; far: Far }
  | { type: "stopped"; id: CellId; request: number }
  | { type: "failed"; id: CellId; request: number; message: string };

/** Time between looks at the messages, milliseconds. */
const SLICE = 40;
const cancelled = new Set<CellId>();
let loading: { id: CellId; request: number; controller: AbortController } | undefined;
const channel = new MessageChannel();
let models: Promise<PropModels> | undefined;
async function regroup(id: CellId, chunks: (Chunked | null)[], processor: GeometryProcessor): Promise<void> {
  for (const chunk of chunks) {
    if (!chunk) continue;
    const groups = processor(geometryPositions(chunk), chunk.index);
    chunk.ranges = groups.ranges;
    chunk.boxes = groups.boxes;
    // Allow cancellation between batches, even when each batch finishes quickly.
    await breathe();
    if (cancelled.has(id)) throw new Stopped();
  }
}

/** Ends the current task, so that a message can come in. */
function breathe() {
  const { promise, resolve } = Promise.withResolvers<void>();
  channel.port1.onmessage = () => resolve();
  channel.port2.postMessage(null);
  return promise;
}

class Stopped extends Error {}

async function run<Result>(id: CellId, steps: Generator<unknown, Result, void>): Promise<Result> {
  if (cancelled.has(id)) throw new Stopped();
  for (let until = performance.now() + SLICE; ;) {
    const step = steps.next();
    if (step.done) return step.value;
    if (performance.now() < until) continue;
    await breathe();
    if (cancelled.has(id)) throw new Stopped();
    until = performance.now() + SLICE;
  }
}

const report = (message: Report) => postMessage(message, { transfer: [...buffersIn(message)] });

function propModels(): Promise<PropModels> {
  models ??= loadPropModels().catch((cause: unknown) => {
    models = undefined;
    throw cause;
  });
  return models;
}

async function far(known: readonly CellId[]) {
  const path = "/world/far.bin";
  const response = await fetch(path);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const file = await response.arrayBuffer();
  report({
    type: "far",
    far: buildFar(file, new Set(known), (await propModels()).trees),
  });
}

async function build(
  { id, request, joined, geometry: variant }: Extract<Order, { type: "build" }>,
  signal: AbortSignal,
) {
  const placing = propModels();
  const world = await loadCell(id, signal);
  const { x, z } = cellCentre(id);
  const ground = await run(id, buildGround(world.terrain, world.streets, joined));
  const heights = heightsOf(ground);
  const bridges = world.streets.decks?.map((deck) => new DeckHeights(deck, 0, 0)) ?? [];
  // Lamps and parked cars over the river stand on the bridge.
  const groundHeight = (px: number, pz: number) =>
    bridges.reduce((top, bridge) => Math.max(top, bridge.at(px, pz)), heightAt(heights, px, pz));
  const accessFences = parkAccessFences(id);
  const collision = await run(
    id,
    buildCollision(
      ground,
      accessFences.length
        ? {
            ...world.streets,
            fences: [...(world.streets.fences ?? []), ...accessFences],
          }
        : world.streets,
    ),
  );
  const physics = await run(id, prepareCellPhysics(id, world, collision, groundHeight));
  const props = await run(id, placeProps(world, groundHeight, await placing, x, z));
  const traffic = await run(id, trafficSource(world));
  report({
    type: "ground",
    id,
    request,
    heights,
    decks: world.streets.decks ?? [],
    water: world.streets.water ?? [],
    physics,
    traffic,
  });

  await buildVisuals({ id, request, variant, world, ground, x, z, bridges, groundHeight, props });
}

async function buildVisuals({
  id,
  request,
  variant,
  world,
  ground,
  x,
  z,
  bridges,
  groundHeight,
  props,
}: {
  id: CellId;
  request: number;
  variant: GeometryVariant | "ts" | undefined;
  world: WorldData;
  ground: Parameters<typeof buildLayers>[1];
  x: number;
  z: number;
  bridges: DeckHeights[];
  groundHeight: (x: number, z: number) => number;
  props: CellProps;
}) {
  const layers = await run(id, buildLayers(world, ground, x, -z));
  addLightVisibility(layers, bridges, (px, pz) => sampleTerrain(world.terrain, px, pz));
  const shopLights: ShopLight[] = [];
  const buildings = await run(id, buildBuildings(world.buildings.parts, world.terrain, world.streets, shopLights));
  const water = buildWater(world.streets.water ?? [], world.terrain, x, -z);
  const plaques = buildPlaques(world.props.plaques, groundHeight);
  const lights = buildLightMap(id, world.props, shopLights);
  let effective: GeometryVariant | "ts" | "mixed" = "ts";
  if (variant) {
    const processor = await geometryProcessor(variant);
    const before = processor.variant ?? "ts";
    if (cancelled.has(id)) throw new Stopped();
    await regroup(id, [...layers.values(), ...Object.values(buildings), water, plaques], processor);
    effective = before === (processor.variant ?? "ts") ? before : "mixed";
  }
  report({
    type: "visuals",
    id,
    request,
    effective,
    visuals: { ground: layers, buildings, lights, props, water, plaques },
  });
}
onmessage = async ({ data }: MessageEvent<Order>) => {
  if (data.type === "far") {
    // Without it the city simply ends in the haze.
    await far(data.known).catch((cause: unknown) => console.error(cause));
    close();
    return;
  }
  const { id, request } = data;
  if (data.type === "cancel") {
    if (loading?.request === request && loading.id === id) {
      cancelled.add(id);
      loading.controller.abort();
    }
    return;
  }
  cancelled.delete(id);
  const controller = new AbortController();
  loading = { id, request, controller };
  try {
    await build(data, controller.signal);
  } catch (cause) {
    if (cause instanceof Stopped || cancelled.has(id)) report({ type: "stopped", id, request });
    else
      report({
        type: "failed",
        id,
        request,
        message: cause instanceof Error ? cause.message : String(cause),
      });
  } finally {
    loading = undefined;
    cancelled.delete(id);
  }
};
