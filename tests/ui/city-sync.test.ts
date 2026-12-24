import { expect, test } from "bun:test";
import { INTERVAL, type Snapshot } from "@arraona/protocol";
import { runtime } from "@arraona/shared";
import { CityClient } from "../../apps/web/src/app/engine/city";
import { pack } from "../../apps/web/src/app/engine/motion-sample";
import { useRace } from "../../apps/web/src/shared/network";

test("a moving car after repeated stationary snapshots interpolates instead of snapping", () => {
  const originalNow = performance.now;
  let now = 0;
  performance.now = () => now;
  const city = new CityClient();
  // Exercise the same snapshot handler used by the network listener.
  const receiver = city as unknown as { snapshot(value: Snapshot): void };
  const snapshot = (x: number) => {
    const values = pack(runtime.car);
    values[0] = x;
    receiver.snapshot([["peer", ["vallesa", null, "#ffffff", values]]]);
  };
  try {
    snapshot(0);
    for (now = INTERVAL; now <= 1000; now += INTERVAL) snapshot(0);
    snapshot(2);
    const peer = useRace.getState().peers[0]! as unknown as { before: number[]; after: number[] };
    expect(peer.before[0]).toBe(0);
    expect(peer.after[0]).toBe(2);
  } finally {
    performance.now = originalNow;
    useRace.setState({ peers: [] });
  }
});
