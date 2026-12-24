import { Client, type Room } from "@colyseus/sdk";
import { CAPACITY, CITY, INTERVAL, type Marker, type Motion, type Snapshot } from "@arraona/protocol";
import { consola } from "consola";
import { z } from "zod";
import { serveCity } from "./global";

const PORT = 2568;
const options = z.object({
  duration: z.coerce.number().positive().max(300).default(10),
  root: z.string().default("public"),
  players: z.coerce.number().int().min(2).max(CAPACITY).default(CAPACITY),
});
const [, , seconds, worldRoot, players] = process.argv;
const result = options.safeParse({ duration: seconds, root: worldRoot, players });
if (!result.success) {
  throw new Error(`Usage: bun apps/server/src/load.ts [seconds (0-300]] [world-root] [players 2-${CAPACITY}]`);
}
const { duration, root, players: PLAYERS } = result.data;

type Driver = {
  room: Room;
  x: number;
  z: number;
  lastCars?: number;
  lastMap?: number;
};

const log = consola.withTag("load");

function distribution(values: number[], unit = "") {
  if (!values.length) return "no samples";
  values.sort((a, b) => a - b);
  const at = (p: number) => values[Math.ceil(values.length * p) - 1]!.toFixed(1) + unit;
  return `p50 ${at(0.5)} · p95 ${at(0.95)}`;
}

function report(label: string, seconds: number, cadence: number[], sizes: number[]) {
  const count = sizes.length;
  log.info(`${label} · ${count} messages · ${(count / seconds).toFixed(1)}/s aggregate`);
  if (count) log.info(`  Cadence: ${distribution(cadence, " ms")} | Players per message: ${distribution(sizes)}`);
}

const memory = () => {
  const { rss, heapUsed } = process.memoryUsage();
  return `RSS ${(rss / 1048576).toFixed(1)} MiB, heap ${(heapUsed / 1048576).toFixed(1)} MiB`;
};

async function checkCapacity() {
  if (PLAYERS !== CAPACITY) return;
  const extra = await new Client(`http://localhost:${PORT}`).joinById(CITY).catch(() => null);
  if (!extra) return;
  await extra.leave();
  throw new Error("Room capacity exceeded");
}

async function scenario(name: string, position: (index: number) => [number, number]) {
  const drivers: Driver[] = [];
  const cadence: number[] = [],
    markerCadence: number[] = [],
    peers: number[] = [],
    markerCounts: number[] = [];
  let spawns = 0,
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
        peers.push(cars.length);
      });
      room.onMessage("map", (markers: Marker[]) => {
        if (!measuring) return;
        const now = performance.now();
        if (driver.lastMap !== undefined) markerCadence.push(now - driver.lastMap);
        driver.lastMap = now;
        markerCounts.push(markers.length);
      });
    }

    await checkCapacity();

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
    const after = memory();
    log.info(`${name} · ${drivers.length}/${CAPACITY} players · ${seconds.toFixed(1)} s · ${spawns} spawn corrections`);
    report("Nearby cars", seconds, cadence, peers);
    report("Map markers", seconds, markerCadence, markerCounts);
    log.info(`Memory (server + clients) · ${before} → ${after}`);
    if (seconds >= 1 && (!markerCounts.length || markerCounts.some((count) => count !== PLAYERS)))
      throw new Error("Missing global map markers");
    if (name === "Spread" ? peers.length !== 0 : !peers.length || peers.some((count) => count !== PLAYERS - 1))
      throw new Error("Unexpected nearby car delivery");
    log.success(`${name} passed`);
  } finally {
    clearInterval(timer);
    await Promise.allSettled(drivers.map(({ room }) => room.leave()));
  }
}

const server = await serveCity(root, PORT);
try {
  log.start(`Benchmark · ${PLAYERS} SDK clients · 5 m/s · ${INTERVAL} ms updates · ${duration} s per scenario`);
  // Two lanes 6m apart; each row is 6m from the next.
  await scenario("Same street", (i) => [(i % 2) * 6, Math.floor(i / 2) * 6]);
  // Well beyond the 300m visibility radius, including during forward motion.
  await scenario("Spread", (i) => [(i % 10) * 700, Math.floor(i / 10) * 700]);
} finally {
  await server.gracefullyShutdown(false);
}
