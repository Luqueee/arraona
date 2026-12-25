import { type Network } from "@arraona/traffic";

import { POOL, Driving, Held, Loose } from "../core/constants";
import type { Simulation } from "../core/simulation";

export class Control {
  constructor(private readonly sim: Simulation) {}
  /** Advances every car; call it once per physics step. */
  step(dt: number): void {
    const { net } = this.sim;
    if (!net) return;
    const parts = Math.max(1, Math.ceil(Math.min(dt, 0.2) / 0.034));
    for (let k = 0; k < parts; k++) this.advance(net, Math.min(dt, 0.2) / parts);
  }

  /** Advance the seeded traffic generator once. */
  rand(): number {
    this.sim.random = (this.sim.random + 0x6d2b79f5) | 0;
    let t = Math.imul(this.sim.random ^ (this.sim.random >>> 15), 1 | this.sim.random);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Decide for all drivers before moving any car. */
  advance(net: Network, h: number): void {
    this.sim.clock += h;
    this.sim.tick++;
    this.sim.signals.updateSignals(net);
    this.sim.perception.observe(net);
    for (let i = 0; i < POOL; i++)
      if (this.sim.state[i] === Driving) this.sim.acc[i] = this.sim.decisions.decide(net, i, h);
    for (let i = 0; i < POOL; i++) {
      if (this.sim.state[i] === Driving) {
        this.sim.motion.move(net, i, h);
        if ((this.sim.tick + i) % 8 === 0) {
          this.sim.lanes.chooseLane(net, i);
          this.sim.detours.goRound(net, i);
        }
      } else if (this.sim.state[i] === Loose && !this.sim.cars[i]!.broken && this.sim.clock >= this.sim.resumes[i]!)
        this.sim.motion.rejoin(net, i);
    }
    // In this order a slot rests for a step between two cars, so nobody mistakes the change for a jump.
    this.sim.population.spawn(net, this.sim.deserted ? 3000 : 6, this.sim.deserted);
    this.sim.deserted = this.sim.jumped;
    if (this.sim.jumped) this.sim.population.abandon();
    else this.sim.population.recycle(net, this.sim.tick % POOL);
  }

  /** Clears away every car that has stopped after a crash and mends all signals. */
  restore(): void {
    this.sim.signals.mendSignals();
    for (let i = 0; i < POOL; i++)
      if (this.sim.state[i] === Loose || this.sim.state[i] === Held) this.sim.population.remove(i);
  }

  /** Keep signal phases current while following a remote leader. */
  updateLights(): void {
    if (this.sim.net) this.sim.signals.updateSignals(this.sim.net);
  }
}
