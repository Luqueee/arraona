import RAPIER from "@dimforge/rapier3d-compat";

import type { Bystander } from "@arraona/pedestrians";
import { GROUPS } from "@arraona/physics";
import { runtime } from "@arraona/shared";
import type { Simulation } from "@arraona/simulation";
import { groundHeight } from "~/shared/world";

import { pickResident } from "../casting";

export interface Passer extends Bystander {
  id: string;
  culled: boolean;
  returning: boolean;
  homeX: number;
  homeZ: number;
  pace: number;
  /** Seconds until the next look ahead. */
  think: number;
}

const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };
const TURNS = [0, 0.28, -0.28, 0.62, -0.62, 1.05, -1.05, Math.PI / 2, -Math.PI / 2, Math.PI];
const square = (x: number) => x * x;

/** Pavement placement and obstacle avoidance shared by the crowd simulation. */
export abstract class CrowdMovement {
  protected abstract readonly people: Passer[];
  protected abstract readonly remote: ReadonlyMap<string, unknown>;
  protected abstract readonly body: RAPIER.Capsule;
  protected abstract readonly centre: { x: number; y: number; z: number };

  protected place(sim: Simulation, x: number, z: number, ahead: boolean, chosen: string) {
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

  protected choose(p: Passer, sim: Simulation) {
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

  protected clear(self: Passer, sim: Simulation, x: number, y: number, z: number, gap: number) {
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
