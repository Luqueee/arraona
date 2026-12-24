import { Client, type Room } from "@colyseus/sdk";
import { CAPACITY, CarsDecoder, CITY, INTERVAL, type Motion, type Marker } from "@arraona/protocol";
import { consola } from "consola";

const log = consola.withTag("stress");
const drivers: ReturnType<typeof attach>[] = [];
const cadence: number[] = [];
const recovery: number[] = [];
const delays = [0, 50, 100, 200];
let measuring = false,
  invalid = 0,
  bytes = 0,
  corrections = 0;

function attach(room: Room, index: number) {
  const decoder = new CarsDecoder();
  const id = room.sessionId;
  const state = { room, index, pending: [] as number[], online: true, resumed: false, last: 0, frames: 0, maps: 0 };
  room.reconnection.minUptime = 0;
  let droppedAt = 0;
  room.onDrop(() => {
    state.online = false;
    droppedAt = performance.now();
    state.pending.length = 0;
    decoder.reset();
  });
  room.onReconnect(() => {
    state.online = true;
    state.resumed = room.sessionId === id;
    state.frames = state.maps = 0;
    room.send("cars-binary", 1);
  });
  room.onMessage("*", () => {});
  room.onMessage("map", (markers: Marker[]) => {
    if (measuring && markers.length === CAPACITY) state.maps++;
  });
  room.onMessage("correction", () => {
    if (measuring) corrections++;
  });
  room.onMessage("cars-bin", (raw: Uint8Array) => {
    const cars = decoder.decode(raw);
    if (!measuring) return;
    if (cars?.length !== CAPACITY - 1) invalid++;
    const now = performance.now();
    if (state.resumed && !state.frames) recovery.push(now - droppedAt);
    if (state.last) cadence.push(now - state.last);
    state.last = now;
    state.frames++;
    bytes += raw.byteLength;
  });
  room.send("cars-binary", 1);
  return state;
}

function send(driver: ReturnType<typeof attach>, elapsed: number, tick: number) {
  if (!driver.online) return;
  const { index, pending, room } = driver;
  pending.push(elapsed);
  // Hold a fifth of the uplinks for five ticks, then drain them in order.
  if (index % 5 === 0 && tick % 5 !== 0) return;
  const due = elapsed - delays[index % delays.length]!;
  while (pending.length && pending[0]! <= due) {
    const distance = pending.shift()! * 0.005;
    const spin = distance / 0.35;
    const motion: Motion = [
      "vallesa",
      null,
      "#336699",
      [
        (index % 10) * 9,
        0,
        Math.floor(index / 10) * 9 + distance,
        0,
        0,
        0,
        1,
        5,
        0,
        0,
        0,
        spin,
        0,
        0,
        spin,
        0,
        0,
        spin,
        0,
        0,
        spin,
        0,
      ],
    ];
    room.send("motion", motion);
  }
}

function report(seconds: number) {
  const missing = drivers.filter((d) => !d.online || !d.frames || !d.maps || (d.index % 10 === 0 && !d.resumed));
  cadence.sort((a, b) => a - b);
  const at = (p: number) => cadence[Math.ceil(cadence.length * p) - 1]?.toFixed(1);
  log.info(
    `${recovery.length} sessions resumed · slowest first snapshot ${Math.max(...recovery).toFixed(1)} ms · ${corrections} corrections · ${invalid} invalid snapshots`,
  );
  log.info(
    `Cars (${cadence.length} intervals) · p50 ${at(0.5)} ms · p95 ${at(0.95)} ms · p99 ${at(0.99)} ms · ${(bytes / seconds / drivers.length / 1024).toFixed(1)} KiB/s per client`,
  );
  if (invalid || missing.length)
    throw new Error(`Incomplete delivery or recovery for ${missing.length} drivers; ${invalid} invalid snapshots`);
}

let timer: ReturnType<typeof setInterval> | undefined;
try {
  const client = new Client("http://localhost:2568");
  for (let i = 0; i < CAPACITY; i++) drivers.push(attach(await client.joinById(CITY), i));
  log.start(`${drivers.length} clients · ${delays.join("/")} ms uplink delay · 20% bursty · 10% disconnect`);
  const start = performance.now();
  let tick = 0;
  timer = setInterval(() => {
    const elapsed = performance.now() - start;
    for (const driver of drivers) send(driver, elapsed, tick);
    tick++;
  }, INTERVAL);
  await Bun.sleep(1500);
  const begin = performance.now();
  process.send?.("start");
  measuring = true;
  for (const driver of drivers) if (driver.index % 10 === 0) driver.room.connection.close(1001);
  await Bun.sleep(Number(process.argv[2]) * 1000);
  measuring = false;
  process.send?.("stop");
  report((performance.now() - begin) / 1000);
} finally {
  clearInterval(timer);
  await Promise.allSettled(drivers.map((d) => d.room.leave()));
  process.disconnect?.();
}
