import { listen, sendEvent, worldConnected } from "../multiplayer/world";
import type { CellId } from "../contracts";
import { onTrack } from "../mode";

import type { Output } from "../multiplayer/cityProtocol";

export type StreetDamage = Output["damage"];

const cells = new Map<CellId, Map<number, StreetDamage>>();
const listeners = new Set<(damage: StreetDamage) => void>();

function remember(damage: StreetDamage) {
  let cell = cells.get(damage.cell);
  if (!cell) cells.set(damage.cell, (cell = new Map()));
  const previous = cell.get(damage.prop);
  if (previous && previous.stage >= damage.stage) return;
  cell.set(damage.prop, damage);
  for (const listener of listeners) listener(damage);
}

if (!onTrack) {
  listen("damage", (damage: StreetDamage) => remember(damage));
  listen("damage:batch", (batch: StreetDamage[]) => {
    for (const damage of batch) remember(damage);
  });
}

export function shareDamage(damage: StreetDamage) {
  if (onTrack || !worldConnected()) return;
  remember(damage);
  sendEvent("damage", damage);
}

export function damageInCell(cell: CellId): Iterable<StreetDamage> {
  return cells.get(cell)?.values() ?? [];
}

export function onSharedDamage(listener: (damage: StreetDamage) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
