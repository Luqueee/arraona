import { type CellId } from "@arraona/shared";
import { type Network } from "@arraona/traffic";

import { darkenSignals } from "../signals";
import { updateSignalPhases } from "../signals";
import type { Simulation } from "./simulation";

export class Signals {
  constructor(private readonly sim: Simulation) {}
  /** Knocks a signal down or puts it back. Until all of them stand, the signals of its junction are out of work. */
  breakSignal(cell: CellId, index: number, broken: boolean): void {
    let there = this.sim.fallen.get(cell);
    if (!there) this.sim.fallen.set(cell, (there = new Set()));
    if (broken) there.add(index);
    else there.delete(index);
    if (this.sim.net) this.darken(this.sim.net);
  }

  /** Forget broken signals for the unloaded cell or the entire map. */
  mendSignals(cell?: CellId): void {
    if (cell === undefined) this.sim.fallen.clear();
    else this.sim.fallen.delete(cell);
    if (this.sim.net) this.darken(this.sim.net);
  }

  /** Recompute which signal groups have lost power. */
  darken(net: Network): void {
    this.sim.dark = darkenSignals(net, this.sim.fallen);
  }

  /** Advance signal phases against the shared world clock. */
  updateSignals(net: Network): void {
    updateSignalPhases(net, this.sim.dark, this.sim.phases, this.sim.amberLeft);
  }
}
