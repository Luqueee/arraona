import { runtime, whereabouts } from "@arraona/shared";
import { type Network } from "@arraona/traffic";

import { crossingAt } from "../navigation";
import {
  POOL,
  FARTHEST,
  AIR_VIEW,
  ABOVE_ROOFS,
  HALF_LENGTH,
  AXLE,
  OBSTACLES,
  Player,
  Parked,
  Driving,
  Held,
  Loose,
  BODY,
} from "./constants";
import type { Simulation } from "./simulation";

export class Perception {
  constructor(private readonly sim: Simulation) {}
  /** Record an obstacle in the bounded perception buffers. */
  addObstacle(x: number, y: number, z: number, vx: number, vz: number, r: number, owner = Player): void {
    if (this.sim.obstacles === OBSTACLES) return;
    const k = this.sim.obstacles++;
    this.sim.owner[k] = owner;
    this.sim.oy[k] = y;
    this.sim.ox[k] = x;
    this.sim.oz[k] = z;
    this.sim.ovx[k] = vx;
    this.sim.ovz[k] = vz;
    this.sim.or[k] = r;
  }

  /** Represent both ends of a car for nearby drivers. */
  addCar(x: number, y: number, z: number, fx: number, fz: number, speed: number, owner = Player): void {
    for (let k = -1; k <= 1; k++)
      this.addObstacle(x + fx * k * 1.15, y, z + fz * k * 1.15, fx * speed, fz * speed, BODY, owner);
  }

  /** A car on its way round another, and the stretch it still needs: nobody else goes there. */
  addSwing(net: Network, i: number): void {
    const c = this.sim.cars[i]!;
    this.addCar(c.x, c.y, c.z, -Math.sin(c.heading), -Math.cos(c.heading), c.speed, i);
    const end = this.sim.swingOver[i]! * 2 + this.sim.swingHold[i]!;
    for (let d = this.sim.swung[i]! + 2; d < end; d += 2.4) {
      const aside = this.sim.detours.asideAt(i, d);
      if (Math.abs(aside) < 0.8) continue;
      this.sim.routing.locate(net, i, this.sim.s[i]! + AXLE + d - this.sim.swung[i]!);
      this.addObstacle(
        this.sim.px - this.sim.dz * aside,
        this.sim.py,
        this.sim.pz + this.sim.dx * aside,
        0,
        0,
        BODY,
        i,
      );
    }
  }

  /** Rebuild obstacles before any driver chooses acceleration. */
  observe(net: Network): void {
    const { car, person, mode } = runtime;
    this.sim.obstacles = 0;
    const q = car.quaternion;
    const fx = -2 * (q[0] * q[2] + q[3] * q[1]);
    const fz = -1 + 2 * (q[0] * q[0] + q[1] * q[1]);
    this.addCar(car.position[0], car.position[1], car.position[2], fx, fz, car.speed);
    this.sim.zebra = -1;
    // While the drone flies, whoever steers it waits below.
    if (mode === "foot" || (mode === "fly" && person.visible)) {
      const x = person.position[0];
      const z = person.position[2];
      this.addObstacle(
        x,
        person.position[1],
        z,
        -Math.sin(person.heading) * person.speed,
        -Math.cos(person.heading) * person.speed,
        0.45,
      );
      this.sim.zebra = crossingAt(net.zebras, x, z);
    }
    for (let i = 0; i < POOL; i++) {
      if (this.sim.state[i] === Driving && this.sim.swing[i] !== 0) this.addSwing(net, i);
      if (this.sim.state[i] !== Held && this.sim.state[i] !== Loose) continue;
      const c = this.sim.cars[i]!;
      this.addCar(c.x, c.y, c.z, -Math.sin(c.heading), -Math.cos(c.heading), c.speed, i);
    }
    for (const { x, z, heading } of runtime.displaced)
      if (Math.abs(x - this.sim.playerX) < FARTHEST && Math.abs(z - this.sim.playerZ) < FARTHEST)
        this.addCar(x, this.sim.height(x, z), z, -Math.sin(heading), -Math.cos(heading), 0, Parked);
    const at = whereabouts();
    this.sim.jumped = !(Math.hypot(at[0] - this.sim.playerX, at[2] - this.sim.playerZ) < 30);
    this.sim.playerX = at[0];
    this.sim.playerZ = at[2];
  }

  /** Whether the drone can see a car at this place. */
  visibleFromAir(x: number, z: number): boolean {
    const { position, heading, pitch, height } = runtime.drone;
    const dx = x - position[0];
    const dz = z - position[2];
    const flat = Math.hypot(dx, dz);
    const level = Math.cos(pitch);
    const ahead = -(dx * Math.sin(heading) + dz * Math.cos(heading)) * level - height * Math.sin(pitch);
    if (ahead < Math.hypot(flat, height) * AIR_VIEW - 3) return false;
    return height > ABOVE_ROOFS || this.sim.sight.clear(position[0], position[2], x, z);
  }

  /** Whether the camera behind the player, or that of the drone, can see a car at this pose. */
  visible(x: number, z: number, heading: number): boolean {
    if (runtime.mode === "fly") return this.visibleFromAir(x, z);
    const lookX = -Math.sin(runtime.viewHeading);
    const lookZ = -Math.cos(runtime.viewHeading);
    const cx = this.sim.playerX - lookX * 6;
    const cz = this.sim.playerZ - lookZ * 6;
    const d = Math.hypot(x - cx, z - cz);
    if ((x - cx) * lookX + (z - cz) * lookZ < d * 0.45 - 3) return false;
    const ex = Math.sin(heading) * HALF_LENGTH;
    const ez = Math.cos(heading) * HALF_LENGTH;
    for (let k = -1; k <= 1; k++) {
      if (this.sim.sight.clear(cx, cz, x + ex * k, z + ez * k)) return true;
      if (this.sim.sight.clear(this.sim.playerX, this.sim.playerZ, x + ex * k, z + ez * k)) return true;
    }
    return false;
  }
}
