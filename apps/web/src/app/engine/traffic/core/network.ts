import { type Network } from "@arraona/traffic";

import { POOL, AHEAD, Off, Driving, Loose } from "./constants";
import type { Simulation } from "./simulation";

export class NetworkBinding {
  constructor(private readonly sim: Simulation) {}
  /** Changes to the network of another set of cells. Every car stays exactly where it is. */
  adopt(net: Network): void {
    const first = this.sim.net === null;
    this.sim.net = net;
    this.sim.phases = new Uint8Array(net.signalGroup.length);
    this.sim.amberLeft = new Float32Array(net.signalGroup.length);
    this.sim.signals.darken(net);
    this.sim.signals.updateSignals(net);
    if (first) {
      if (this.sim.pendingTakeover) this.sim.handover.takeOver();
      else this.sim.deserted = true;
      return;
    }
    const now = (id: number) => (id < 0 ? -1 : net.carried[id]!);
    for (let i = 0; i < POOL; i++) {
      if (this.sim.state[i] === Off) continue;
      this.sim.previous[i] = now(this.sim.previous[i]!);
      this.sim.granted[i] = now(this.sim.granted[i]!);
      this.sim.occupied[i] = now(this.sim.occupied[i]!);
      this.sim.aim[i] = now(this.sim.aim[i]!);
      this.sim.ghost[i] = now(this.sim.ghost[i]!);
      this.sim.edge[i] = now(this.sim.edge[i]!);
      const plan = i * AHEAD;
      for (let k = 0; k < AHEAD; k++)
        this.sim.route[plan + k] = k > 0 && this.sim.route[plan + k - 1]! < 0 ? -1 : now(this.sim.route[plan + k]!);
      if (this.sim.edge[i]! < 0) this.resettle(net, i);
      if (this.sim.state[i] === Driving) this.sim.routing.plan(net, i);
    }
  }

  /** Finds the edge under a car whose own has gone or changed: a street that now goes on into another cell. */
  resettle(net: Network, i: number): void {
    const c = this.sim.cars[i]!;
    let best = 1;
    let edge = -1;
    for (let id = 0; id < net.length.length; id++) {
      const first = net.first[id]!;
      const size = net.length[id]!;
      const reach = size + 5;
      if (Math.abs(net.x[first]! - c.x) > reach || Math.abs(net.z[first]! - c.z) > reach) continue;
      const d = this.sim.routing.project(net, id, c.x, c.z, 0, size);
      if (d > 1.5 || Math.cos(c.heading - Math.atan2(-this.sim.dx, -this.sim.dz)) < 0.9) continue;
      const off = Math.abs(this.sim.aside);
      if (off >= best) continue;
      best = off;
      edge = id;
      this.sim.s[i] = this.sim.along;
    }
    this.sim.edge[i] = edge;
    this.sim.previous[i] = -1;
    this.sim.granted[i] = -1;
    this.sim.ghost[i] = -1;
    this.sim.offset[i] = 0;
    this.sim.swing[i] = 0;
    this.sim.aim[i] = -1;
    this.sim.routing.setRoute(net, i, -1);
    if (this.sim.state[i] !== Driving) return;
    if (edge < 0) {
      this.sim.occupied[i] = -1;
      this.sim.state[i] = Loose;
      return;
    }
    this.sim.occupied[i] = net.movement[edge] ? edge : -1;
    this.sim.routing.plan(net, i);
    const { x, z } = c;
    this.sim.driftX[i] = this.sim.driftZ[i] = 0;
    this.sim.motion.pose(net, i, 0);
    this.sim.driftX[i] = x - c.x;
    this.sim.driftZ[i] = z - c.z;
    c.x = x;
    c.z = z;
  }
}
