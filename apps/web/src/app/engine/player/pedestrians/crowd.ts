import RAPIER from "@dimforge/rapier3d-compat";

import { Fall } from "@arraona/pedestrians";
import type { Vehicle } from "@arraona/physics";
import type { Output } from "@arraona/protocol";
import { type TrafficCar, type Quality, runtime, useGame, whereabouts } from "@arraona/shared";
import { type Simulation, listen, sendEvent, worldClock, worldConnected } from "@arraona/simulation";
import { PEOPLE } from "~/entities/actors";
import { groundHeight } from "~/shared/world";

import { CrowdMovement } from "./movement";
import type { Passer } from "./movement";

const COUNT = { low: 2, medium: 4, high: 6, ultra: 8 };

const square = (x: number) => x * x;

type CrowdState = Output["crowd:state"];

/** A short look ahead on the actual pavement. Static and moving obstacles come from the same world as the player. */
export class Crowd extends CrowdMovement {
  readonly people = PEOPLE.map(({ id }): Passer => ({
    id,
    culled: false,
    returning: false,
    homeX: 0,
    homeZ: 0,
    position: [0, 0, 0],
    visible: false,
    heading: 0,
    speed: 0,
    gait: "idle",
    think: 0,
    pace: 1.05 + Math.random() * 0.55,
  }));
  protected readonly body = new RAPIER.Capsule(0.5, 0.31);
  protected readonly centre = { x: 0, y: 0, z: 0 };
  private nextSpawn = 0;
  private readonly falls = this.people.map((p) => new Fall(p));
  private readonly source = crypto.randomUUID();
  protected readonly remote = new Map<string, { state: CrowdState; at: number }>();
  private readonly impacts: { id: string; vehicle: number[] }[] = [];
  private nextPublish = 0;
  private readonly unlisten = [
    listen("crowd:state", (state: CrowdState) => {
      if (state.source === this.source || !this.people.some((p) => p.id === state.id)) return;
      const [x, , z] = whereabouts();
      if (square(state.position[0] - x) + square(state.position[2] - z) > 80 ** 2) return;
      this.remote.set(state.id, { state, at: worldClock() });
    }),
    listen("crowd:impact", (impact) => {
      if (impact.source === this.source) this.impacts.push(impact);
    }),
  ];

  dispose(world: RAPIER.World) {
    for (const unsubscribe of this.unlisten) unsubscribe();
    for (const fall of this.falls) fall.clear(world);
  }

  collide(world: RAPIER.World, vehicle: Vehicle, cars: readonly TrafficCar[]) {
    const { position, velocity, size } = vehicle;
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i]!;
      if (!p.visible || p.tumble) continue;
      const fall = this.falls[i]!;
      if (vehicle.present)
        fall.check(
          world,
          position.x,
          position.y,
          position.z,
          vehicle.heading,
          size.width,
          size.length,
          velocity.x,
          velocity.z,
        );
      const remote = worldConnected() && this.remote.get(p.id);
      if (fall.active && remote) {
        sendEvent("crowd:impact", {
          source: remote.state.source,
          id: p.id,
          vehicle: [
            position.x,
            position.y,
            position.z,
            vehicle.heading,
            size.width,
            size.length,
            velocity.x,
            velocity.z,
          ],
        });
      }
      if (!fall.active && !remote) fall.traffic(world, cars);
      if (fall.active && !p.returning) {
        p.homeX = p.position[0];
        p.homeZ = p.position[2];
        p.returning = true;
      }
    }
  }

  private applyImpacts(sim: Simulation) {
    for (const impact of this.impacts.splice(0)) {
      const index = this.people.findIndex((p) => p.id === impact.id);
      if (index < 0 || this.remote.has(impact.id)) continue;
      const [vx, vy, vz, heading, width, length, dx, dz] = impact.vehicle;
      const p = this.people[index]!;
      const fall = this.falls[index]!;
      fall.check(sim.physics, vx!, vy!, vz!, heading!, width!, length!, dx!, dz!);
      if (!fall.active || p.returning) continue;
      [p.homeX, , p.homeZ] = p.position;
      p.returning = true;
    }
  }

  update(dt: number, sim: Simulation, quality: Quality) {
    const [x, , z] = whereabouts();
    this.nextSpawn -= dt;
    const limit = runtime.mode === "fly" && runtime.drone.height > 100 ? 0 : COUNT[quality];
    const chosen = useGame.getState().personId;
    const connected = worldConnected();
    const now = worldClock();
    if (!connected) this.nextPublish = 0;
    this.expireRemote(sim, connected, now);
    if (this.impacts.length) this.applyImpacts(sim);
    let active = 0;
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i]!;
      const remote = this.remote.get(p.id);
      if (remote && connected && p.id !== chosen && active < limit) {
        const state = remote.state;
        if (square(state.position[0] - x) + square(state.position[2] - z) <= 68 ** 2) {
          this.falls[i]!.clear(sim.physics);
          p.position[0] = state.position[0];
          p.position[1] = state.position[1];
          p.position[2] = state.position[2];
          p.heading = state.heading;
          p.speed = state.speed;
          p.gait = state.gait;
          p.tumble = state.tumble ? [...state.tumble] : undefined;
          p.visible = true;
          p.returning = false;
          active++;
          continue;
        }
      }
      if (!p.visible) continue;
      const pos = p.position;
      if (active >= limit || p.id === chosen || square(pos[0] - x) + square(pos[2] - z) > 68 ** 2) {
        this.falls[i]!.clear(sim.physics);
        p.visible = false;
        continue;
      }
      active++;
      if (p.tumble) {
        this.falls[i]!.update(sim.physics, dt, groundHeight);
        continue;
      }
      if (p.returning && this.returnHome(p, sim, dt)) continue;
      this.move(p, sim, dt);
    }
    if (active < limit && this.nextSpawn <= 0) {
      this.nextSpawn = 0.12;
      this.place(sim, x, z, active % 2 === 0, chosen);
    }
    this.publish(connected, now);
  }

  /** Expire stale remote owners and release their physics bodies. */
  private expireRemote(sim: Simulation, connected: boolean, now: number) {
    for (const [id, entry] of this.remote) {
      if (connected && now - entry.at <= 1500) continue;
      const index = this.people.findIndex((p) => p.id === id);
      if (index >= 0) this.falls[index]!.clear(sim.physics);
      this.remote.delete(id);
    }
  }

  /** Return a fallen pedestrian to a walkable position. */
  private returnHome(p: Passer, sim: Simulation, dt: number) {
    const pos = p.position;
    if (p.returning) {
      const dx = p.homeX - pos[0],
        dz = p.homeZ - pos[2];
      const distance = Math.hypot(dx, dz);
      if (sim.surfaces.walkable(pos[0], pos[2]) || distance < 0.1) {
        p.returning = false;
        p.think = 0;
      } else {
        const step = Math.min(distance, dt * p.pace);
        const px = pos[0] + (dx * step) / distance,
          pz = pos[2] + (dz * step) / distance;
        const y = groundHeight(px, pz, pos[1]);
        p.heading = Math.atan2(-dx, -dz);
        if (Math.abs(y - pos[1]) < 0.35 && this.clear(p, sim, px, y, pz, 0.65)) {
          p.speed = p.pace;
          p.gait = "walk";
          pos[0] = px;
          pos[1] = y;
          pos[2] = pz;
        } else {
          p.speed = 0;
          p.gait = "idle";
        }
        return true;
      }
    }
    return false;
  }

  /** Advance the local walking state. */
  private move(p: Passer, sim: Simulation, dt: number) {
    const pos = p.position;
    p.think -= dt;
    if (p.think <= 0) {
      const pause = p.speed > 0 && Math.random() < 0.008;
      const moving = !pause && this.choose(p, sim);
      p.think = pause ? 1 + Math.random() * 3 : moving ? 0.24 : 0.8;
      p.gait = moving ? "walk" : "idle";
      p.speed = moving ? p.pace : 0;
    }
    if (!p.speed) return;
    const nx = pos[0] - Math.sin(p.heading) * p.speed * dt;
    const nz = pos[2] - Math.cos(p.heading) * p.speed * dt;
    if (!sim.surfaces.walkable(nx, nz)) {
      p.think = 0;
      p.speed = 0;
      p.gait = "idle";
      return;
    }
    pos[0] = nx;
    pos[1] = groundHeight(nx, nz);
    pos[2] = nz;
  }

  /** Publish locally simulated pedestrians. */
  private publish(connected: boolean, now: number) {
    if (connected && now >= this.nextPublish) {
      this.nextPublish = now + 150;
      const states: CrowdState[] = [];
      for (const p of this.people) {
        if (!p.visible || this.remote.has(p.id)) continue;
        states.push({
          source: this.source,
          id: p.id,
          position: [...p.position],
          heading: p.heading,
          speed: p.speed,
          gait: p.gait,
          tumble: p.tumble,
        });
      }
      if (states.length) sendEvent("crowd:state", states);
    }
  }
}
