import type { Room } from "@colyseus/sdk";
import { Quaternion } from "three";
import { runtime, useGame } from "@arraona/shared";
import {
  CarsDecoder,
  CITY,
  CITY_PORT,
  INTERVAL,
  cars,
  clock,
  probeReply,
  markers,
  spawn,
  validated,
  type Motion,
  type Snapshot,
  correction,
} from "@arraona/protocol";
import { type Peer, diagnostics, playerMarkers, useRace, sendWalk, walkMarker } from "~/shared/network";
import { bindWorld, receive } from "@arraona/simulation";
import { connectSession } from "./city-session";
import type { Vehicle } from "@arraona/physics";
import { advanceMotion, pack, type MotionSample } from "./motion-sample";
import { Reconciliation } from "./reconciliation";

interface Sample extends Peer, MotionSample {
  sequence: number;
}

export class CityClient {
  private connection?: Room;
  private closeSocial?: () => void;
  private readonly reconciliation = new Reconciliation();
  private vehicle?: Vehicle;
  private placement = 0;
  private active = false;
  private generation = 0;
  private retry?: ReturnType<typeof setTimeout>;
  private sent = -Infinity;
  private ready = false;
  private readonly nearby = new Map<string, Sample>();
  private readonly carsDecoder = new CarsDecoder();
  private sequence = 0;
  private readonly q = new Quaternion();
  private readonly target = new Quaternion();

  start() {
    if (this.active) return;
    this.active = true;
    void this.join(++this.generation);
  }

  private clear(status: string) {
    this.ready = false;
    this.sent = -Infinity;
    this.vehicle = undefined;
    diagnostics.connect();
    this.reconciliation.reset(performance.now());
    this.closeSocial?.();
    this.closeSocial = undefined;
    this.nearby.clear();
    this.carsDecoder.reset();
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

  private connected(room: Room, time: number) {
    this.ready = true;
    this.carsDecoder.reset();
    room.send("cars-binary", 1);
    diagnostics.connect(room);
    this.closeSocial ??= connectSession(room);
    bindWorld((topic, value) => room.send(topic, value), time);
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
      if (endpoint.protocol === "http:") endpoint.port = String(CITY_PORT);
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
    // Keep the seat even when the network drops during the first five seconds.
    room.reconnection.minUptime = 0;
    room.onDrop(() => {
      if (room === this.connection) this.clear("Sabadell · Reconectando…");
    });
    room.onLeave(() => {
      if (room === this.connection) retry();
    });
    this.listen(room);
  }

  private listen(room: Room) {
    const handlers = new Map<string, (raw: unknown) => void>([
      [
        "clock",
        validated(clock, (time) => {
          this.connected(room, time);
        }),
      ],
      ["probe", validated(probeReply, ([stamp, interval, cost]) => diagnostics.reply(stamp, interval, cost))],
      ["spawn", validated(spawn, (jump) => useGame.setState({ jump }))],
      [
        "correction",
        validated(correction, (data) => {
          diagnostics.corrections++;
          this.reconciliation.receive(data);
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
      [
        "cars-bin",
        (raw) => {
          const snapshot = this.carsDecoder.decode(raw);
          if (snapshot) this.snapshot(snapshot);
          else {
            this.snapshot([]);
            room.send("cars-binary", 1);
          }
        },
      ],
    ]);
    room.onMessage("*", (type, data: unknown) => {
      if (room !== this.connection || typeof type !== "string") return;
      diagnostics.incoming++;
      const handle = handlers.get(type);
      if (handle) handle(data);
      else receive(type, data);
    });
  }

  private snapshot(cars: Snapshot) {
    const now = performance.now();
    const sequence = ++this.sequence;
    let changed = false;
    for (const [id, [carId, modId, paint, values]] of cars) {
      let peer = this.nearby.get(id);
      if (!peer || peer.carId !== carId || peer.modId !== modId) {
        peer = {
          id,
          carId,
          modId,
          car: structuredClone(runtime.car),
          before: values.slice(),
          after: values,
          received: now,
          duration: INTERVAL,
          jitter: 0,
          sequence,
        };
        this.nearby.set(id, peer);
        changed = true;
      } else {
        const previous = peer.after;
        if (values.some((value, i) => value !== previous[i])) advanceMotion(peer, values, now);
        else if (now - peer.received >= peer.duration) {
          // A parked car still receives packets; its next movement is not a stall.
          peer.before = previous.slice();
          peer.received = now;
        }
      }
      peer.sequence = sequence;
      peer.car.paint = paint;
    }
    for (const [id, p] of this.nearby)
      if (p.sequence !== sequence) {
        this.nearby.delete(id);
        changed = true;
      }
    if (changed) useRace.setState({ peers: [...this.nearby.values()] });
  }

  frame(vehicle: Vehicle) {
    if (!this.ready) return;
    const now = performance.now();
    const relocated = this.vehicle && (vehicle !== this.vehicle || vehicle.placement !== this.placement);
    if (relocated) this.reconciliation.reset(now);
    else this.reconciliation.apply(vehicle.body, now);
    if ((relocated || now - this.sent >= INTERVAL) && !useGame.getState().jump) {
      const { carId, modId } = useGame.getState();
      const c = runtime.car;
      this.connection!.send(relocated ? "relocate" : "motion", [carId, modId, c.paint, pack(c), now] satisfies Motion);
      sendWalk();
      this.vehicle = vehicle;
      this.placement = vehicle.placement;
      this.sent = now;
      diagnostics.movements++;
    }
    for (const { id, car, before: a, after: b, received, duration } of this.nearby.values()) {
      const t = Math.min(1, Math.max(0, (now - received) / duration));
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
      const lamps = b[9]!;
      car.headlights = !!(lamps & 1);
      car.highBeams = !!(lamps & 2);
      car.fogLights = !!(lamps & 4);
      car.signalLeft = !!(lamps & 8);
      car.signalRight = !!(lamps & 16);
      let i = 10;
      for (const wheel of car.wheels) {
        wheel.drop = a[i]! + t * (b[i]! - a[i]!);
        wheel.spin = a[i + 1]! + t * (b[i + 1]! - a[i + 1]!);
        wheel.steer = a[i + 2]! + t * (b[i + 2]! - a[i + 2]!);
        i += 3;
      }
    }
  }
}
