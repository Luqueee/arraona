import { Client, type Room } from "@colyseus/sdk";
import { CAPACITY, CarsDecoder, CITY, INTERVAL, type Motion, type Marker, type Correction } from "@arraona/protocol";
import { consola } from "consola";
import { Cadence } from "./cadence";

const log = consola.withTag("stress");
const drivers: ReturnType<typeof attach>[] = [];
const cadence = new Cadence();
const recent = new Cadence();
const clientLag = new Cadence();
const decodeCost = new Cadence();
const recovery: number[] = [];
const delays = [0, 50, 100, 200];
let drops = 0;
let measuring = false,
  invalid = 0,
  bytes = 0,
  corrections = 0;

function driverState(room: Room, index: number) {
  const pending: number[] = [];
  return {
    room,
    index,
    pending,
    online: true,
    resumed: false,
    last: 0,
    frames: 0,
    maps: 0,
    origin: Math.floor(index / 10) * 9,
    sent: 0,
  };
}

function attach(room: Room, index: number) {
  const decoder = new CarsDecoder();
  const id = room.sessionId;
  const state = driverState(room, index);
  room.reconnection.minUptime = 0;
  let droppedAt = 0;
  room.onDrop(() => {
    state.online = false;
    drops++;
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
  room.onMessage("correction", (pose: Correction) => {
    if (measuring) corrections++;
    state.origin = pose[2] - (pose[6] ?? state.sent) * 0.005;
  });
  room.onMessage("cars-bin", (raw: Uint8Array) => {
    const start = performance.now();
    const cars = decoder.decode(raw);
    if (!measuring) return;
    if (cars?.length !== CAPACITY - 1) invalid++;
    const now = performance.now();
    decodeCost.record(now - start);
    if (state.resumed && droppedAt) {
      recovery.push(now - droppedAt);
      droppedAt = 0;
    }
    if (state.last) {
      cadence.record(now - state.last);
      recent.record(now - state.last);
    }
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
    driver.sent = pending.shift()!;
    const distance = driver.sent * 0.005;
    const spin = distance / 0.35;
    const motion: Motion = [
      "vallesa",
      null,
      "#336699",
      [
        (index % 10) * 9,
        0,
        driver.origin + distance,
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
    motion[4] = driver.sent;
    room.send("motion", motion);
  }
}

function report(seconds: number) {
  log.info(`SDK timer lag · ${clientLag.summary()}`);
  log.info(`Snapshot decode · ${decodeCost.summary()}`);
  const missing = drivers.filter((d) => !d.online || !d.frames || !d.maps || (d.index % 10 === 0 && !d.resumed));
  log.info(
    `${recovery.length} sessions resumed · slowest first snapshot ${Math.max(...recovery).toFixed(1)} ms · ${corrections} corrections · ${invalid} invalid snapshots`,
  );
  log.info(`Cars · ${cadence.summary()} · ${(bytes / seconds / drivers.length / 1024).toFixed(1)} KiB/s per client`);
  if (drops !== CAPACITY / 10 || recovery.length !== drops)
    throw new Error(`Unexpected disconnects: ${drops} drops, ${recovery.length} recovered`);
  if (invalid || missing.length)
    throw new Error(`Incomplete delivery or recovery for ${missing.length} drivers; ${invalid} invalid snapshots`);
}

let timer: ReturnType<typeof setInterval> | undefined;
try {
  const client = new Client("http://localhost:2568");
  for (let i = 0; i < CAPACITY; i++) drivers.push(attach(await client.joinById(CITY), i));
  log.start(`${drivers.length} clients · ${delays.join("/")} ms uplink delay · 20% bursty · 10% disconnect`);
  let previous = performance.now();
  let elapsed = 0;
  let tick = 0;
  timer = setInterval(() => {
    // Don't turn a stalled client event loop into a teleport across the map.
    const now = performance.now();
    if (measuring) clientLag.record(Math.max(0, now - previous - INTERVAL));
    elapsed += Math.min(now - previous, INTERVAL * 5);
    previous = now;
    for (const driver of drivers) send(driver, elapsed, tick);
    tick++;
  }, INTERVAL);
  await Bun.sleep(1500);
  const begin = performance.now();
  process.send?.("start");
  measuring = true;
  for (const driver of drivers) if (driver.index % 10 === 0) driver.room.connection.close(1001);
  const duration = Number(process.argv[2]);
  for (let windowStart = 0; windowStart < duration; windowStart += 60) {
    const end = Math.min(duration, windowStart + 60);
    await Bun.sleep(Math.max(0, begin + end * 1000 - performance.now()));
    if (duration > 60) log.info(`${end}s · ${recent.summary()} · ${drops} drops · ${invalid} invalid`);
    recent.reset();
    if (duration - end < 3) continue;
    report((performance.now() - begin) / 1000);
    for (const driver of drivers) driver.maps = driver.frames = 0;
  }
  measuring = false;
  process.send?.("stop");
  report((performance.now() - begin) / 1000);
} finally {
  clearInterval(timer);
  await Promise.allSettled(drivers.map((d) => d.room.leave()));
  process.disconnect?.();
}
