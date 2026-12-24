import RAPIER from "@dimforge/rapier3d-compat";
import { CARS } from "@arraona/shared";
import { INTERVAL, type Motion, type Correction } from "@arraona/protocol";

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

  canRelocate(id: string) {
    const driver = this.drivers.get(id);
    if (!driver || Math.abs(driver.motion[3][7]) >= 3) return false;
    const velocity = driver.body.linvel();
    return Math.hypot(velocity.x, velocity.y, velocity.z) < 3;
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
          .setRestitution(0),
        body,
      );
      // A new connection may join an already moving vehicle. Never let the
      // reported initial speed buy movement credit on subsequent packets.
      const rejected = Math.abs(v[7]) > MAX_SPEED;
      if (rejected) v[7] = Math.sign(v[7]) * MAX_SPEED;
      this.drivers.set(id, { body, motion: proposal, last: now, budget: 1, speed: 10, rejected });
      return;
    }
    // Credit is earned by elapsed server time, not packet count. Allow jitter, never bank a long pause.
    const elapsed = Math.max(0, Math.min(0.5, (now - driver.last) / 1000));
    driver.last = Math.max(driver.last, now);
    const current = driver.body.translation();
    const distance = Math.hypot(v[0] - current.x, v[1] - current.y, v[2] - current.z);
    const limit = Math.min(MAX_SPEED, driver.speed + 35 * elapsed);
    driver.budget = Math.min(1 + limit * 0.5, driver.budget + limit * elapsed);
    if (distance > driver.budget || Math.abs(v[7]) > Math.min(MAX_SPEED, limit + 12)) {
      driver.rejected = true;
      return;
    }
    driver.pending = proposal;
    // A speed claim cannot increase the envelope without corresponding travel.
    // The slack accounts for packet jitter and collision impulses.
    driver.speed = Math.min(limit, Math.abs(v[7]) + 12, distance / Math.max(elapsed, STEP) + 12);
  }

  private drive(driver: Driver) {
    const { body, pending } = driver;
    const v = (pending ?? driver.motion)[3];
    body.setRotation({ x: v[3], y: v[4], z: v[5], w: v[6] }, true);
    if (!pending) {
      body.setLinvel(ZERO, true);
      return;
    }
    const p = body.translation();
    const x = v[0] - p.x,
      y = v[1] - p.y,
      z = v[2] - p.z;
    const distance = Math.hypot(x, y, z);
    // A delayed position covers several ticks. Catch up at the reported
    // driving speed, not the global maximum, to avoid injecting a huge
    // collision impulse when that distance is applied in a single step.
    const speed = Math.min(MAX_SPEED, Math.abs(v[7]) + 3);
    const scale = distance > speed * STEP ? (speed * STEP) / distance : 1;
    driver.budget = Math.max(0, driver.budget - distance * scale);
    body.setLinvel({ x: (x * scale) / STEP, y: (y * scale) / STEP, z: (z * scale) / STEP }, true);
    if (scale < 1 && scale >= 0.2) {
      // Drain short bursts over successive steps. Compare Rapier against
      // this step's target, not the end of the entire delayed movement.
      const pose = driver.motion[3];
      pose[0] = p.x + x * scale;
      pose[1] = p.y + y * scale;
      pose[2] = p.z + z * scale;
      for (let i = 3; i < v.length; i++) pose[i] = v[i]!;
      driver.motion[0] = pending[0];
      driver.motion[1] = pending[1];
      driver.motion[2] = pending[2];
      driver.motion[4] = pending[4];
    } else {
      driver.motion = pending;
      driver.pending = undefined;
    }
  }

  step(publish: (id: string, motion: Motion, correction?: Correction) => void) {
    for (const driver of this.drivers.values()) this.drive(driver);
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
        driver.pending = undefined;
        // Collision impulses, rather than a client's proposed speed, bound the
        // next movement allowance after a server-resolved impact.
        const velocity = driver.body.linvel();
        if (error > 0.035) driver.speed = Math.min(MAX_SPEED, Math.hypot(velocity.x, velocity.y, velocity.z) + 12);
        correction = [p.x, p.y, p.z, velocity.x, velocity.y, velocity.z];
        driver.rejected = false;
      }
      publish(id, driver.motion, correction);
    }
  }
}
