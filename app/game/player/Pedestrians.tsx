import RAPIER from "@dimforge/rapier3d-compat";
import { useFrame } from "@react-three/fiber";
import { Suspense } from "react";
import { Frustum, Matrix4, Vector3 } from "three";
import { SunLight } from "three/addons/lights/SunLight.js";
import { CharacterVisual } from "../character/CharacterVisual";
import { PEOPLE } from "../character/people";
import type { TrafficCar } from "../contracts";
import { pickResident } from "./physics/casting";
import { type Bystander, Fall } from "./physics/pedestrianImpact";
import type { Vehicle } from "./vehicle";
import { type Quality, runtime, useGame, whereabouts } from "../state";
import { groundHeight } from "../world/cells";
import { GROUPS } from "./physics/colliders";
import type { Simulation } from "./simulation";
import { listen, sendEvent, worldClock, worldConnected } from "../multiplayer/world";
import type { Output } from "../multiplayer/cityProtocol";

const COUNT = { low: 2, medium: 4, high: 6, ultra: 8 };
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };
const TURNS = [0, 0.28, -0.28, 0.62, -0.62, 1.05, -1.05, Math.PI / 2, -Math.PI / 2, Math.PI];

interface Passer extends Bystander {
  id: string;
  culled: boolean;
  returning: boolean;
  homeX: number;
  homeZ: number;
  pace: number;
  /** Seconds until the next look ahead. */
  think: number;
}

const square = (x: number) => x * x;

type CrowdState = Output["crowd:state"];

/** A short look ahead on the actual pavement. Static and moving obstacles come from the same world as the player. */
export class Crowd {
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
  private readonly body = new RAPIER.Capsule(0.5, 0.31);
  private readonly centre = { x: 0, y: 0, z: 0 };
  private nextSpawn = 0;
  private readonly falls = this.people.map((p) => new Fall(p));
  private readonly source = crypto.randomUUID();
  private readonly remote = new Map<string, { state: CrowdState; at: number }>();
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

  update(dt: number, sim: Simulation, quality: Quality) {
    const [x, , z] = whereabouts();
    this.nextSpawn -= dt;
    const limit = runtime.mode === "fly" && runtime.drone.height > 100 ? 0 : COUNT[quality];
    const chosen = useGame.getState().personId;
    const connected = worldConnected();
    const now = worldClock();
    if (!connected) this.nextPublish = 0;
    for (const [id, entry] of this.remote) {
      if (connected && now - entry.at <= 1500) continue;
      const index = this.people.findIndex((p) => p.id === id);
      if (index >= 0) this.falls[index]!.clear(sim.physics);
      this.remote.delete(id);
    }
    for (const impact of this.impacts.splice(0)) {
      const index = this.people.findIndex((p) => p.id === impact.id);
      if (index < 0 || this.remote.has(impact.id)) continue;
      const [vx, vy, vz, heading, width, length, dx, dz] = impact.vehicle;
      const p = this.people[index]!;
      const fall = this.falls[index]!;
      fall.check(sim.physics, vx!, vy!, vz!, heading!, width!, length!, dx!, dz!);
      if (fall.active && !p.returning) {
        p.homeX = p.position[0];
        p.homeZ = p.position[2];
        p.returning = true;
      }
    }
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
          continue;
        }
      }
      p.think -= dt;
      if (p.think <= 0) {
        const pause = p.speed > 0 && Math.random() < 0.008;
        const moving = !pause && this.choose(p, sim);
        p.think = pause ? 1 + Math.random() * 3 : moving ? 0.24 : 0.8;
        p.gait = moving ? "walk" : "idle";
        p.speed = moving ? p.pace : 0;
      }
      if (!p.speed) continue;
      const nx = pos[0] - Math.sin(p.heading) * p.speed * dt;
      const nz = pos[2] - Math.cos(p.heading) * p.speed * dt;
      if (!sim.surfaces.walkable(nx, nz)) {
        p.think = 0;
        p.speed = 0;
        p.gait = "idle";
        continue;
      }
      pos[0] = nx;
      pos[1] = groundHeight(nx, nz);
      pos[2] = nz;
    }
    if (active < limit && this.nextSpawn <= 0) {
      this.nextSpawn = 0.12;
      this.place(sim, x, z, active % 2 === 0, chosen);
    }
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

  private place(sim: Simulation, x: number, z: number, ahead: boolean, chosen: string) {
    // Spread arrivals over several frames, including in the countryside where there may be no pavement.
    for (let i = 0; i < 32; i++) {
      // Favour the street in view over parallel streets behind buildings.
      const a = ahead && i < 24 ? runtime.viewHeading + (Math.random() - 0.5) * 0.9 : Math.random() * 2 * Math.PI;
      const radius = 14 + Math.random() * 30;
      const px = x - Math.sin(a) * radius;
      const pz = z - Math.cos(a) * radius;
      if (!sim.surfaces.walkable(px, pz) || sim.ground.isShutIn(px, pz)) continue;
      const y = groundHeight(px, pz);
      const p = pickResident(this.people, chosen, px, pz, Math.random());
      if (!p || this.remote.has(p.id) || !this.clear(p, sim, px, y, pz, 4)) continue;
      p.returning = false;
      p.heading = sim.streets.nearest(px, pz, 18, "named") ? sim.streets.hit.heading : a;
      if (Math.random() < 0.5) p.heading += Math.PI;
      p.position[0] = px;
      p.position[1] = y;
      p.position[2] = pz;
      if (!this.choose(p, sim)) continue;
      p.think = 0.24;
      p.speed = p.pace;
      p.gait = "walk";
      p.visible = true;
      return;
    }
  }

  private choose(p: Passer, sim: Simulation) {
    const [x, y, z] = p.position;
    for (const turn of TURNS) {
      const heading = p.heading + turn;
      const dx = -Math.sin(heading) * 0.4;
      const dz = -Math.cos(heading) * 0.4;
      let previous = y;
      for (let step = 1; step <= 4; step++) {
        const px = x + dx * step;
        const pz = z + dz * step;
        if (!sim.surfaces.walkable(px, pz)) break;
        const py = groundHeight(px, pz);
        if (Math.abs(py - previous) > 0.16 || !this.clear(p, sim, px, py, pz, 0.9)) break;
        previous = py;
        if (step === 4) {
          p.heading = heading;
          return true;
        }
      }
    }
    return false;
  }

  private clear(self: Passer, sim: Simulation, x: number, y: number, z: number, gap: number) {
    if (sim.ground.isMissing(x, z, true)) return false;
    for (const other of this.people) {
      if (!other.visible || other === self) continue;
      if (square(x - other.position[0]) + square(z - other.position[2]) < gap * gap) return false;
    }
    const car = runtime.car.position;
    if (Math.abs(y - car[1]) < 2 && square(x - car[0]) + square(z - car[2]) < 2.8 ** 2) return false;
    const player = runtime.person.position;
    if (runtime.mode === "foot" && square(x - player[0]) + square(z - player[2]) < 1) return false;
    this.centre.x = x;
    this.centre.y = y + 0.94;
    this.centre.z = z;
    return !sim.physics.intersectionWithShape(this.centre, UPRIGHT, this.body, undefined, GROUPS.person);
  }
}

const view = new Frustum();
const projection = new Matrix4();
const centre = new Vector3();
const slopes = new Float64Array(view.planes.length);

// The shadow of an offscreen person can enter the view. Clip a swept sphere along the light ray.
function inView(p: Passer) {
  centre.fromArray(p.position);
  centre.y += 0.8;
  let enter = 0,
    exit = Infinity;
  for (let i = 0; i < view.planes.length; i++) {
    const d = view.planes[i]!.distanceToPoint(centre) + (p.tumble ? 3 : 1.8);
    const slope = slopes[i]!;
    if (slope > 0) exit = Math.min(exit, d / slope);
    else if (slope < 0) enter = Math.max(enter, d / slope);
    else if (d < 0) return false;
    if (enter > exit) return false;
  }
  return true;
}

export function Pedestrians({ crowd }: { crowd: Crowd }) {
  const chosen = useGame((game) => game.personId);
  useFrame(({ camera, scene }) => {
    const sun = scene.children.find((o) => o instanceof SunLight && o.castShadow);
    if (sun) {
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      view.setFromProjectionMatrix(projection, camera.coordinateSystem, camera.reversedDepth);
      for (let i = 0; i < view.planes.length; i++) slopes[i] = view.planes[i]!.normal.dot(sun.position);
    }
    for (const p of crowd.people) p.culled = p.visible && !!sun && !inView(p);
  }, 0.96);
  return crowd.people
    .filter((p) => p.id !== chosen)
    .map((p) => (
      <Suspense key={p.id} fallback={null}>
        <CharacterVisual state={p} person={p.id} pedestrian />
      </Suspense>
    ));
}
