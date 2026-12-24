import type { Room } from "@colyseus/sdk";
import { Quaternion } from "three";
import type { CarState } from "../contracts";
import { runtime, useGame } from "../state";
import {
  CITY,
  CITY_PORT,
  INTERVAL,
  cars,
  clock,
  markers,
  spawn,
  validated,
  type Motion,
  type Snapshot,
} from "./cityProtocol";
import { type Peer, playerMarkers, useRace } from "./client";
import { bindWorld, receive } from "./world";
import { connectSocial, useSocial } from "./social";
import { connectWalk, sendWalk, walkMarker } from "./walk";
import { connectSprint } from "./sprint";
import { connectRanking } from "./ranking";
import { connectProfile } from "./profile";
import { correction, type Correction } from "./cityProtocol";
import type { Vehicle } from "../player/vehicle";

function pack(c: CarState): Motion[3] {
  const [a, b, d, e] = c.wheels;
  return [
    ...c.position,
    ...c.quaternion,
    c.speed,
    c.brake,
    c.headlights ? 1 : 0,
    a!.drop,
    a!.spin,
    a!.steer,
    b!.drop,
    b!.spin,
    b!.steer,
    d!.drop,
    d!.spin,
    d!.steer,
    e!.drop,
    e!.spin,
    e!.steer,
  ];
}

interface Sample extends Peer {
  before: number[];
  after: number[];
  received: number;
}

export class CityClient {
  private connection?: Room;
  private closeSocial?: () => void;
  private correction?: Correction;
  private vehicle?: Vehicle;
  private placement = 0;
  private active = false;
  private generation = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private sent = -Infinity;
  private ready = false;
  private readonly nearby = new Map<string, Sample>();
  private readonly q = new Quaternion();
  private readonly target = new Quaternion();

  start() {
    if (this.active) return;
    this.active = true;
    void this.join(++this.generation);
  }

  private clear(status: string) {
    this.ready = false;
    this.correction = undefined;
    this.closeSocial?.();
    this.closeSocial = undefined;
    this.nearby.clear();
    playerMarkers.clear();
    bindWorld();
    useRace.setState({ status, online: 0, peers: [] });
  }

  disconnect() {
    if (!this.active) return;
    this.active = false;
    this.generation++;
    clearTimeout(this.retry);
    this.clear("");
    void this.connection?.leave();
    this.connection = undefined;
  }

  private async join(generation: number) {
    const retry = () => {
      if (generation !== this.generation) return;
      this.connection = undefined;
      this.clear("Sabadell · Reintentando conexión…");
      this.retry = setTimeout(() => void this.join(generation), 3000);
    };
    useRace.setState({ status: "Conectando a Sabadell…" });
    let room: Room;
    try {
      const { Client } = await import("@colyseus/sdk");
      const endpoint = new URL(location.origin);
      endpoint.port = String(CITY_PORT);
      room = await new Client(endpoint.origin).joinById(CITY);
    } catch {
      retry();
      return;
    }
    if (generation !== this.generation) {
      void room.leave();
      return;
    }
    this.connection = room;
    room.onDrop(() => {
      if (room === this.connection) this.clear("Sabadell · Reconectando…");
    });
    room.onLeave(() => {
      if (room === this.connection) retry();
    });
    const handlers = new Map<string, (raw: unknown) => void>([
      [
        "clock",
        validated(clock, (time) => {
          this.ready = true;
          if (!this.closeSocial) {
            const close = [
              connectSocial(room),
              connectWalk(room),
              connectSprint(room),
              connectProfile(room),
              connectRanking(room),
            ];
            close.push(
              useSocial.subscribe(({ players }, previous) => {
                if (players === previous.players) return;
                const online = players.length;
                useRace.setState({ status: online ? `Sabadell · ${online} en línea` : "", online });
              }),
            );
            this.closeSocial = () => close.forEach((stop) => stop());
          }
          bindWorld((topic, value) => room.send(topic, value), time);
        }),
      ],
      ["spawn", validated(spawn, (jump) => useGame.setState({ jump }))],
      [
        "correction",
        validated(correction, (data) => {
          this.correction = data;
        }),
      ],
      [
        "map",
        validated(markers, (points) => {
          playerMarkers.clear();
          for (const [id, x, z, heading] of points) {
            if (id !== room.sessionId)
              playerMarkers.set(id, { ...(walkMarker(id) ?? { x, z, heading }), name: `P-${id.slice(0, 4)}` });
          }
        }),
      ],
      ["cars", validated(cars, (snapshot) => this.snapshot(snapshot))],
    ]);
    room.onMessage("*", (type, data: unknown) => {
      if (room !== this.connection || typeof type !== "string") return;
      const handle = handlers.get(type);
      if (handle) handle(data);
      else receive(type, data);
    });
  }

  private snapshot(cars: Snapshot) {
    const now = performance.now();
    let changed = false;
    for (const [id, [carId, modId, paint, values]] of cars) {
      let peer = this.nearby.get(id);
      if (!peer || peer.carId !== carId || peer.modId !== modId) {
        peer = { id, carId, modId, car: structuredClone(runtime.car), before: values, after: values, received: now };
        this.nearby.set(id, peer);
        changed = true;
      }
      const old = peer.after;
      // Do not sweep a collider across town on teleport or after a long stall.
      const jump = now - peer.received > 300 || Math.hypot(old[0]! - values[0]!, old[2]! - values[2]!) > 12;
      peer.before = jump ? values : old;
      peer.after = values;
      peer.car.paint = paint;
      peer.received = now;
    }
    for (const [id, p] of this.nearby)
      if (p.received !== now) {
        this.nearby.delete(id);
        changed = true;
      }
    if (changed) useRace.setState({ peers: [...this.nearby.values()] });
  }

  frame(vehicle: Vehicle) {
    if (!this.ready) return;
    const now = performance.now();
    const relocated = this.vehicle && (vehicle !== this.vehicle || vehicle.placement !== this.placement);
    if (this.correction && !relocated) {
      const [x, y, z, vx, vy, vz] = this.correction;
      vehicle.body.setTranslation({ x, y, z }, true);
      vehicle.body.setLinvel({ x: vx, y: vy, z: vz }, true);
    }
    this.correction = undefined;
    if ((relocated || now - this.sent >= INTERVAL) && !useGame.getState().jump) {
      const { carId, modId } = useGame.getState();
      const c = runtime.car;
      this.connection!.send(relocated ? "relocate" : "motion", [carId, modId, c.paint, pack(c)] satisfies Motion);
      sendWalk();
      this.vehicle = vehicle;
      this.placement = vehicle.placement;
      this.sent = now;
    }
    for (const { id, car, before: a, after: b, received } of this.nearby.values()) {
      const t = Math.min(1, (now - received) / INTERVAL);
      for (let i = 0; i < 3; i++) car.position[i] = a[i]! + t * (b[i]! - a[i]!);
      this.q.fromArray(a, 3).slerp(this.target.fromArray(b, 3), t).toArray(car.quaternion);
      const marker = playerMarkers.get(id);
      const walker = marker && walkMarker(id);
      if (marker && walker) Object.assign(marker, walker);
      else if (marker) {
        marker.x = car.position[0];
        marker.z = car.position[2];
        const { x, y, z, w } = this.q;
        marker.heading = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
      }
      car.speed = b[7]!;
      car.brake = b[8]!;
      car.headlights = !!b[9];
      let i = 10;
      for (const wheel of car.wheels) {
        wheel.drop = b[i++]!;
        wheel.spin = a[i]! + t * (b[i]! - a[i]!);
        wheel.steer = b[++i]!;
        i++;
      }
    }
  }
}
