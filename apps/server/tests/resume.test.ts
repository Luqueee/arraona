import { expect, test } from "bun:test";
import { Client } from "@colyseus/sdk";
import { CITY, correction, type Motion, type Snapshot } from "@arraona/protocol";
import { serveCity } from "../src/global";

const root = `${import.meta.dir}/../../../public`;
const available = await Bun.file(`${root}/world/events.json`).exists();
test.skipIf(!available)(
  "recovers a dropped driver and removes a consenting departure",
  async () => {
    const previousDb = process.env.ARRAONA_DB;
    process.env.ARRAONA_DB = ":memory:";
    const port = 32568;
    const server = await serveCity(root, port);
    try {
      await recover(port);
    } finally {
      await server.gracefullyShutdown(false);
      if (previousDb === undefined) delete process.env.ARRAONA_DB;
      else process.env.ARRAONA_DB = previousDb;
    }
  },
  10000,
);

async function recover(port: number) {
  const client = new Client(`http://localhost:${port}`);
  const observer = await client.joinById(CITY);
  observer.onMessage("*", () => {});
  const driver = await client.joinById(CITY);
  try {
    driver.onMessage("*", () => {});
    driver.reconnection.minUptime = 0;
    const id = driver.sessionId;
    const first = Promise.withResolvers<Snapshot[number]>();
    const resumed = Promise.withResolvers<Snapshot[number]>();
    const removed = Promise.withResolvers<void>();
    let phase: "first" | "resumed" | "removed" = "first";
    observer.onMessage("cars", (cars: Snapshot) => {
      const car = cars.find(([session]) => session === id);
      if (phase === "first" && car) first.resolve(car);
      else if (phase === "resumed" && car) resumed.resolve(car);
      else if (phase === "removed" && !car) removed.resolve();
    });
    const motion: Motion = [
      "vallesa",
      null,
      "#336699",
      [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ];
    const other = structuredClone(motion);
    other[3][0] = 20;
    observer.send("motion", other);
    driver.send("motion", motion);
    const before = await first.promise;
    const reconnected = Promise.withResolvers<void>();
    driver.onReconnect(() => reconnected.resolve());
    const restored = Promise.withResolvers<unknown>();
    driver.onMessage("correction", (data) => restored.resolve(data));
    driver.connection.close(1001);
    await reconnected.promise;
    expect(driver.sessionId).toBe(id);
    expect(correction.parse(await restored.promise).slice(0, 3)).toEqual(before[1][3].slice(0, 3));
    phase = "resumed";
    const after = await resumed.promise;
    expect(after[1][0]).toBe(before[1][0]);
    expect(after[1][3].slice(0, 3)).toEqual(before[1][3].slice(0, 3));
    phase = "removed";
    await driver.leave();
    await removed.promise;
  } finally {
    await Promise.allSettled([driver.leave(), observer.leave()]);
  }
}
