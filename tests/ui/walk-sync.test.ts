import { afterEach, expect, mock, test } from "bun:test";
import { INTERVAL, type Walk } from "@arraona/protocol";
import { animateWalkers, connectWalk, useWalk, walkMarker } from "../../apps/web/src/shared/network/walk";

let now = 0;
const clock = mock(() => now);
const originalNow = performance.now;
afterEach(() => {
  performance.now = originalNow;
});

function setup() {
  const handlers = new Map<string, (snapshot: unknown) => void>();
  const room = {
    sessionId: "self",
    send() {},
    onMessage(type: string, handler: (snapshot: unknown) => void) {
      handlers.set(type, handler);
      return () => handlers.delete(type);
    },
  } as unknown as Parameters<typeof connectWalk>[0];
  const close = connectWalk(room);
  return { emit: (type: string, snapshot: unknown) => handlers.get(type)!(snapshot), close };
}

function pose(x: number, mode: Walk["mode"] = "foot", heading = 0): Walk {
  return { person: "person", mode, position: [x, 0, 0], heading, speed: 0, gait: "idle" };
}

test("early pedestrian packets continue from the rendered position and shortest heading", () => {
  performance.now = clock;
  now = 0;
  const { emit, close } = setup();
  try {
    emit("walk:nearby", [["peer", pose(0, "foot", Math.PI - 0.1)]]);
    emit("walk:nearby", [["peer", pose(8, "foot", -Math.PI + 0.1)]]);
    now = INTERVAL / 2;
    animateWalkers();
    expect(useWalk.getState().walkers[0]!.state.position[0]).toBeCloseTo(4);
    emit("walk:nearby", [["peer", pose(10, "foot", -Math.PI + 0.2)]]);
    animateWalkers();
    const state = useWalk.getState().walkers[0]!.state;
    expect(state.position[0]).toBeCloseTo(4);
    expect(Math.abs(state.heading)).toBeCloseTo(Math.PI);
  } finally {
    close();
  }
});

test("mode changes snap and disconnect clears nearby and map state", () => {
  performance.now = clock;
  now = 0;
  const { emit, close } = setup();
  emit("walk:nearby", [
    ["self", pose(1)],
    ["peer", pose(0, "car")],
  ]);
  emit("walk:map", [["peer", pose(5)]]);
  now = INTERVAL;
  emit("walk:nearby", [["peer", pose(8)]]);
  animateWalkers();
  expect(useWalk.getState().walkers).toHaveLength(1);
  expect(useWalk.getState().walkers[0]!.state.position[0]).toBe(8);
  expect(walkMarker("peer")?.x).toBe(8);
  close();
  expect(useWalk.getState().walkers).toEqual([]);
  expect(walkMarker("peer")).toBeUndefined();
});
