import { CAR } from "@arraona/shared";
import { Out, type Network } from "@arraona/traffic";

import { POOL, HALF_LENGTH, AHEAD, Driving, HARDEST, LEFT_TURN, SWING_SPEED, QUEUE } from "../core/constants";
import type { Simulation } from "../core/simulation";
import { conflict } from "../navigation";
const COMFORT = 1.9;

export class Decisions {
  constructor(private readonly sim: Simulation) {}
  /** Intelligent Driver Model: lowers `pull` to what following something at this gap allows. */
  follow(i: number, gap: number, speed: number, rest: number, headway: number): void {
    const v = this.sim.v[i]!;
    const a = 1.7;
    if (gap < 0.05) {
      this.sim.pull = -HARDEST;
      return;
    }
    const wanted = rest + Math.max(0, v * headway + (v * (v - speed)) / (2 * Math.sqrt(a * COMFORT)));
    this.sim.pull = Math.min(this.sim.pull, a * (1 - (wanted / gap) ** 2));
  }

  /** Brake to leave clearance at the stop line. */
  stopAt(i: number, gap: number): void {
    this.follow(i, gap + 0.35, 0, 0.6, 0.35);
  }

  /** Scale the local speed limit by this driver’s eagerness. */
  wantedSpeed(net: Network, i: number): number {
    const id = this.sim.edge[i]!;
    const sample = net.first[id]! + Math.min(net.count[id]! - 1, Math.round(this.sim.s[i]! / net.step[id]!));
    return net.v[sample]! * this.sim.eager[i]!;
  }

  /** Combine route constraints and nearby hazards into longitudinal acceleration. */
  decide(net: Network, i: number, h: number): number {
    const { movement, length, source, first, v: limit } = net;
    const { state, edge, s: places, v: speeds, ghost, ghostS } = this.sim;
    const v = speeds[i]!;
    const eager = this.sim.eager[i]!;
    const headway = this.sim.headway[i]!;
    const here = edge[i]!;
    const s = places[i]!;
    let wanted = this.wantedSpeed(net, i);
    if (this.sim.swing[i] !== 0) wanted = Math.min(wanted, SWING_SPEED);
    this.sim.pull = 2;
    this.sim.atRed[i] = 0;
    this.sim.noRoom[i] = 0;
    const horizon = (v * v) / 4 + v * 1.5 + 14;
    let base = -s;
    let id = here;
    let held = false;
    for (let k = 0; ; k++) {
      const through = movement[id] === 1;
      const size = length[id]!;
      if (k > 0) {
        const entry = limit[first[id]!]! * eager;
        wanted = Math.min(wanted, Math.sqrt(entry * entry + 3.2 * Math.max(0, base)));
      }
      let blocked = false;
      for (let j = 0; j < POOL; j++) {
        if (j === i || state[j] !== Driving) continue;
        const other = edge[j]!;
        const sj = places[j]!;
        // Someone moving over still fills the lane it leaves.
        if (ghost[j] === id && (k > 0 || ghostS[j]! > s))
          this.follow(i, base + ghostS[j]! - CAR.length, speeds[j]!, 2, headway);
        let gap: number;
        if (other === id) {
          if (k === 0 && (sj < s || (sj === s && j < i))) continue;
          gap = base + sj - CAR.length;
          if (!through && this.sim.granted[j]! < 0) blocked = true;
        } else {
          if (!movement[other]) continue;
          if (through) {
            // Same lane, other way out: the car in front until both ways part.
            if (source[other] !== source[id] || (k === 0 && sj < s)) continue;
            if (sj - HALF_LENGTH > conflict(net, other, id)) continue;
            gap = base + sj - CAR.length;
          } else {
            if (source[other] !== id || sj > HALF_LENGTH + 1) continue;
            gap = base + size + sj - CAR.length;
          }
        }
        this.follow(i, gap, speeds[j]!, 2, headway);
      }

      for (let c = net.crossingAt[id]!; c < net.crossingAt[id + 1]!; c++) {
        const index = net.crossing[c]!;
        if (index !== this.sim.zebra) continue;
        const gap = base + net.crossingS[c]! - HALF_LENGTH - net.zebras[index]!.width / 2 - 0.8;
        if (gap > -1 && gap > (v * v) / 13 - 1) this.stopAt(i, Math.max(0, gap));
      }

      if (!through) {
        for (let n = net.signalAt[id]!; n < net.signalAt[id + 1]! && !held; n++) {
          const index = net.signal[n]!;
          const gap = base + net.signalS[n]! - HALF_LENGTH;
          const phase = this.sim.phases[index]!;
          if (gap < -0.2 || phase === 0 || phase === Out) continue;
          if (phase === 1) {
            const makes = v > 2 && gap < v * (this.sim.amberLeft[index]! - 0.4);
            if (makes || gap < (v * v) / 11) continue;
          }
          this.stopAt(i, gap);
          if (gap < 30) this.sim.atRed[i] = 1;
          held = true;
        }
        const next = this.sim.route[i * AHEAD + k]!;
        const gap = base + size - HALF_LENGTH;
        if (held && this.sim.granted[i] === next) this.sim.granted[i] = -1;
        if (held) break;
        if (next < 0) {
          // The next cell is not there yet.
          this.stopAt(i, Math.max(0, gap));
          break;
        }
        if (this.sim.granted[i] !== next) {
          if (gap < (v * v) / 3.6 + v * 0.8 + 6) {
            if (!blocked && k < 2 && this.sim.junctions.mayEnter(net, i, next, id)) this.sim.granted[i] = next;
            else {
              this.stopAt(i, gap);
              if (v < 0.5 && gap < 4) this.sim.waiting[i]! += h;
              // No gap in the outer lane of the roundabout: once more round.
              const { ring } = net;
              if (k === 0 && gap < 5 && ring[id]! >= 0 && ring[next]! >= 0 && ring[next] !== ring[id])
                this.sim.routing.detour(net, i);
              break;
            }
          } else break;
        }
      }
      base += size;
      if (base > horizon || k >= AHEAD) break;
      id = this.sim.route[i * AHEAD + k]!;
      if (id < 0) break;
    }
    if (!movement[here]) this.heedLanes(net, i, here);
    this.sim.avoidance.avoid(net, i);

    const share = (v / Math.max(0.5, wanted)) ** 2;
    const free = v > wanted ? Math.max(-4, (wanted - v) / 0.4) : 1.7 * (1 - share * share);
    return Math.max(-HARDEST, Math.min(free, this.sim.pull));
  }

  /** Cars in the lanes beside: never past one on its right, nor into the one ahead while moving over. */
  heedLanes(net: Network, i: number, here: number): void {
    const left = net.left[here]!;
    const leaving = this.sim.ghost[i]!;
    if (left < 0 && leaving < 0) return;
    const v = this.sim.v[i]!;
    const c = this.sim.cars[i]!;
    const fx = -Math.sin(c.heading);
    const fz = -Math.cos(c.heading);
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.sim.state[j] !== Driving) continue;
      const vj = this.sim.v[j]!;
      if (leaving >= 0 && this.sim.edge[j] === leaving) {
        const gap = this.sim.s[j]! - this.sim.ghostS[i]! - CAR.length;
        if (gap > -CAR.length) this.follow(i, gap, vj, 1.5, 0.6);
      }
      if (left < 0 || this.sim.edge[j] !== left || vj < QUEUE) continue;
      const way = this.sim.route[j * AHEAD]!;
      if (way >= 0 && net.turn[way]! > LEFT_TURN && net.length[left]! - this.sim.s[j]! < 60) continue;
      const other = this.sim.cars[j]!;
      const ahead = (other.x - c.x) * fx + (other.z - c.z) * fz;
      if (ahead > 0.5 && ahead < CAR.length + 3 + Math.max(0, v - vj) * 2.5)
        this.sim.pull = Math.min(this.sim.pull, Math.max(-2.5, (vj - v) * 0.9));
    }
  }
}
