import { Quaternion, Vector3 } from "three";
import { create } from "zustand";
import { type CarState, onTrack, runtime, useGame } from "@arraona/shared";
import type { Simulation } from "@arraona/simulation";
import type { DriveControls } from "@arraona/physics";
import { ROOM, type Drive, type Pose, type Update } from "@arraona/protocol";

const name = onTrack && new URLSearchParams(location.search).get("sala");
export const room = name && ROOM.test(name) ? name : null;
export type Peer = Pick<Pose, "carId" | "modId"> & { id: string; car: CarState };
export const playerMarkers = new Map<string, { x: number; z: number; heading: number; name: string }>();
export const useRace = create<{
  status: string;
  online: number;
  rival: Pick<Pose, "carId" | "modId"> | null;
  peers: readonly Peer[];
}>(() => ({ status: "", online: 0, rival: null, peers: [] }));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export class TrackClient {
  readonly car = structuredClone(runtime.car);
  private socket?: WebSocket;
  private sent = -Infinity;
  private received = 0;
  private reconnectAt = 0;
  private previous: Pose | null = null;
  private current: Pose | null = null;
  private update: Update | null = null;
  private readonly q = new Quaternion();
  private readonly target = new Quaternion();
  private readonly vector = new Vector3();
  reset = false;

  disconnect() {
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.reconnectAt = 0;
    this.sent = -Infinity;
    this.update = this.current = this.previous = null;
    useRace.setState({ status: "", rival: null });
  }

  private connect() {
    const url = new URL(`/race/${room}`, location.href);
    url.protocol = location.protocol === "https:" ? "wss:" : "ws:";
    const socket = (this.socket = new WebSocket(url));
    useRace.setState({ status: "Conectando…" });
    socket.onclose = ({ code }) => {
      if (socket !== this.socket) return;
      this.socket = undefined;
      this.reconnectAt = code === 4001 ? Infinity : performance.now() + 3000;
      this.current = this.previous = this.update = null;
      useRace.setState({
        rival: null,
        status: code === 4001 ? "Sala llena · Modo individual" : "Sin conexión · Modo individual",
      });
    };
    socket.onmessage = ({ data }) => {
      if (socket !== this.socket) return;
      const packet: Update = JSON.parse(data);
      this.update = packet;
      this.received = performance.now();
      const { other, count } = packet;
      const { status, rival } = useRace.getState();
      const label = `${room} · ${count}/2 · Sin contacto`;
      if (label !== status) useRace.setState({ status: label });
      const changed = rival?.carId !== other?.carId || rival?.modId !== other?.modId;
      if (changed) useRace.setState({ rival: other && { carId: other.carId, modId: other.modId } });
      this.previous = changed ? other : this.current;
      this.current = other;
    };
  }

  frame(sim: Simulation, controls: DriveControls) {
    const now = performance.now();
    if (!this.socket && now >= this.reconnectAt) this.connect();
    const { carId, modId } = useGame.getState();
    const { vehicle } = sim;
    if (this.socket?.readyState === WebSocket.OPEN && now - this.sent >= 30 && this.socket.bufferedAmount < 2048) {
      const { forward, back, steer, keys, handbrake } = controls;
      const { paint, headlights, highBeams, fogLights } = runtime.car;
      this.socket.send(
        JSON.stringify({
          forward,
          back,
          steer,
          keys,
          handbrake,
          paint,
          headlights,
          highBeams,
          fogLights,
          signalLeft: runtime.car.signalLeft,
          signalRight: runtime.car.signalRight,
          carId,
          modId,
          reset: this.reset,
          easy: vehicle.easy,
          sent: now,
        } satisfies Drive),
      );
      this.sent = now;
      this.reset = false;
    }
    const packet = this.update;
    this.update = null;
    if (packet && packet.self.carId === carId && packet.self.modId === modId) {
      const { position, velocity, rotation } = packet.self;
      const { body } = vehicle;
      const lead = Math.min(0.1, (now - packet.sent) / 2000);
      const aim = this.vector.copy(position).addScaledVector(velocity, lead);
      const blend = aim.distanceToSquared(vehicle.position) > 2 ? 1 : 0.22;
      body.setTranslation(aim.lerp(vehicle.position, 1 - blend), true);
      body.setLinvel(this.vector.copy(vehicle.velocity).lerp(velocity, blend), true);
      body.setRotation(this.q.copy(vehicle.rotation).slerp(this.target.copy(rotation), blend), true);
    }
    this.interpolateRival(now);
  }

  private interpolateRival(now: number) {
    const a = this.previous,
      b = this.current;
    if (!a || !b) return;
    const t = Math.min(1, (now - this.received) / 50);
    const car = this.car;
    this.vector.copy(a.position).lerp(b.position, t).toArray(car.position);
    this.q.copy(a.rotation).slerp(this.target.copy(b.rotation), t).toArray(car.quaternion);
    car.paint = b.paint;
    car.headlights = b.headlights;
    car.highBeams = b.highBeams ?? false;
    car.fogLights = b.fogLights ?? false;
    car.signalLeft = b.signalLeft ?? false;
    car.signalRight = b.signalRight ?? false;
    car.speed = b.speed;
    car.brake = b.brake;
    for (let i = 0; i < 4; i++) {
      const left = a.wheels[i]!,
        right = b.wheels[i]!,
        wheel = car.wheels[i]!;
      wheel.spin = mix(left.spin, right.spin, t);
      wheel.drop = mix(left.drop, right.drop, t);
      wheel.steer = mix(left.steer, right.steer, t);
    }
  }
}
