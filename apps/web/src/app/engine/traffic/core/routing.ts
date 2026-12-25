import { type Network } from "@arraona/traffic";

import { AHEAD, RING_OUT, RING_LAST } from "./constants";
import type { Simulation } from "./simulation";

export class Routing {
  constructor(private readonly sim: Simulation) {}
  /** Point at a distance along the car's path, counted from the start of its edge; may lie before or beyond it. */
  locate(net: Network, i: number, s: number): void {
    const { x, z, y, length } = net;
    let id = this.sim.edge[i]!;
    if (s < 0 && this.sim.previous[i]! >= 0) {
      id = this.sim.previous[i]!;
      s += length[id]!;
    } else {
      for (let k = 0; k < AHEAD && s > length[id]!; k++) {
        const next = this.sim.route[i * AHEAD + k]!;
        if (next < 0) break;
        s -= length[id]!;
        id = next;
      }
    }
    const step = net.step[id]!;
    const q = s / step;
    const a = Math.max(0, Math.min(net.count[id]! - 2, Math.floor(q)));
    const f = q - a;
    const k = net.first[id]! + a;
    const x0 = x[k]!;
    const z0 = z[k]!;
    const x1 = x[k + 1]!;
    const z1 = z[k + 1]!;
    if (Number.isNaN(y[k]!)) y[k] = this.sim.height(x0, z0);
    if (Number.isNaN(y[k + 1]!)) y[k + 1] = this.sim.height(x1, z1);
    this.sim.dx = (x1 - x0) / step;
    this.sim.dz = (z1 - z0) / step;
    this.sim.px = x0 + (x1 - x0) * f;
    this.sim.pz = z0 + (z1 - z0) * f;
    this.sim.py = y[k]! + (y[k + 1]! - y[k]!) * f;
  }

  /**
   * Nearest point of an edge to a place, looking only between two distances along it: `along` it and metres `aside`, to
   * the right. Gives back how far away it is.
   */
  project(net: Network, id: number, x: number, z: number, from: number, to: number): number {
    const step = net.step[id]!;
    const first = net.first[id]!;
    const last = net.count[id]! - 1;
    let best = Infinity;
    let at = 0;
    const end = Math.min(last, Math.ceil(to / step));
    for (let k = Math.max(0, Math.floor(from / step)); k <= end; k++) {
      const d = (net.x[first + k]! - x) ** 2 + (net.z[first + k]! - z) ** 2;
      if (d < best) {
        best = d;
        at = k;
      }
    }
    const a = first + Math.min(last - 1, at);
    const dx = (net.x[a + 1]! - net.x[a]!) / step;
    const dz = (net.z[a + 1]! - net.z[a]!) / step;
    const rx = x - net.x[a]!;
    const rz = z - net.z[a]!;
    this.sim.dx = dx;
    this.sim.dz = dz;
    this.sim.along = Math.max(0, Math.min(net.length[id]!, (a - first) * step + rx * dx + rz * dz));
    this.sim.aside = rz * dx - rx * dz;
    return Math.sqrt(best);
  }

  /** Fills the plan up to AHEAD edges, choosing a way through every junction. */
  plan(net: Network, i: number): void {
    for (let k = 0; k < AHEAD; k++) {
      const slot = i * AHEAD + k;
      if (this.sim.route[slot]! >= 0) continue;
      const id = k === 0 ? this.sim.edge[i]! : this.sim.route[slot - 1]!;
      const next = net.movement[id] ? net.target[id]! : this.pick(net, i, id);
      if (next < 0) return;
      this.sim.route[slot] = next;
      this.sim.circled[i] = net.ring[next]! < 0 ? 0 : this.sim.circled[i]! + net.sweep[next]!;
    }
  }

  /** Way out of a lane, at random by the traffic each takes; -1 where the lane leaves the loaded cells. */
  pick(net: Network, i: number, lane: number): number {
    const from = net.nextAt[lane]!;
    const to = net.nextAt[lane + 1]!;
    let total = 0;
    for (let n = from; n < to; n++) total += this.appeal(net, i, lane, n);
    let pick = this.sim.control.rand() * total;
    for (let n = from; n < to - 1; n++) if ((pick -= this.appeal(net, i, lane, n)) <= 0) return net.next[n]!;
    return to > from ? net.next[to - 1]! : -1;
  }

  /** How likely a driver takes a way out. In a roundabout that depends on how far round the car has come. */
  appeal({ next, weight, ring, target, lane: lanes }: Network, i: number, lane: number, n: number): number {
    if (ring[lane]! < 0) return weight[n]!;
    const to = target[next[n]!]!;
    const circled = this.sim.circled[i]!;
    if (ring[to]! < 0) return circled > RING_LAST ? 1e6 : weight[n]!;
    if (lanes[lane] === 0) return 1;
    const outwards = lanes[to]! < lanes[lane]!;
    return outwards === circled > RING_OUT ? 1 : 1e-6;
  }

  /** Find an alternative exit for a blocked route. */
  detour(net: Network, i: number): void {
    const id = this.sim.edge[i]!;
    if (net.movement[id]) return;
    const from = net.nextAt[id]!;
    const ways = net.nextAt[id + 1]! - from;
    if (ways < 2) return;
    const other = net.next[from + ((net.next.indexOf(this.sim.route[i * AHEAD]!, from) - from + 1) % ways)]!;
    this.setRoute(net, i, other);
  }

  /** Commit the next movement to the lane plan. */
  setRoute(net: Network, i: number, movement: number): void {
    if (net.movement[this.sim.edge[i]!] || net.ring[this.sim.edge[i]!]! < 0) this.sim.circled[i] = 0;
    this.sim.route.fill(-1, i * AHEAD, (i + 1) * AHEAD);
    this.sim.route[i * AHEAD] = movement;
  }
}
