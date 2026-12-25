import { CAR } from "@arraona/shared";
import { type Network } from "@arraona/traffic";

import { POOL, HALF_LENGTH, AXLE, AHEAD, Off, Driving, ASTRAY, ASKEW, wrap } from "../core/constants";
import type { Simulation } from "../core/simulation";

export class Motion {
  constructor(private readonly sim: Simulation) {}
  /** Advance one car along its planned edges. */
  move(net: Network, i: number, h: number): void {
    const { length, movement } = net;
    const v0 = this.sim.v[i]!;
    const v1 = Math.max(0, v0 + this.sim.acc[i]! * h);
    const driven = ((v0 + v1) / 2) * h;
    this.sim.v[i] = v1;
    this.sim.s[i]! += driven;
    this.sim.still[i] = v1 < 0.1 ? this.sim.still[i]! + h : 0;
    if (v1 > 1) this.sim.waiting[i] = 0;
    if (this.sim.offset[i] !== 0) {
      this.sim.shifted[i]! += driven;
      this.sim.ghostS[i]! += driven;
      if (this.sim.shifted[i]! > this.sim.span[i]! * 0.65) this.sim.ghost[i] = -1;
      if (this.sim.shifted[i]! > this.sim.span[i]! + CAR.wheelbase) this.sim.offset[i] = 0;
    }
    if (this.sim.swing[i] !== 0) {
      this.sim.swung[i]! += driven;
      if (this.sim.swung[i]! > this.sim.swingOver[i]! * 2 + this.sim.swingHold[i]! + CAR.wheelbase)
        this.sim.swing[i] = 0;
    }
    if (this.sim.twist[i] !== 0)
      this.sim.twist[i] = Math.abs(this.sim.twist[i]!) < 1e-3 ? 0 : this.sim.twist[i]! * Math.exp(-driven / 3);
    // The way ahead stays full or blocked: try the next way out every few seconds, keeping the turn in the queue.
    if (this.sim.noRoom[i] && this.sim.waiting[i]! > 2 && this.sim.waiting[i]! % 3 < h && this.sim.granted[i]! < 0)
      this.sim.routing.detour(net, i);
    while (this.sim.s[i]! > length[this.sim.edge[i]!]!) {
      const next = this.sim.route[i * AHEAD]!;
      const end = length[this.sim.edge[i]!]!;
      if (next < 0) {
        this.sim.s[i] = end;
        this.sim.v[i] = 0;
        break;
      }
      this.sim.s[i]! -= end;
      this.sim.previous[i] = this.sim.edge[i]!;
      this.sim.edge[i] = next;
      this.sim.ghost[i] = -1;
      for (let k = 0; k < AHEAD - 1; k++) this.sim.route[i * AHEAD + k] = this.sim.route[i * AHEAD + k + 1]!;
      this.sim.route[i * AHEAD + AHEAD - 1] = -1;
      if (movement[next]) {
        this.sim.occupied[i] = next;
        this.sim.granted[i] = -1;
      } else this.sim.lanes.chooseWay(net, i);
    }
    if (!movement[this.sim.edge[i]!] && this.sim.s[i]! > HALF_LENGTH + 0.4) this.sim.occupied[i] = -1;
    this.sim.routing.plan(net, i);
    this.pose(net, i, h);
  }

  /** Project lane coordinates and lateral offsets into the rendered pose. */
  pose(net: Network, i: number, h: number): void {
    const c = this.sim.cars[i]!;
    const s = this.sim.s[i]!;
    if (this.sim.driftX[i] !== 0 || this.sim.driftZ[i] !== 0) {
      // Eased out, and never faster than a car can slide over.
      const fade = Math.max(Math.exp(-h * 2), 1 - (1.5 * h) / Math.hypot(this.sim.driftX[i]!, this.sim.driftZ[i]!));
      this.sim.driftX[i]! *= fade;
      this.sim.driftZ[i]! *= fade;
    }
    this.sim.routing.locate(net, i, s - AXLE);
    let rx = this.sim.px;
    const ry = this.sim.py;
    let rz = this.sim.pz;
    this.sim.routing.locate(net, i, s + AXLE);
    let fx = this.sim.px;
    let fz = this.sim.pz;
    if (this.sim.offset[i] !== 0 || this.sim.swing[i] !== 0) {
      const driven = this.sim.swing[i] !== 0 ? this.sim.swung[i]! : this.sim.shifted[i]!;
      // Square to the car itself: the points of a lane join at an angle, which would show metres away from it.
      const l = Math.hypot(fx - rx, fz - rz);
      const nx = (rz - fz) / l;
      const nz = (fx - rx) / l;
      const rear = this.sim.detours.asideAt(i, driven - CAR.wheelbase);
      const front = this.sim.detours.asideAt(i, driven);
      rx += nx * rear;
      rz += nz * rear;
      fx += nx * front;
      fz += nz * front;
    }
    c.x = (rx + fx) / 2 + this.sim.driftX[i]!;
    c.z = (rz + fz) / 2 + this.sim.driftZ[i]!;
    c.y = (ry + this.sim.py) / 2;
    c.heading = Math.atan2(rx - fx, rz - fz) + this.sim.twist[i]!;
    c.pitch = Math.atan((this.sim.py - ry) / CAR.wheelbase);
    const wheel = wrap(Math.atan2(-this.sim.dx, -this.sim.dz) - c.heading);
    c.steer += (Math.max(-0.6, Math.min(0.6, wheel)) - c.steer) * Math.min(1, h * 8);
    c.speed = this.sim.v[i]!;
    // Keep angles continuous: the renderer interpolates between physics samples.
    c.spin += (c.speed * h) / CAR.wheelRadius;
    c.braking = this.sim.acc[i]! < -0.7 || c.speed < 0.15;
    c.indicator = this.signalling(net, i);
  }

  /** Determine the indicator for the next turn or lane change. */
  signalling(net: Network, i: number): -1 | 0 | 1 {
    if (this.sim.swing[i] !== 0) {
      const out = this.sim.swung[i]! < this.sim.swingOver[i]! + this.sim.swingHold[i]! / 2;
      return this.sim.swing[i]! < 0 === out ? 1 : -1;
    }
    if (this.sim.offset[i] !== 0) return this.sim.offset[i]! > 0 ? 1 : -1;
    const id = this.sim.edge[i]!;
    let m = id;
    if (!net.movement[id]) {
      m = this.sim.route[i * AHEAD]!;
      if (m < 0 || net.length[id]! - this.sim.s[i]! > 30) return 0;
    }
    if (net.ring[net.source[m]!]! >= 0) return net.ring[m]! < 0 ? -1 : 0;
    if (Math.abs(net.turn[m]!) < 0.5) return 0;
    return net.turn[m]! > 0 ? 1 : -1;
  }

  /** Lets a released car drive on along its lane if it stands on it, or close beside it. */
  rejoin(net: Network, i: number): void {
    const c = this.sim.cars[i]!;
    const id = this.sim.edge[i]!;
    const now = c.speed;
    // Until it manages to, it stands there.
    c.speed = 0;
    if (id < 0 || Math.abs(c.pitch) > 0.35) return;
    const size = net.length[id]!;
    this.sim.routing.project(net, id, c.x, c.z, this.sim.s[i]! - 12, this.sim.s[i]! + 12);
    const at = this.sim.along;
    const aside = this.sim.aside;
    const twist = wrap(c.heading - Math.atan2(-this.sim.dx, -this.sim.dz));
    if (Math.abs(aside) > ASTRAY || Math.abs(twist) > ASKEW || at < AXLE || at >= size) return;
    const from = !net.movement[id] && at < HALF_LENGTH + 0.4 ? this.sim.previous[i]! : -1;
    const on = net.movement[id] ? id : from;
    if (on >= 0 && this.sim.junctions.taken(net, i, on)) return;
    if (Math.abs(aside) > 0.7) {
      // It pulls out like anyone else, when nobody is beside it.
      for (let j = 0; j < POOL; j++) {
        if (j === i || this.sim.state[j] === Off) continue;
        const o = this.sim.cars[j]!;
        const near = Math.abs(o.speed) < 0.3 ? 3.5 : 7 + 2 * Math.abs(o.speed);
        if (Math.hypot(o.x - c.x, o.z - c.z) < near) return;
      }
    }
    const { x, z, heading } = c;
    this.sim.occupied[i] = on;
    this.sim.s[i] = at;
    this.sim.v[i] = Math.max(0, now);
    this.sim.acc[i] = 0;
    this.sim.waiting[i] = this.sim.still[i] = 0;
    this.sim.offset[i] = Math.abs(aside) > 0.05 ? aside : 0;
    this.sim.shifted[i] = 0;
    this.sim.span[i] = 7 + Math.abs(aside) * 3;
    this.sim.driftX[i] = this.sim.driftZ[i] = this.sim.twist[i] = 0;
    this.sim.state[i] = Driving;
    c.hazards = false;
    this.sim.routing.plan(net, i);
    this.pose(net, i, 0);
    this.sim.driftX[i] = x - c.x;
    this.sim.driftZ[i] = z - c.z;
    this.sim.twist[i] = wrap(heading - c.heading);
    c.x = x;
    c.z = z;
    c.heading = heading;
  }
}
