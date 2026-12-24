import RAPIER from "@dimforge/rapier3d-compat";
import { CARS } from "../../app/game/contracts";
import { INTERVAL, type Motion, type Correction } from "../../app/game/multiplayer/cityProtocol";

const STEP = INTERVAL / 1000;
const MAX_SPEED = 125;
const ZERO = { x: 0, y: 0, z: 0 };
interface Driver {
  body: RAPIER.RigidBody;
  motion: Motion;
  pending?: Motion;
  last: number;
  budget: number;
  speed: number;
  rejected: boolean;
}

/** Clients predict road contact and suspension. Only the server advances shared car hulls. */
export class Authority {
  private readonly world = new RAPIER.World(ZERO);
  private readonly drivers = new Map<string, Driver>();

  constructor() {
    this.world.timestep = STEP;
    this.world.maxCcdSubsteps = 4;
  }

  remove(id: string) {
    const driver = this.drivers.get(id);
    if (!driver) return;
    this.world.removeRigidBody(driver.body);
    this.drivers.delete(id);
  }

  dispose() {
    this.world.free();
  }

  submit(id: string, proposal: Motion, now: number) {
    const v = proposal[3];
    const driver = this.drivers.get(id);
    if (!driver) {
      const size = CARS[proposal[0]];
      const body = this.world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic().setTranslation(v[0], v[1], v[2]).lockRotations().setCcdEnabled(true),
      );
      this.world.createCollider(
        RAPIER.ColliderDesc.roundCuboid(size.width / 2 - 0.1, size.height / 2 - 0.1, size.length / 2 - 0.1, 0.08)
          .setTranslation(0, size.height / 2, 0)
          .setMass(size.mass)
          .setFriction(0.1)
          .setRestitution(0.12),
        body,
      );
      this.drivers.set(id, { body, motion: proposal, last: now, budget: 1, speed: 10, rejected: false });
      return;
    }
    // Credit is earned by elapsed server time, not packet count. Allow jitter, never bank a long pause.
    const elapsed = Math.min(0.5, (now - driver.last) / 1000);
    driver.last = now;
    const current = driver.body.translation();
    const distance = Math.hypot(v[0] - current.x, v[1] - current.y, v[2] - current.z);
    const limit = Math.min(MAX_SPEED, driver.speed + 35 * elapsed);
    driver.budget = Math.min(1 + limit * 0.5, driver.budget + limit * elapsed);
    if (distance > driver.budget || Math.abs(v[7]) > MAX_SPEED) {
      driver.rejected = true;
      return;
    }
    driver.pending = proposal;
    driver.speed = Math.min(limit, Math.abs(v[7]) + 12);
    driver.rejected = false;
  }

  step(publish: (id: string, motion: Motion, correction?: Correction) => void) {
    for (const driver of this.drivers.values()) {
      const { body, pending } = driver;
      const v = (pending ?? driver.motion)[3];
      body.setRotation({ x: v[3], y: v[4], z: v[5], w: v[6] }, true);
      if (!pending) {
        body.setLinvel(ZERO, true);
        continue;
      }
      const p = body.translation();
      const x = v[0] - p.x,
        y = v[1] - p.y,
        z = v[2] - p.z;
      driver.budget = Math.max(0, driver.budget - Math.hypot(x, y, z));
      body.setLinvel({ x: x / STEP, y: y / STEP, z: z / STEP }, true);
      driver.motion = pending;
      driver.pending = undefined;
    }
    this.world.step();
    for (const [id, driver] of this.drivers) {
      const p = driver.body.translation();
      const v = driver.motion[3];
      const error = Math.hypot(p.x - v[0], p.y - v[1], p.z - v[2]);
      v[0] = p.x;
      v[1] = p.y;
      v[2] = p.z;
      let correction: Correction | undefined;
      if (driver.rejected || error > 0.035) {
        const velocity = driver.body.linvel();
        correction = [p.x, p.y, p.z, velocity.x, velocity.y, velocity.z];
        driver.rejected = false;
      }
      publish(id, driver.motion, correction);
    }
  }
}
