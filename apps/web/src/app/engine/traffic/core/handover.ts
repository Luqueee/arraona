import { type TrafficCar } from "@arraona/shared";

import { followTrafficSnapshot } from "../handover";
import { POOL, Driving, Held, Loose, FELT, WRECKING, SHAKEN } from "./constants";
import type { Simulation } from "./simulation";

export class Handover {
  constructor(private readonly sim: Simulation) {}
  /** Hands the car to the physics: its pose is no longer written here and the others drive around it as it stands. */
  suspend(slot: number): void {
    if (!this.sim.cars[slot]?.active) return;
    this.sim.state[slot] = Held;
    this.sim.granted[slot] = -1;
    this.sim.occupied[slot] = -1;
    this.sim.ghost[slot] = -1;
    this.sim.offset[slot] = 0;
    this.sim.swing[slot] = 0;
  }

  /**
   * Takes it back. `knock` is the largest change of speed of the crash, in m/s; after a mere brush the car drives on at
   * once. A light one keeps the driver there for some seconds; from `WRECKING` on the car is broken. One that cannot get back
   * to its lane stays put and vanishes out of sight.
   */
  release(slot: number, knock = 0): void {
    if (this.sim.state[slot] !== Held) return;
    this.sim.state[slot] = Loose;
    const c = this.sim.cars[slot]!;
    if (knock >= FELT) {
      c.hazards = true;
      c.broken ||= knock >= WRECKING;
      c.indicator = 0;
      this.sim.crashed[slot] = this.sim.clock;
      this.sim.resumes[slot] = this.sim.clock + SHAKEN[0] + this.sim.control.rand() * (SHAKEN[1] - SHAKEN[0]);
    } else if (!c.hazards) this.sim.crashed[slot] = this.sim.resumes[slot] = this.sim.clock;
    // Whoever does not drive on right now stands.
    if (c.hazards) c.speed = 0;
    if (c.broken) c.braking = false;
    const id = this.sim.edge[slot]!;
    if (!this.sim.net || id < 0) return;
    // Where it is now, for those who want to enter its lane.
    const off = this.sim.routing.project(this.sim.net, id, c.x, c.z, 0, this.sim.net.length[id]!);
    if (off < 2) this.sim.s[slot] = this.sim.along;
    else if (c.broken) this.sim.edge[slot] = -1;
  }

  /** Apply the leader snapshot, extrapolating only the elapsed interval. */
  followTraffic(cars: readonly TrafficCar[], elapsed: number): void {
    this.sim.pendingTakeover = false;
    if (this.sim.net) this.sim.signals.updateSignals(this.sim.net);
    followTrafficSnapshot(this.sim.cars, cars, this.sim.state, elapsed);
  }

  /** Restore lane ownership after following another player's traffic. */
  takeOver(): void {
    if (!this.sim.net) {
      this.sim.pendingTakeover = true;
      return;
    }
    this.sim.pendingTakeover = false;
    for (let i = 0; i < POOL; i++) {
      const c = this.sim.cars[i]!;
      if (!c.active) {
        this.sim.population.remove(i);
        continue;
      }
      this.sim.state[i] = c.hazards ? Loose : Driving;
      this.sim.v[i] = Math.max(0, c.speed);
      this.sim.eager[i] = 1;
      this.sim.headway[i] = 1.3;
      this.sim.crashed[i] = this.sim.clock;
      this.sim.resumes[i] = this.sim.clock + SHAKEN[0];
      this.sim.network.resettle(this.sim.net, i);
    }
  }

  /** Apply a reported collision to the matching pooled car. */
  remoteImpact(slot: number, car: TrafficCar, knock: number): void {
    if (slot < 0 || slot >= POOL || this.sim.cars[slot]!.serial !== car.serial || !this.sim.cars[slot]!.active) return;
    this.suspend(slot);
    Object.assign(this.sim.cars[slot]!, car);
    this.release(slot, knock);
  }
}
