import type { CellId } from "../../contracts";
import { Amber, Out, Red, type SignalSource } from "../../traffic/signals";
import type { Instances } from "./placement";

/** Traffic phase order: green, amber, red, out of service. Values select the lit lamp in the model. */
const lamps = [4, 3, 2, -1] as const;

/** Resolve each cell once. The second state component indexes its street signals, not draw order. */
export function updateLamps(
  cells: ReadonlyMap<CellId, Pick<Instances, "state" | "count">>,
  source: SignalSource | null,
  time: number,
) {
  const offsets = source?.net?.signalsOf;
  const phases = source?.phases;
  const flash = time % 1000 <= 500;
  let changed = false;
  for (const [id, { state, count }] of cells) {
    const first = offsets?.get(id);
    const fallen = flash && source?.fallen.size ? source.fallen.get(id) : undefined;
    for (let at = 0; at < count * 2; at += 2) {
      const index = state[at + 1]!;
      const phase = first === undefined ? Red : phases![first + index]!;
      const lamp = phase === Out && flash && !fallen?.has(index) ? lamps[Amber] : lamps[phase]!;
      if (state[at] === lamp) continue;
      state[at] = lamp;
      changed = true;
    }
  }
  return changed;
}
