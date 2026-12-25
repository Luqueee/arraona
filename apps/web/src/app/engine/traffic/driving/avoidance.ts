import { type Network } from "@arraona/traffic";

import { HALF_LENGTH, Parked, Loose, STEERING_ROOM, LEVEL, REACH } from "../core/constants";
import type { Simulation } from "../core/simulation";

export class Avoidance {
  constructor(private readonly sim: Simulation) {}
  /** Brakes for whatever stands or comes into the way: the player and crashed cars. */
  avoid(net: Network, i: number): void {
    const v = this.sim.v[i]!;
    const s = this.sim.s[i]!;
    const c = this.sim.cars[i]!;
    const look = Math.min(50, (v * v) / 5 + v * 1.2 + 9);
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    this.sim.blocked[i] = 0;
    const aside = this.sim.offset[i] !== 0 || this.sim.swing[i] !== 0;
    let any = false;
    for (let o = 0; o < this.sim.obstacles && !any; o++) {
      if (this.sim.owner[o] === i) continue;
      const rx = this.sim.ox[o]! - c.x;
      const rz = this.sim.oz[o]! - c.z;
      any = Math.abs(rx) < look + 25 && Math.abs(rz) < look + 25;
    }
    if (!any) return;
    for (let d = 0; d <= look; d += 1.2) {
      this.sim.routing.locate(net, i, s + HALF_LENGTH + d);
      if (aside) this.sim.detours.stepAside(i, HALF_LENGTH + d);
      const arrival = Math.min(2.5, (d + HALF_LENGTH) / Math.max(3, v));
      for (let o = 0; o < this.sim.obstacles; o++) {
        const owner = this.sim.owner[o]!;
        if (owner === i || Math.abs(this.sim.oy[o]! - this.sim.py) > LEVEL) continue;
        const reach = this.sim.or[o]! + REACH;
        const rx = this.sim.ox[o]! - this.sim.px;
        const rz = this.sim.oz[o]! - this.sim.pz;
        if (rx * rx + rz * rz < reach * reach) {
          // Whoever touches the tail or the side is not in the way.
          if ((this.sim.ox[o]! - c.x) * fx + (this.sim.oz[o]! - c.z) * fz < 1.5) continue;
          const down = owner === Parked || (owner >= 0 && this.sim.state[owner] === Loose);
          if (down) {
            this.sim.blocked[i] = 1;
            this.sim.blockedAt[i] = d;
          }
          // Coming to a stop close behind it would leave no way round.
          const rest = down && this.sim.swing[i] === 0 ? STEERING_ROOM : 1.6;
          const along = this.sim.ovx[o]! * this.sim.dx + this.sim.ovz[o]! * this.sim.dz;
          this.sim.decisions.follow(i, d + 0.3, Math.max(0, along), rest, 1);
          return;
        }
        const vx = this.sim.ovx[o]!;
        const vz = this.sim.ovz[o]!;
        if (vx === 0 && vz === 0) continue;
        const speed = Math.hypot(vx, vz);
        if (speed < 0.8) continue;
        const along = vx * this.sim.dx + vz * this.sim.dz;
        if (Math.abs(along) > speed * 0.8) continue;
        const mx = rx + vx * arrival;
        const mz = rz + vz * arrival;
        if (mx * mx + mz * mz < reach * reach && d > 0.5) {
          this.sim.decisions.follow(i, d, 0, 1, 0.2);
          return;
        }
      }
    }
  }

  /** Whether an obstacle is on the same level as a point of the network, not above or below a bridge. */
  level({ x, y, z }: Network, k: number, o: number): boolean {
    if (Number.isNaN(y[k]!)) y[k] = this.sim.height(x[k]!, z[k]!);
    return Math.abs(y[k]! - this.sim.oy[o]!) < LEVEL;
  }

  /** Whether the player or a wreck is on the way through, or about to be. */
  obstructed(net: Network, i: number, m: number): boolean {
    const { x, z } = net;
    const c = this.sim.cars[i]!;
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    const lane = net.target[m]!;
    const stride = Math.max(1, Math.round(1 / net.step[m]!));
    const end = net.first[m]! + net.count[m]!;
    const beyond = net.first[lane]! + Math.min(net.count[lane]!, Math.ceil(6 / net.step[lane]!));
    for (let o = 0; o < this.sim.obstacles; o++) {
      const ox = this.sim.ox[o]!;
      const oz = this.sim.oz[o]!;
      if (this.sim.owner[o] === i) continue;
      if (Math.abs(ox - c.x) > 80 || Math.abs(oz - c.z) > 80) continue;
      if ((ox - c.x) * fx + (oz - c.z) * fz < 1.5) continue;
      const reach = (this.sim.or[o]! + REACH) ** 2;
      const moving = Math.hypot(this.sim.ovx[o]!, this.sim.ovz[o]!) > 1.5;
      for (let t = 0; t <= (moving ? 1.8 : 0); t += 0.6) {
        const ax = ox + this.sim.ovx[o]! * t;
        const az = oz + this.sim.ovz[o]! * t;
        for (let k = net.first[m]!; k < end; k += stride)
          if ((x[k]! - ax) ** 2 + (z[k]! - az) ** 2 < reach && this.level(net, k, o)) return true;
        for (let k = net.first[lane]!; k < beyond; k++)
          if ((x[k]! - ax) ** 2 + (z[k]! - az) ** 2 < reach && this.level(net, k, o)) return true;
      }
    }
    return false;
  }
}
