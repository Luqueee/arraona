import { CAR } from "@arraona/shared";
import { Road, type Network } from "@arraona/traffic";

import { POOL, HALF_LENGTH, AXLE, Driving, SWING_OVER, SWING_ASIDE, SWING_SPEED, REACH } from "../core/constants";
import type { Simulation } from "../core/simulation";

export class Detours {
  constructor(private readonly sim: Simulation) {}
  /** Swings out round the broken-down or pushed car ahead if the road beside it is wide enough and nobody comes. */
  goRound(net: Network, i: number): void {
    if (!this.sim.blocked[i] || this.sim.swing[i] !== 0 || this.sim.offset[i] !== 0 || this.sim.blockedAt[i]! > 24)
      return;
    // From the front axle to the end of its lane, or of the next one from inside a junction.
    const id = this.sim.edge[i]!;
    let rest = net.length[id]! - this.sim.s[i]! - AXLE;
    if (net.movement[id]) rest += net.length[net.target[id]!]!;
    const near = this.sim.blockedAt[i]! + HALF_LENGTH - AXLE;
    for (const over of SWING_OVER) {
      if (over > near + 2.5) continue;
      const hold = Math.max(0, near - over) + CAR.length + 3.5;
      if (over * 2 + hold > rest) continue;
      for (const aside of SWING_ASIDE) {
        this.sim.swing[i] = aside;
        this.sim.swung[i] = 0;
        this.sim.swingOver[i] = over;
        this.sim.swingHold[i] = hold;
        if (!this.swingFits(net, i)) continue;
        this.sim.perception.addSwing(net, i);
        return;
      }
    }
    this.sim.swing[i] = 0;
  }

  /** Whether the way round just set for a car stays on the road and clear of everything that stands or comes. */
  swingFits(net: Network, i: number): boolean {
    const c = this.sim.cars[i]!;
    const end = this.sim.swingOver[i]! * 2 + this.sim.swingHold[i]!;
    const seconds = end / SWING_SPEED + 2;
    const { swingX, swingZ } = this.sim;
    let points = 0;
    for (let d = 0; d < end + 2 && points < swingX.length; d += 0.9) {
      const aside = this.asideAt(i, d);
      this.sim.routing.locate(net, i, this.sim.s[i]! + AXLE + d);
      const x = this.sim.px - this.sim.dz * aside;
      const z = this.sim.pz + this.sim.dx * aside;
      if (Math.abs(aside) > 0.2)
        for (const side of [-0.95, 0.95])
          if (this.sim.road.at(x - this.sim.dz * side, z + this.sim.dx * side) !== Road.Free) return false;
      for (let o = 0; o < this.sim.obstacles; o++) {
        if (this.sim.owner[o] === i) continue;
        const reach = this.sim.or[o]! + REACH;
        if ((this.sim.ox[o]! - x) ** 2 + (this.sim.oz[o]! - z) ** 2 < reach * reach) return false;
      }
      if (Math.abs(aside) < 0.6) continue;
      swingX[points] = x;
      swingZ[points++] = z;
    }
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.sim.state[j] !== Driving) continue;
      const o = this.sim.cars[j]!;
      const rx = o.x - c.x;
      const rz = o.z - c.z;
      if (rx * rx + rz * rz > 150 * 150) continue;
      // Those behind in the same direction wait for this one.
      if (rx * fx + rz * fz < 0 && Math.cos(o.heading - c.heading) > 0.5) continue;
      const speed = this.sim.v[j]!;
      for (let t = 0; t <= seconds; t += 0.4) {
        this.sim.routing.locate(net, j, this.sim.s[j]! + speed * t);
        for (let k = 0; k < points; k++)
          if ((swingX[k]! - this.sim.px) ** 2 + (swingZ[k]! - this.sim.pz) ** 2 < 9) return false;
        if (speed < 0.3) break;
      }
    }
    return true;
  }

  /** Metres to the right of the lane for an axle, `d` metres after the front one began to move over or to swing out. */
  asideAt(i: number, d: number): number {
    if (this.sim.swing[i] !== 0) {
      const over = this.sim.swingOver[i]!;
      const back = d - over - this.sim.swingHold[i]!;
      const t = Math.max(0, Math.min(1, back > 0 ? 1 - back / over : d / over));
      return this.sim.swing[i]! * t * t * (3 - 2 * t);
    }
    if (this.sim.offset[i] === 0) return 0;
    const t = Math.max(0, Math.min(1, d / this.sim.span[i]!));
    return this.sim.offset[i]! * (1 - t * t * (3 - 2 * t));
  }

  /** Moves the point just located, `ahead` metres from the middle of the car, to where the car will really pass. */
  stepAside(i: number, ahead: number): void {
    const driven = this.sim.swing[i] !== 0 ? this.sim.swung[i]! : this.sim.shifted[i]!;
    const aside = this.asideAt(i, driven + ahead - AXLE);
    this.sim.px -= this.sim.dz * aside;
    this.sim.pz += this.sim.dx * aside;
  }
}
