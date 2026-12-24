import { expect, test } from "bun:test";
import { runtime } from "@arraona/shared";
import type { Network } from "@arraona/traffic";
import { Simulation } from "../../apps/web/src/app/engine/traffic/traffic";

test("takes over shared cars after the road network finishes loading", () => {
  const simulation = new Simulation(() => 0, 1);
  const shared = runtime.traffic.map((car, index) => ({ ...car, active: index === 0, serial: index + 1 }));
  simulation.followTraffic(shared, 0);
  simulation.takeOver();
  simulation.adopt({
    signalGroup: new Uint8Array(),
    groupPhases: new Uint8Array(),
    signalPhase: new Uint8Array(),
    groupStart: new Float32Array(),
    signalsOf: new Map(),
    length: new Float32Array(),
    movement: new Uint8Array(),
    ring: new Int32Array(),
  } as unknown as Network);
  simulation.suspend(0);
  simulation.release(0, 2);
  expect(runtime.traffic[0]!.hazards).toBe(true);
});
