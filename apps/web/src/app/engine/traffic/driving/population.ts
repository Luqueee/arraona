import { CAR, CELL } from "@arraona/shared";
import { type Network } from "@arraona/traffic";

import {
  POOL,
  NEAREST,
  FARTHEST,
  HORIZON,
  HALF_LENGTH,
  Off,
  Driving,
  Held,
  Loose,
  STUCK,
  ABANDONED,
  WRECK_STAYS,
  WRECKS,
} from "../core/constants";
import type { Simulation } from "../core/simulation";
import { PAINTS } from "../paints";

export class Population {
  constructor(private readonly sim: Simulation) {}
  /** Return the car slot to the inactive pool. */
  remove(i: number): void {
    this.sim.state[i] = Off;
    this.sim.granted[i] = -1;
    this.sim.occupied[i] = -1;
    this.sim.ghost[i] = -1;
    this.sim.cars[i]!.active = false;
  }

  /** Retire distant cars without making visible vehicles disappear. */
  recycle(net: Network, i: number): void {
    const state = this.sim.state[i]!;
    if (state === Off || state === Held) return;
    const c = this.sim.cars[i]!;
    const d = Math.hypot(c.x - this.sim.playerX, c.z - this.sim.playerZ);
    if (c.hazards && d < FARTHEST) {
      const stood = this.sim.clock - this.sim.crashed[i]!;
      if (stood < (c.broken ? WRECK_STAYS : ABANDONED) && !this.crowded(i)) return;
    }
    if (d < 25 || !(d > FARTHEST || state === Loose || this.sim.still[i]! > STUCK)) return;
    if (d > HORIZON + 40 || !this.sim.perception.visible(c.x, c.z, c.heading)) this.remove(i);
  }

  /** Whether too many cars are broken down and this one is the oldest of them. */
  crowded(i: number): boolean {
    let wrecks = 0;
    for (let j = 0; j < POOL; j++) {
      if (this.sim.state[j] !== Loose || !this.sim.cars[j]!.hazards) continue;
      wrecks++;
      if (this.sim.crashed[j]! < this.sim.crashed[i]!) return false;
    }
    return wrecks > WRECKS;
  }

  /** Clears the streets the player has just left behind by appearing somewhere else. */
  abandon(): void {
    for (let i = 0; i < POOL; i++) {
      const c = this.sim.cars[i]!;
      if (this.sim.state[i] === Driving && Math.hypot(c.x - this.sim.playerX, c.z - this.sim.playerZ) > FARTHEST)
        this.remove(i);
    }
  }

  /** Try a bounded number of candidate placements on the network. */
  spawn(net: Network, tries: number, anywhere: boolean): void {
    const { spotCells, spotSum, spotEdge, spotS } = net;
    let slot = 0;
    while (slot < POOL && this.sim.state[slot] !== Off) slot++;
    if (slot === POOL) return;
    for (const { x, z, from, to } of spotCells) {
      const reach = CELL / 2 + (anywhere ? FARTHEST : HORIZON);
      if (Math.abs(x - this.sim.playerX) > reach || Math.abs(z - this.sim.playerZ) > reach) continue;
      const before = from > 0 ? spotSum[from - 1]! : 0;
      for (let t = 0; t < tries; t++) {
        while (slot < POOL && this.sim.state[slot] !== Off) slot++;
        if (slot === POOL) return;
        const pick = before + this.sim.control.rand() * (spotSum[to - 1]! - before);
        let low = from;
        let high = to - 1;
        while (low < high) {
          const mid = (low + high) >> 1;
          if (spotSum[mid]! < pick) low = mid + 1;
          else high = mid;
        }
        this.place(net, slot, spotEdge[low]!, spotS[low]!, anywhere);
      }
    }
  }

  /** Reset transient state before reusing a pool slot. */
  private activate(i: number, speed: number, eager: number) {
    this.sim.state[i] = Driving;
    this.sim.previous[i] = -1;
    this.sim.v[i] = speed;
    this.sim.acc[i] = 0;
    this.sim.waiting[i] = 0;
    this.sim.still[i] = 0;
    this.sim.driftX[i] = 0;
    this.sim.driftZ[i] = 0;
    this.sim.offset[i] = 0;
    this.sim.swing[i] = 0;
    this.sim.twist[i] = 0;
    this.sim.eager[i] = eager;
    this.sim.headway[i] = 1 + this.sim.control.rand() * 0.6;
    const c = this.sim.cars[i]!;
    c.active = true;
    c.serial++;
    c.hazards = c.broken = false;
    c.steer = 0;
    c.paint = PAINTS[Math.floor(this.sim.control.rand() * PAINTS.length)]!;
  }
  /** Initialize the slot at the selected lane and distance. */
  place(net: Network, i: number, id: number, s: number, anywhere: boolean): void {
    const { x, z, v: limit, target } = net;
    const k = net.first[id]! + Math.min(net.count[id]! - 2, Math.round(s / net.step[id]!));
    const cx = x[k]!;
    const cz = z[k]!;
    const d = Math.hypot(cx - this.sim.playerX, cz - this.sim.playerZ);
    const far = d > HORIZON && d < HORIZON + 25 && !anywhere;
    if (d < NEAREST || (d > FARTHEST - 5 && !far)) return;
    const eager = 0.84 + this.sim.control.rand() * 0.22;
    let stop = net.length[id]! - s - HALF_LENGTH - 1;
    for (let n = net.signalAt[id]!; n < net.signalAt[id + 1]!; n++) {
      const gap = net.signalS[n]! - s - HALF_LENGTH - 1;
      if (gap > -HALF_LENGTH - 2) stop = Math.min(stop, gap);
    }
    if (stop < 1) return;
    const speed = Math.min(limit[k]! * eager, Math.sqrt(2.6 * stop));
    for (let j = 0; j < POOL; j++) {
      if (this.sim.state[j] === Off) continue;
      const c = this.sim.cars[j]!;
      if (Math.hypot(c.x - cx, c.z - cz) < 13) return;
      const next = this.sim.granted[j]!;
      const now = this.sim.occupied[j]!;
      // Someone was promised the room at the start of this lane.
      if (next >= 0 && target[next] === id && s < 40) return;
      if (now >= 0 && target[now] === id && s < 40) return;
      if (this.sim.edge[j] !== id) continue;
      const gap = Math.abs(this.sim.s[j]! - s) - CAR.length;
      if (gap < 4 + 2 * Math.max(speed, this.sim.v[j]!)) return;
    }
    for (let o = 0; o < this.sim.obstacles; o++)
      if (Math.hypot(this.sim.ox[o]! - cx, this.sim.oz[o]! - cz) < 15) return;
    const heading = Math.atan2(x[k]! - x[k + 1]!, z[k]! - z[k + 1]!);
    // Close by it has to be hidden. Far away it only makes sense where the player looks down an open road.
    if (!anywhere && this.sim.perception.visible(cx, cz, heading) !== far) return;

    this.activate(i, speed, eager);
    this.sim.edge[i] = id;
    this.sim.routing.setRoute(net, i, -1);
    this.sim.s[i] = s;
    this.sim.lanes.chooseWay(net, i);
    this.sim.routing.plan(net, i);
    this.sim.motion.pose(net, i, 0);
  }
}
