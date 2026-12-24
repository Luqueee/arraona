import { create } from "zustand";

/** How much of the street is broken, for the interface. */
export const useDamage = create<{ broken: number }>()(() => ({ broken: 0 }));

const listeners = new Set<() => void>();

/** Called when everything has to be as it was before anyone drove into it. */
export function onRestoreStreet(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Puts back whatever has been broken, moved or dented. */
export function restoreStreet(): void {
  for (const listener of listeners) listener();
}
