import { CAR } from "@arraona/shared";
import { type Network } from "@arraona/traffic";

import { POOL, HALF_LENGTH, AHEAD, Driving, SHIFT_TIME, SHIFT_LENGTH, SETTLE, QUEUE } from "../core/constants";
import type { Simulation } from "../core/simulation";

export class Lanes {
  constructor(private readonly sim: Simulation) {}
  /** On entering a street with several lanes: picks the way on from all of them, and with it the lane to be in. */
  chooseWay(net: Network, i: number): void {
    this.sim.aim[i] = -1;
    const own = this.sim.edge[i]!;
    const { left, right, nextAt, next, weight } = net;
    if (left[own]! < 0 && right[own]! < 0) return;
    let outer = own;
    while (right[outer]! >= 0) outer = right[outer]!;
    let total = 0;
    for (let lane = outer; lane >= 0; lane = left[lane]!)
      for (let n = nextAt[lane]!; n < nextAt[lane + 1]!; n++) total += weight[n]!;
    let pick = this.sim.control.rand() * total;
    for (let lane = outer; lane >= 0; lane = left[lane]!)
      for (let n = nextAt[lane]!; n < nextAt[lane + 1]!; n++) {
        if ((pick -= weight[n]!) > 0) continue;
        // Its own lane already has a plan.
        if (lane !== own) this.sim.aim[i] = next[n]!;
        return;
      }
  }

  /** Way out of a lane that leads where movement m does, -1 for none. */
  likewise(net: Network, lane: number, m: number): number {
    for (let n = net.nextAt[lane]!; n < net.nextAt[lane + 1]!; n++) {
      const other = net.next[n]!;
      if (net.junction[other] === net.junction[m] && Math.abs(net.turn[other]! - net.turn[m]!) < 0.4) return other;
    }
    return -1;
  }

  /** Moves over to the lane the way on asks for, past someone slow on the left, and back to the right afterwards. */
  chooseLane(net: Network, i: number): void {
    const id = this.sim.edge[i]!;
    if (net.movement[id] || this.sim.offset[i] !== 0 || this.sim.swing[i] !== 0) return;
    const left = net.left[id]!;
    const right = net.right[id]!;
    if (left < 0 && right < 0) return;
    const s = this.sim.s[i]!;
    const v = this.sim.v[i]!;
    const rest = net.length[id]! - s;
    const span = Math.max(SHIFT_LENGTH, v * SHIFT_TIME);
    if (this.sim.granted[i]! >= 0 || rest < span + 10) this.sim.aim[i] = -1;
    if (this.sim.granted[i]! >= 0 || rest < span + 10 || s < HALF_LENGTH + 4) return;

    const aim = this.sim.aim[i]!;
    if (aim >= 0) {
      const goal = net.source[aim]!;
      let lane = left;
      while (lane >= 0 && lane !== goal) lane = net.left[lane]!;
      this.moveOver(net, i, lane === goal ? left : right, span, 6);
      return;
    }
    if (this.sim.clock - this.sim.settled[i]! < SETTLE || v < QUEUE) return;
    if (right >= 0 && rest > 90 && this.moveOver(net, i, right, span, 25 + v * 1.5)) return;
    if (left < 0 || rest < span * 2 + 60) return;
    const wanted = this.sim.decisions.wantedSpeed(net, i);
    for (let j = 0; j < POOL; j++) {
      if (this.sim.state[j] !== Driving || this.sim.edge[j] !== id || this.sim.v[j]! > wanted * 0.8) continue;
      const gap = this.sim.s[j]! - s - CAR.length;
      if (gap > 0 && gap < 12 + v * 1.5) {
        this.moveOver(net, i, left, span, 25 + v);
        return;
      }
    }
  }

  /** Starts for the lane beside if there is a gap in it, with at least `clear` metres to the car in front. */
  moveOver(net: Network, i: number, lane: number, span: number, clear: number): boolean {
    const id = this.sim.edge[i]!;
    const old = this.sim.route[i * AHEAD]!;
    const aim = this.sim.aim[i]!;
    let way = aim >= 0 && net.source[aim] === lane ? aim : -1;
    if (way < 0 && old >= 0) way = this.likewise(net, lane, old);
    // Off to the right only for good; a lane to the left may be left again in time.
    if (way < 0 && old >= 0 && aim < 0 && lane === net.right[id]) return false;

    const v = this.sim.v[i]!;
    this.sim.routing.locate(net, i, this.sim.s[i]!);
    const x = this.sim.px;
    const z = this.sim.pz;
    const guess = (this.sim.s[i]! * net.length[lane]!) / net.length[id]!;
    const apart = this.sim.routing.project(net, lane, x, z, guess - 20, guess + 20);
    const at = this.sim.along;
    const aside = this.sim.aside;
    if (apart > 5 || at < HALF_LENGTH + 4 || net.length[lane]! - at < span + 6) return false;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.sim.state[j] !== Driving) continue;
      const vj = this.sim.v[j]!;
      const there = this.sim.edge[j] === lane ? this.sim.s[j]! : this.sim.ghost[j] === lane ? this.sim.ghostS[j]! : NaN;
      if (Number.isNaN(there)) {
        const coming = this.sim.granted[j]! >= 0 ? this.sim.granted[j]! : this.sim.occupied[j]!;
        if (coming >= 0 && net.target[coming] === lane && at < 25 + vj * 2) return false;
        continue;
      }
      const gap = Math.abs(there - at) - CAR.length;
      if (
        there >= at
          ? gap < Math.max(vj < v + 1 ? clear : 6, 2 + (v - vj) * 3)
          : gap < 3 + vj * 0.6 + Math.max(0, vj - v) * 3
      )
        return false;
    }
    for (let o = 0; o < this.sim.obstacles; o++) {
      const rx = this.sim.ox[o]! - x;
      const rz = this.sim.oz[o]! - z;
      const along = rx * this.sim.dx + rz * this.sim.dz;
      const speed = this.sim.ovx[o]! * this.sim.dx + this.sim.ovz[o]! * this.sim.dz;
      const across = rz * this.sim.dx - rx * this.sim.dz + aside;
      if (Math.abs(across) < 2.2 && along > -8 - Math.max(0, speed - v) * 3 && along < 10 + Math.max(0, v - speed) * 4)
        return false;
    }

    const c = this.sim.cars[i]!;
    const { x: beforeX, z: beforeZ } = c;
    this.sim.ghost[i] = id;
    this.sim.ghostS[i] = this.sim.s[i]!;
    this.sim.edge[i] = lane;
    this.sim.previous[i] = -1;
    this.sim.s[i] = at;
    this.sim.offset[i] = aside;
    this.sim.shifted[i] = 0;
    this.sim.span[i] = span;
    this.sim.settled[i] = this.sim.clock;
    // Without a way on from here the car has to come back in time.
    this.sim.aim[i] = way >= 0 ? -1 : aim >= 0 ? aim : old;
    this.sim.routing.setRoute(net, i, way);
    this.sim.routing.plan(net, i);
    this.sim.motion.pose(net, i, 0);
    this.sim.driftX[i]! += beforeX - c.x;
    this.sim.driftZ[i]! += beforeZ - c.z;
    c.x = beforeX;
    c.z = beforeZ;
    return true;
  }
}
