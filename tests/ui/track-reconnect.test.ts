import { expect, test } from "bun:test";
import type { Simulation } from "@arraona/simulation";
import type { DriveControls } from "@arraona/physics";
import { TrackClient } from "../../apps/web/src/shared/network/client";

test("track reconnects after an unexpected close but not after explicit disconnect", () => {
  const originalWebSocket = globalThis.WebSocket;
  const originalLocation = globalThis.location;
  const originalNow = performance.now;
  let now = 0;
  const sockets: FakeSocket[] = [];
  class FakeSocket {
    static OPEN = 1;
    readyState = 0;
    bufferedAmount = 0;
    onclose?: (event: { code: number }) => void;
    onmessage?: (event: { data: string }) => void;
    constructor(_url: URL) {
      sockets.push(this);
    }
    close() {
      this.onclose?.({ code: 1000 });
    }
    send() {}
  }
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
  Object.defineProperty(globalThis, "location", { configurable: true, value: new URL("http://localhost/") });
  performance.now = () => now;
  const client = new TrackClient();
  const sim = { vehicle: {} } as Simulation;
  const controls = {} as DriveControls;
  try {
    client.frame(sim, controls);
    expect(sockets).toHaveLength(1);
    sockets[0]!.onclose?.({ code: 1006 });
    client.frame(sim, controls);
    expect(sockets).toHaveLength(1);
    now = 3000;
    client.frame(sim, controls);
    expect(sockets).toHaveLength(2);
    client.disconnect();
    sockets[1]!.onclose?.({ code: 1006 });
    expect(sockets).toHaveLength(2);
  } finally {
    client.disconnect();
    globalThis.WebSocket = originalWebSocket;
    Object.defineProperty(globalThis, "location", { configurable: true, value: originalLocation });
    performance.now = originalNow;
  }
});
