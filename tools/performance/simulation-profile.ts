import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import RAPIER from "@dimforge/rapier3d-compat";
import { buildCollision, buildGround, heightAt, heightsOf } from "@arraona/engine";
import { buildGraph, planRoute, type Roads } from "@arraona/navigation";
import { readTerrain, type WorldData } from "@arraona/shared";
import { idleControls, prepareCellPhysics, Simulation, STEP } from "@arraona/simulation";
import { NetworkBuilder, trafficSource } from "@arraona/traffic";
import { specOf } from "@arraona/vehicles";
import { Simulation as TrafficSimulation } from "../../apps/web/src/app/engine/traffic/core/simulation";

// Run: bun tools/performance/simulation-profile.ts /absolute/path/to/public/world
// Times are instrumented CPU time, not frame or GPU time. The city input is never modified.
const root = process.argv[2];
if (!root) throw new Error("Provide the path to public/world");
const dir = join(root, "cells", "0_0");
const names = ["terrain.bin", "streets.json", "buildings.json", "props.json", "map.json"] as const;
const files = await Promise.all(names.map((name) => readFile(join(dir, name))));
const hashes = Object.fromEntries(files.map((file, i) => [names[i], createHash("sha256").update(file).digest("hex")]));
const json = (index: number) => JSON.parse(files[index]!.toString("utf8"));
const terrainFile = files[0]!;
const world: WorldData = {
  terrain: readTerrain(
    terrainFile.buffer.slice(terrainFile.byteOffset, terrainFile.byteOffset + terrainFile.byteLength),
  ),
  streets: json(1),
  buildings: json(2),
  props: json(3),
};
function finish<T>(generator: Generator<unknown, T, void>): T {
  for (;;) {
    const result = generator.next();
    if (result.done) return result.value;
  }
}
function timed<T>(fn: () => T): [T, number] {
  const start = performance.now();
  const result = fn();
  return [result, performance.now() - start];
}
const [ground, groundMs] = timed(() => finish(buildGround(world.terrain, world.streets)));
const heights = heightsOf(ground);
const height = (x: number, z: number) => heightAt(heights, x, z);
const [collision, collisionMs] = timed(() => finish(buildCollision(ground, world.streets)));
const [physics, prepareMs] = timed(() => finish(prepareCellPhysics("0_0", world, collision, height)));
const [source, sourceMs] = timed(() => finish(trafficSource(world)));
const builder = new NetworkBuilder((id) => id === "0_0");
builder.add("0_0", source);
const [network, networkMs] = timed(() => builder.build());
const traffic = new TrafficSimulation(height, 1859);
traffic.adopt(network);
traffic.playerX = physics.start?.x ?? 0;
traffic.playerZ = physics.start?.z ?? 0;
const [graph, graphMs] = timed(() => buildGraph(new Map([["0_0", json(4) as Roads]])));
const start = physics.start ?? { x: 0, z: 0, heading: 0 };
const end = graph.nodes.find((node) => Math.hypot(node.x - start.x, node.z - start.z) > 250);
if (!end) throw new Error("City navigation graph has no sufficiently distant destination");
const routeTimes: number[] = [];
let routes = 0;
for (let i = 0; i < 30; i++) {
  const [route, ms] = timed(() => planRoute(graph, { x: start.x, z: start.z, heading: start.heading }, end, end));
  if (i >= 5) routeTimes.push(ms);
  if (route) routes++;
}
await RAPIER.init();
const sim = new Simulation(
  RAPIER,
  {
    cells: [],
    loaded: [{ id: "0_0", x: 0, z: 0, physics }],
    groundHeight: height,
  },
  start,
  specOf("vallesa", null),
  traffic.cars,
  traffic,
);
const totals: Record<string, number> = { vehicle: 0, traffic: 0, neighbours: 0, contacts: 0, tick: 0 };
// Instrument real methods on these instances only. Inclusive traffic includes neighbour observation.
function instrument(object: object, key: string, label: string) {
  const methods = object as Record<string, (...args: never[]) => unknown>;
  const original = methods[key]!;
  methods[key] = function (this: object, ...args: never[]) {
    const start = performance.now();
    try {
      return original.apply(this, args);
    } finally {
      totals[label]! += performance.now() - start;
    }
  };
}
instrument(sim.vehicle, "update", "vehicle");
instrument(traffic, "step", "traffic");
instrument(traffic.perception, "observe", "neighbours");
// The profiler observes the existing contact reporter without changing the simulation API.
const internals = sim as unknown as { contacts: object };
instrument(internals.contacts, "report", "contacts");
function resetTotals() {
  for (const key of Object.keys(totals)) totals[key] = 0;
}
const ticks = 1200;
let activePeak = 0;
try {
  for (let i = 0; i < ticks + 240; i++) {
    if (i === 240) resetTotals();
    traffic.playerX = sim.vehicle.position.x;
    traffic.playerZ = sim.vehicle.position.z;
    const begin = performance.now();
    sim.step({
      ...idleControls,
      forward: i % 720 < 480 ? 0.7 : 0,
      back: i % 720 >= 600 ? 0.5 : 0,
      steer: i % 720 < 240 ? 0.1 : 0,
    });
    if (i >= 240) {
      totals.tick! += performance.now() - begin;
      activePeak = Math.max(activePeak, traffic.cars.filter((car) => car.active).length);
    }
  }
  routeTimes.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        scenario: "city 0_0, standalone cell, seed 1859",
        hashes,
        fixedStepSeconds: STEP,
        warmupTicks: 240,
        ticks,
        limits:
          "CPU instrumentation adds overhead; traffic includes neighbours; contacts reports only, Rapier solver remains in tick. No browser, worker transfer, server, or pedestrian crowd measured.",
        input: {
          triangleCount: collision.indices.length / 3,
          networkEdges: network.length.length,
          graphEdges: graph.edges.length,
          activeTrafficPeak: activePeak,
          routesFound: routes,
        },
        preparationMs: {
          ground: groundMs,
          collision: collisionMs,
          cellPhysics: prepareMs,
          trafficSource: sourceMs,
          network: networkMs,
          graph: graphMs,
        },
        routeMs: {
          samples: routeTimes.length,
          p50: routeTimes[Math.floor(routeTimes.length * 0.5)],
          p95: routeTimes[Math.floor(routeTimes.length * 0.95)],
        },
        tickMs: Object.fromEntries(Object.entries(totals).map(([name, value]) => [name, value / ticks])),
      },
      null,
      2,
    ),
  );
} finally {
  sim.dispose();
}
