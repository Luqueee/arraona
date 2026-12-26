import type { ServerWebSocket } from "bun";
import RAPIER from "@dimforge/rapier3d-compat";
import { type CarMod, CARS, engineProfile, launch } from "@arraona/shared";
import { type Drive, type Pose, RANGE, type Update } from "@arraona/protocol";
import { specOf } from "@arraona/vehicles";
import { idleControls, Simulation, STEP, makeTestTrack } from "@arraona/simulation";

interface Seat {
  room: string;
  lane: number;
  simulation?: Simulation;
  drive?: Drive;
  received: number;
  reset: boolean;
}
type Socket = ServerWebSocket<Seat>;
const rooms = new Map<string, Set<Socket>>();
const parked = { ...idleControls, handbrake: true };
const mods = new Map<string, CarMod>();
let track: Awaited<ReturnType<typeof makeTestTrack>>;
let loading: Promise<void> | undefined;
let timer: ReturnType<typeof setInterval> | undefined;
let previous = 0;
let publishAt = 0;

export function prepareTrack(root: string) {
  return (loading ??= (async () => {
    await RAPIER.init();
    track = await makeTestTrack(new AbortController().signal);
    for (const path of [`${root}/race-cars/cars.json`, "mods/cars.json"]) {
      const file = Bun.file(path);
      if (!(await file.exists())) continue;
      for (const mod of (await file.json()) as CarMod[]) {
        const profile = engineProfile.safeParse(mod.dynamics?.engine);
        if (!profile.success || profile.data.id !== mod.id || mods.has(mod.id)) {
          console.warn(`${path}: invalid or duplicate engine ${mod.id}`);
          continue;
        }
        mods.set(mod.id, mod);
      }
    }
  })());
}

function validSwitches(d: Drive) {
  return (
    [d.keys, d.easy, d.handbrake, d.headlights, d.reset].every((v) => typeof v === "boolean") &&
    [d.highBeams, d.fogLights, d.signalLeft, d.signalRight].every((v) => v === undefined || typeof v === "boolean")
  );
}

function valid(d: Drive) {
  return (
    d &&
    typeof d.carId === "string" &&
    Object.hasOwn(CARS, d.carId) &&
    (d.modId === null || mods.has(d.modId)) &&
    typeof d.paint === "string" &&
    /^#[\da-f]{6}$/i.test(d.paint) &&
    validSwitches(d) &&
    [d.forward, d.back, d.steer, d.sent].every(Number.isFinite) &&
    d.forward >= 0 &&
    d.forward <= 1 &&
    d.back >= 0 &&
    d.back <= 1 &&
    Math.abs(d.steer) <= 1
  );
}

function pose({ simulation, drive }: Seat): Pose | null {
  if (!simulation || !drive) return null;
  const { position, rotation, velocity, wheels, speed } = simulation.vehicle;
  const { carId, modId, headlights, paint } = drive;
  return {
    carId,
    modId,
    headlights,
    highBeams: drive.highBeams ?? false,
    fogLights: drive.fogLights ?? false,
    signalLeft: drive.signalLeft ?? false,
    signalRight: drive.signalRight ?? false,
    paint,
    position,
    rotation,
    velocity,
    speed,
    brake: drive.back,
    wheels: wheels.map(({ drop, spin, steer }) => ({ drop, spin, steer })),
  };
}

// Each ghost has a private copy of the contact world. Hitting a target never moves the other driver's targets.
function tick() {
  const now = performance.now();
  const dt = Math.min((now - previous) / 1000, STEP * 8);
  previous = now;
  const publish = now >= publishAt;
  if (publish) publishAt = now + 45;
  for (const room of rooms.values()) {
    for (const socket of room) {
      const seat = socket.data;
      const d = seat.drive;
      if (!d) continue;
      const spec = specOf(d.carId, d.modId ? mods.get(d.modId)! : null);
      if (!seat.simulation) {
        const map = {
          cells: ["0_0"],
          loaded: [{ id: "0_0", x: 0, z: 0, physics: track.physics }],
          groundHeight: () => 0,
        } as const;
        seat.simulation = new Simulation(RAPIER, map, launch(seat.lane), spec);
      }
      const sim = seat.simulation;
      if (sim.vehicle.spec !== spec) sim.swapCar(spec);
      if (seat.reset) {
        sim.resetCar();
        seat.reset = false;
      }
      sim.vehicle.easy = d.easy;
      // Background tabs stop producing frames. Keep their cars visible with the brake on.
      sim.advance(dt, now - seat.received < 300 ? { ...idleControls, ...d } : parked);
      // Only the local driver consumes exhaust effects.
      const { pops, flames } = sim.vehicle.drivetrain.backfire;
      pops.length = flames.length = 0;
    }
    if (!publish) continue;
    for (const socket of room) {
      const self = pose(socket.data);
      if (!self || socket.getBufferedAmount() > 8192) continue;
      let other = null;
      for (const peer of room) {
        if (peer === socket || !peer.data.simulation) continue;
        const p = peer.data.simulation.vehicle.position;
        if (Math.hypot(p.x - self.position.x, p.z - self.position.z) <= RANGE) other = pose(peer.data);
      }
      socket.send(JSON.stringify({ self, other, count: room.size, sent: socket.data.drive!.sent } satisfies Update));
    }
  }
}

export const sockets = {
  data: {} as Seat,
  maxPayloadLength: 1024,
  idleTimeout: 30,
  open(ws: Socket) {
    const name = ws.data.room;
    const room = rooms.get(name) ?? new Set<Socket>();
    if (room.size >= 2 || (!room.size && rooms.size >= 8)) return ws.close(4001, "Full");
    ws.data.lane = room.values().next().value?.data.lane === -2 ? 2 : -2;
    room.add(ws);
    rooms.set(name, room);
    if (!timer) {
      previous = performance.now();
      timer = setInterval(tick, 16);
    }
  },
  message(ws: Socket, raw: string | Buffer) {
    if (typeof raw !== "string") return ws.close(1003);
    let input: Drive;
    try {
      input = JSON.parse(raw);
    } catch {
      return ws.close(1007);
    }
    if (!valid(input)) return ws.close(1008);
    ws.data.drive = input;
    ws.data.reset ||= input.reset;
    ws.data.received = performance.now();
  },
  close(ws: Socket) {
    const room = rooms.get(ws.data.room);
    if (!room?.delete(ws)) return;
    ws.data.simulation?.dispose();
    if (!room.size) rooms.delete(ws.data.room);
    if (!rooms.size) {
      clearInterval(timer);
      timer = undefined;
    }
  },
};
