import type { CellId } from "@arraona/shared";
import { worldClock } from "@arraona/simulation";
import { Amber, Green, Out, Red, type Network } from "@arraona/traffic";

const GREEN = 26;
const AMBER = 3;
const CLEARING = 2;
const WALK = 14;

/** Marks groups with damaged signals as out of service. */
export function darkenSignals(
  { signalGroup, groupPhases, signalsOf }: Network,
  fallen: Map<CellId, Set<number>>,
): Uint8Array {
  const dark = new Uint8Array(groupPhases.length);
  for (const [cell, indices] of fallen) {
    const first = signalsOf.get(cell);
    if (first !== undefined) for (const index of indices) dark[signalGroup[first + index]!] = 1;
  }
  return dark;
}

/** Updates signal phases and remaining amber time from the world clock. */
export function updateSignalPhases(
  { signalGroup, signalPhase, groupPhases, groupStart }: Network,
  dark: Uint8Array,
  phases: Uint8Array,
  amberLeft: Float32Array,
): void {
  const clock = worldClock() / 1000;
  for (let i = 0; i < signalGroup.length; i++) {
    const group = signalGroup[i]!;
    const count = groupPhases[group]!;
    const share = GREEN + AMBER + CLEARING;
    const cycle = count > 1 ? count * share : share + WALK;
    const t = (clock + groupStart[group]! + (count - signalPhase[i]!) * share) % cycle;
    phases[i] = dark[group] ? Out : t < GREEN ? Green : t < GREEN + AMBER ? Amber : Red;
    amberLeft[i] = GREEN + AMBER - t;
  }
}
