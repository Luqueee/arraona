import { Client, type Room } from "@colyseus/sdk";
import {
  CAPACITY,
  CITY,
  INTERVAL,
  type Marker,
  type Motion,
  type Snapshot,
} from "../../app/game/multiplayer/cityProtocol";
import { serveCity } from "./global";

const PORT = 2568;
const PLAYERS = 100;
const duration = Number(process.argv[2] ?? 10);
const root = process.argv[3] ?? "public";
if (!Number.isFinite(duration) || duration <= 0 || duration > 300) {
  throw new Error("Usage: bun tools/multiplayer/load.ts [duration-seconds (0-300]] [world-root]");
}

type Driver = {
  room: Room;
  x: number;
  z: number;
  lastCars?: number;
  lastMap?: number;
};

const percentile = (values: number[], p: number) => {
  if (!values.length) return "n/a";
  values.sort((a, b) => a - b);
  return values[Math.ceil(values.length * p) - 1]!.toFixed(1);
};
const memory = () => {
  const { rss, heapUsed } = process.memoryUsage();
  return `RSS ${(rss / 1048576).toFixed(1)} MiB, heap ${(heapUsed / 1048576).toFixed(1)} MiB`;
};

async function scenario(name: string, position: (index: number) => [number, number]) {
  const drivers: Driver[] = [];
  const cadence: number[] = [],
    markerCadence: number[] = [],
    peers: number[] = [],
    markerCounts: number[] = [];
  let snapshots = 0,
    maps = 0,
    spawns = 0,
    measuring = false;
  let timer: ReturnType<typeof setInterval> | undefined;
  try {
    for (let i = 0; i < PLAYERS; i++) {
      const room = await new Client(`http://localhost:${PORT}`).joinById(CITY);
      const [x, z] = position(i);
      const driver: Driver = { room, x, z };
      drivers.push(driver);
      room.onMessage("*", () => {});
      room.onMessage("spawn", () => {
        spawns++;
      });
      room.onMessage("cars", (cars: Snapshot) => {
        if (!measuring) return;
        const now = performance.now();
        if (driver.lastCars !== undefined) cadence.push(now - driver.lastCars);
        driver.lastCars = now;
        snapshots++;
        peers.push(cars.length);
      });
      room.onMessage("map", (markers: Marker[]) => {
        if (!measuring) return;
        const now = performance.now();
        if (driver.lastMap !== undefined) markerCadence.push(now - driver.lastMap);
        driver.lastMap = now;
        maps++;
        markerCounts.push(markers.length);
      });
    }

    let capacityResult = "accepted";
    try {
      const extra = await new Client(`http://localhost:${PORT}`).joinById(CITY);
      await extra.leave();
    } catch (error) {
      capacityResult = `rejected (${error instanceof Error ? error.message : String(error)})`;
    }

    const start = performance.now();
    const send = () => {
      const elapsed = (performance.now() - start) / 1000;
      for (const { room, x, z } of drivers) {
        // Four wheels with drop, spin and steering: 22 numeric values in total.
        const spin = (elapsed * 5) / 0.35;
        const motion: Motion = [
          "vallesa",
          null,
          "#336699",
          [x, 0, z + elapsed * 5, 0, 0, 0, 1, 5, 0, 0, 0, spin, 0, 0, spin, 0, 0, spin, 0, 0, spin, 0],
        ];
        room.send("motion", motion);
      }
    };
    send();
    timer = setInterval(send, INTERVAL);
    // Let all drivers register before collecting steady-state metrics.
    await Bun.sleep(1000);
    measuring = true;
    const before = memory();
    const measuredAt = performance.now();
    await Bun.sleep(duration * 1000);
    const seconds = (performance.now() - measuredAt) / 1000;
    measuring = false;
    clearInterval(timer);
    timer = undefined;
    console.log(
      `\n${name}: ${drivers.length} players, ${seconds.toFixed(1)}s; capacity ${CAPACITY}, 101st ${capacityResult}; spawn corrections ${spawns}`,
    );
    console.log(
      `  cars: ${snapshots} snapshots (${(snapshots / seconds).toFixed(1)}/s aggregate), cadence p50 ${percentile(cadence, 0.5)}ms p95 ${percentile(cadence, 0.95)}ms; visible peers p50 ${percentile(peers, 0.5)} p95 ${percentile(peers, 0.95)}`,
    );
    console.log(
      `  markers: ${maps} messages (${(maps / seconds).toFixed(1)}/s aggregate), cadence p50 ${percentile(markerCadence, 0.5)}ms p95 ${percentile(markerCadence, 0.95)}ms; count p50 ${percentile(markerCounts, 0.5)} p95 ${percentile(markerCounts, 0.95)}`,
    );
    console.log(`  process memory (server + clients): start ${before}; end ${memory()}`);
  } finally {
    clearInterval(timer);
    await Promise.allSettled(drivers.map(({ room }) => room.leave()));
  }
}

const server = await serveCity(root, PORT);
try {
  console.log(`Load benchmark: ${PLAYERS} SDK clients, motion every ${INTERVAL}ms at 5 m/s; ${duration}s per scenario`);
  // 50 rows, two lanes 6m apart; each row is 6m from the next.
  await scenario("Same street", (i) => [(i % 2) * 6, Math.floor(i / 2) * 6]);
  // Well beyond the 300m visibility radius, including during forward motion.
  await scenario("Spread", (i) => [(i % 10) * 700, Math.floor(i / 10) * 700]);
} finally {
  await server.gracefullyShutdown(false);
}
