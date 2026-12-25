import { type CellId, runtime } from "@arraona/shared";
import { onRestoreStreet } from "@arraona/simulation";
import { type Network, type SignalSource } from "@arraona/traffic";
import { cells, groundHeight, useCells } from "~/shared/world";

import { Simulation } from "./core/simulation";
import { syncTraffic } from "./sync";
import type { Order } from "./worker";
export { Simulation } from "./core/simulation";

export interface Traffic {
  /** Advances every car; call it once per physics step. */
  step(dt: number): void;
  /** Hands the car to the physics: its pose is no longer written here and the others drive around it as it stands. */
  suspend(slot: number): void;
  /**
   * Takes it back. `knock` is the largest change of speed of the crash, in m/s; after a mere brush the car drives on at
   * once. A light one keeps the driver there for some seconds; from `WRECKING` on the car is broken. One that cannot get back
   * to its lane stays put and vanishes out of sight.
   */
  release(slot: number, knock?: number): void;
  dispose(): void;
}

let current: Simulation | null = null;

/**
 * Traffic on the loaded cells. Fills `runtime.traffic` once and keeps those objects for as long as it lives. The network
 * is built in a worker, so the streets of a cell stay empty for a moment after it arrives.
 */
export function createTraffic(seed = 1859): Traffic {
  const simulation = new Simulation(groundHeight, seed);
  current = simulation;
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = ({ data }: MessageEvent<Network>) => simulation.adopt(data);
  const { sights, sight, roads, road } = simulation;
  const unsubscribe = cells.subscribe({
    arrive({ id, traffic }) {
      if (!traffic) return;
      const { sight: buildings, buffers: _, ...source } = traffic;
      sights.set(id, buildings);
      sight.forget();
      roads.set(id, source.road);
      road.forget();
      worker.postMessage({ add: id, source, known: useCells.getState().known } satisfies Order);
    },
    leave({ id }) {
      sights.delete(id);
      sight.forget();
      simulation.mendSignals(id);
      roads.delete(id);
      road.forget();
      worker.postMessage({ remove: id } satisfies Order);
    },
  });
  const stopListening = onRestoreStreet(() => simulation.restore());
  const shared = syncTraffic(runtime.traffic, simulation);
  return {
    step: (dt) => shared.step(dt),
    suspend: (slot) => simulation.suspend(slot),
    release: (slot, knock) => {
      simulation.release(slot, knock);
      shared.impact(slot, knock ?? 0);
    },
    dispose() {
      unsubscribe();
      stopListening();
      shared.dispose();
      worker.terminate();
      if (current === simulation) current = null;
    },
  };
}

export const trafficSignals = (): SignalSource | null => current;

/** Tells traffic that a signal has been knocked down, or stands again. A cell that comes back starts whole. */
export function breakSignal(cell: CellId, index: number, broken: boolean): void {
  current?.breakSignal(cell, index, broken);
}
