import { CAR } from "@arraona/shared";
import { Yield, type Network } from "@arraona/traffic";

import {
  POOL,
  HALF_LENGTH,
  AHEAD,
  Driving,
  Loose,
  PULL_AWAY,
  GAP,
  LEFT_TURN,
  PATIENCE,
  OVERDUE,
  wrap,
} from "../core/constants";
import type { Simulation } from "../core/simulation";
import { conflict } from "../navigation";

export class Junctions {
  constructor(private readonly sim: Simulation) {}
  /** Whether another car holds a movement that crosses this one and has not cleared the shared stretch. */
  taken(net: Network, i: number, m: number): boolean {
    const { junction, source, length } = net;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.sim.state[j] !== Driving) continue;
      const next = this.sim.granted[j]!;
      if (next >= 0 && junction[next] === junction[m] && source[next] !== source[m] && conflict(net, next, m) >= 0)
        return true;
      const now = this.sim.occupied[j]!;
      if (now >= 0) {
        if (junction[now] !== junction[m] || source[now] === source[m]) continue;
        const tail = this.sim.s[j]! - HALF_LENGTH + (this.sim.edge[j] === now ? 0 : length[now]!);
        if (tail < conflict(net, now, m)) return true;
      }
    }
    return false;
  }

  /** Room for one more car on a lane, counting everyone already on the way there. */
  hasRoom({ target, length }: Network, i: number, lane: number): boolean {
    let room = length[lane]!;
    let coming = 0;
    for (let j = 0; j < POOL; j++) {
      if (this.sim.state[j] === Loose && this.sim.edge[j] === lane)
        room = Math.min(room, this.sim.s[j]! - HALF_LENGTH - 1);
      if (j === i || this.sim.state[j] !== Driving) continue;
      if (this.sim.ghost[j] === lane) room = Math.min(room, this.sim.ghostS[j]! - HALF_LENGTH);
      if (this.sim.edge[j] === lane) {
        room = Math.min(room, this.sim.s[j]! - HALF_LENGTH + this.sim.v[j]! ** 2 / 6);
        continue;
      }
      const next = this.sim.granted[j]!;
      const now = this.sim.occupied[j]!;
      if (next >= 0 && target[next] === lane) coming++;
      else if (now >= 0 && now === this.sim.edge[j] && target[now] === lane) coming++;
    }
    return room - coming * (CAR.length + 2.2) > CAR.length + 0.8;
  }

  /** Whether a lane of a roundabout takes one more car and those in it can still move on. */
  ringHasRoom({ ring, ringRoom, movement }: Network, i: number, round: number): boolean {
    let inside = 0;
    for (let j = 0; j < POOL; j++) {
      if (j === i || this.sim.state[j] !== Driving) continue;
      const now = ring[this.sim.edge[j]!]!;
      // Cars in its inner lane that are about to move out come before those that enter.
      const next = now >= 0 && ring[this.sim.edge[i]!]! < 0 ? this.sim.route[j * AHEAD]! : this.sim.granted[j]!;
      const then = now >= 0 && next >= 0 && !movement[next] ? this.sim.route[j * AHEAD + 1]! : next;
      if (now === round || (then >= 0 && ring[then] === round)) inside++;
    }
    return inside < ringRoom[round]!;
  }

  /** Seconds the car needs until all of it has gone through movement m, the next one on its way. */
  crossingTime({ length }: Network, i: number, m: number): number {
    const v = this.sim.v[i]!;
    const way = length[this.sim.edge[i]!]! - this.sim.s[i]! + length[m]! + HALF_LENGTH;
    return (Math.sqrt(v * v + 2 * PULL_AWAY * way) - v) / PULL_AWAY;
  }

  /** Whether a car with priority gets to a movement it crosses within the next seconds. */
  approaches(net: Network, j: number, m: number, seconds: number): boolean {
    const { junction, movement, source, length, yields } = net;
    const reach = this.sim.v[j]! * seconds + 4;
    let id = this.sim.edge[j]!;
    let start = -this.sim.s[j]! - HALF_LENGTH;
    for (let k = 0; ; k++) {
      if (movement[id]) {
        if (junction[id] === junction[m] && source[id] !== source[m]) {
          const clear = conflict(net, id, m);
          if (clear >= 0 && start < reach && (k > 0 || this.sim.s[j]! - HALF_LENGTH < clear)) return true;
        }
      } else if (yields[id] === Yield.Always) return false;
      start += length[id]!;
      if (start > reach || k === AHEAD) return false;
      id = this.sim.route[j * AHEAD + k]!;
      if (id < 0) return false;
    }
  }

  /** Whether the car may take movement m out of its lane now. */
  mayEnter(net: Network, i: number, m: number, lane: number): boolean {
    const { junction, movement, target, length, yields, heading, turn, ring } = net;
    if (this.taken(net, i, m)) return false;
    if (!this.hasRoom(net, i, target[m]!)) {
      this.sim.noRoom[i] = 1;
      return false;
    }
    if (this.sim.avoidance.obstructed(net, i, m)) {
      this.sim.noRoom[i] = 1;
      return false;
    }
    if (ring[m]! >= 0 && ring[m] !== ring[lane] && !this.ringHasRoom(net, i, ring[m]!)) return false;
    const yielding = yields[lane] === Yield.Always;
    // Inside a roundabout, who moves out from the inner lane minds those in the outer one.
    const outwards = ring[lane]! >= 0 && ring[m]! >= 0 && ring[m] !== ring[lane];
    const seconds = yielding || outwards ? this.crossingTime(net, i, m) * GAP : 0;
    const round = net.round[junction[m]!] === 1;
    const patient = this.sim.waiting[i]! < PATIENCE + (i % 7) * 0.3;
    for (let j = 0; j < POOL; j++) {
      if (
        j === i ||
        this.sim.state[j] !== Driving ||
        this.sim.granted[j]! >= 0 ||
        this.sim.atRed[j] ||
        this.sim.noRoom[j]
      )
        continue;
      if (seconds > 0 && this.approaches(net, j, m, seconds)) return false;
      const from = this.sim.edge[j]!;
      if (movement[from] || junction[from] !== junction[m] || from === lane) continue;
      // Who has to give way in any case neither goes first nor is let in.
      if (yields[from] === Yield.Always && !yielding) continue;
      const way = this.sim.route[j * AHEAD]!;
      if (way < 0) continue;
      if (conflict(net, way, m) < 0) continue;
      // A steady flow has to let in whoever has been standing at its line for long.
      if (this.sim.waiting[j]! > this.sim.waiting[i]! && this.overdue(j)) return false;
      if (!patient || round) continue;
      const vj = this.sim.v[j]!;
      if (length[from]! - this.sim.s[j]! - HALF_LENGTH > vj * 3 + 4) continue;
      if (yields[lane] !== yields[from]) {
        if (yields[lane]! > yields[from]!) return false;
        continue;
      }
      const angle = wrap(heading[from]! - heading[lane]!);
      const oncoming = Math.abs(angle) > 2.36;
      if (oncoming ? turn[m]! > LEFT_TURN && turn[way]! <= LEFT_TURN : angle > 0.5) return false;
    }
    return true;
  }

  /** The longer the queue behind a driver, the sooner the others let that driver go. */
  overdue(j: number): boolean {
    const waited = this.sim.waiting[j]!;
    if (waited < 1) return false;
    let left = OVERDUE - waited;
    for (let q = 0; q < POOL && left > 0; q++)
      if (this.sim.state[q] === Driving && this.sim.edge[q] === this.sim.edge[j] && this.sim.still[q]! > 0) left -= 1;
    return left <= 0;
  }
}
