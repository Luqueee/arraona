import { expect, test } from "bun:test";
import { runtime } from "@arraona/shared";
import { idleControls, STEP } from "@arraona/simulation";
import { replay, replaySimulation } from "../../tools/performance/simulation-replay";
import { cells, useCells } from "../../apps/web/src/shared/world/cells";
import { closeMap, follow, setStage } from "../../apps/web/src/shared/world/stream";

for (const scene of ["track", "city"] as const) {
  test(`${scene}: identical tick inputs preserve vehicle state at 30, 60 and 120 Hz`, () => {
    const reference = replay(120, 6, scene);
    expect(reference.ticks).toBe(720);
    for (const rate of [30, 60] as const) {
      const result = replay(rate, 6, scene);
      expect(result.ticks).toBe(reference.ticks);
      expect(result.gear).toBe(reference.gear);
      expect(result.impact).toBeCloseTo(reference.impact, 5);
      for (let i = 0; i < 3; i++) {
        expect(result.position[i]!).toBeCloseTo(reference.position[i]!, 5);
        expect(result.velocity[i]!).toBeCloseTo(reference.velocity[i]!, 5);
        expect(result.renderedPosition[i]!).toBeCloseTo(reference.renderedPosition[i]!, 5);
      }
    }
  });

  test(`${scene}: rendering halfway between fixed steps interpolates the vehicle pose`, () => {
    const sim = replaySimulation(scene);
    try {
      const controls = { ...idleControls, forward: 1 };
      for (let i = 0; i < 120; i++) sim.advance(STEP, controls);
      sim.publish(runtime);
      const previous = [...runtime.car.position];
      sim.advance(STEP / 2, controls);
      sim.publish(runtime);
      const halfway = [...runtime.car.position];
      sim.advance(STEP / 2, controls);
      sim.publish(runtime);
      const current = [...runtime.car.position];
      expect(Math.hypot(...current.map((value, i) => value - previous[i]!))).toBeGreaterThan(0.001);
      for (let i = 0; i < 3; i++) {
        expect(halfway[i]!).toBeCloseTo((previous[i]! + current[i]!) / 2, 5);
      }
    } finally {
      sim.dispose();
    }
  });
}

function replayWorker(workers: ReplayWorker[]) {
  return class FakeWorker {
    messages: { type: string; id?: string; request: number }[] = [];
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: { message: string }) => void) | null = null;
    constructor() {
      workers.push(this);
    }
    postMessage(message: { type: string; id?: string; request: number }) {
      this.messages.push(message);
    }
    terminate() {}
    receive(data: { type: string; id: string; visuals?: object }) {
      const request = this.messages.find((m) => m.type === "build" && m.id === data.id)!.request;
      this.onmessage?.({ data: { ...data, request, effective: "ts" } });
    }
  };
}
type ReplayWorker = {
  messages: { type: string; id?: string; request: number }[];
  receive(data: { type: string; id: string; visuals?: object }): void;
};

test("late and out-of-order cell worker replies cannot restore a cancelled city cell", () => {
  const previousWorker = globalThis.Worker;
  const previousKnown = useCells.getState().known;
  const workers: ReplayWorker[] = [];
  globalThis.Worker = replayWorker(workers) as unknown as typeof Worker;
  const arrived: string[] = [];
  const detach = setStage({
    arrive: (id) => arrived.push(id),
    leave() {},
    setFar() {},
  });
  const ground = (id: string) => ({
    type: "ground",
    id,
    heights: {},
    decks: [],
    water: [],
    physics: {},
    traffic: {},
  });
  try {
    useCells.setState({ known: ["0_0", "3_0"] });
    follow(0, 0, 0, 0);
    const worker = workers[0]!;
    expect(worker.messages[0]).toMatchObject({ type: "build", id: "0_0" });
    follow(3000, 0, 0, 0);
    expect(worker.messages).toContainEqual({ type: "cancel", id: "0_0", request: worker.messages[0]!.request });
    worker.receive(ground("0_0"));
    expect(cells.loaded.has("0_0")).toBe(false);
    worker.receive({ type: "stopped", id: "0_0" });
    follow(3000, 0, 0, 0);
    const current = workers.find((item) =>
      item.messages.some((message) => message.type === "build" && message.id === "3_0"),
    )!;
    current.receive(ground("3_0"));
    current.receive({ type: "visuals", id: "3_0", visuals: {} });
    worker.receive(ground("0_0"));
    worker.receive({ type: "visuals", id: "0_0", visuals: {} });
    expect(cells.loaded.has("0_0")).toBe(false);
    expect(cells.loaded.has("3_0")).toBe(true);
    expect(arrived).toEqual(["3_0"]);
  } finally {
    closeMap();
    detach();
    useCells.setState({ known: previousKnown, loading: [] });
    globalThis.Worker = previousWorker;
  }
});
