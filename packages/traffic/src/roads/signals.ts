import type { CellId } from "@arraona/shared";

export const Green = 0;
export const Amber = 1;
export const Red = 2;
/** Out of work: whoever comes gives way as if there were no signal. */
export const Out = 3;

/** Live view of traffic signals, indexed by cell and street signal number. */
export interface SignalSource {
  readonly net: { readonly signalsOf: ReadonlyMap<CellId, number> } | null;
  readonly phases: Readonly<Uint8Array>;
  readonly fallen: ReadonlyMap<CellId, ReadonlySet<number>>;
}
