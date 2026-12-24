import type { CellId } from "../contracts";
import type { HitMaterial } from "../player/hits";
import { breakSignal } from "../traffic/traffic";
import { advanceBits, clearBits, emit } from "./particles";
import { onRestoreStreet } from "./restore";
import type { Street, StreetEffects, StreetView } from "./street";

const MATERIALS: readonly HitMaterial[] = [
  "car",
  "steel",
  "iron",
  "wood",
  "concrete",
  "plastic",
  "glass",
  "tree",
  "masonry",
  "soil",
];

let street: Street | null = null;
let view: StreetView | null = null;
/** Cells on the screen. */
const shown = new Set<CellId>();
/** Of what broke since the last frame, by material: the hardest blow, J. */
const heard = new Float64Array(MATERIALS.length);

const effects: StreetEffects = {
  emit,
  sound(material, energy) {
    const i = MATERIALS.indexOf(material);
    heard[i] = Math.max(heard[i]!, energy);
  },
  signal: (cell, index) => breakSignal(cell, index, true),
  advance: advanceBits,
};

/** The simulation says what breaks; the city shows it. Either may come and go before the other. */
export function setStreet(next: Street | null) {
  street = next;
  if (!next) return;
  next.effects = effects;
  next.view = view;
  for (const id of shown) next.dress(id);
}

export function setStreetView(next: StreetView | null) {
  view = next;
  shown.clear();
  if (street) street.view = next;
}

export function showCell(id: CellId) {
  shown.add(id);
  street?.dress(id);
}

export function hideCell(id: CellId) {
  shown.delete(id);
}

/** Hands over every sound of breaking since the last call. */
export function takeSounds(play: (material: HitMaterial, energy: number) => void) {
  for (let i = 0; i < heard.length; i++) {
    if (heard[i] === 0) continue;
    play(MATERIALS[i]!, heard[i]!);
    heard[i] = 0;
  }
}

onRestoreStreet(() => {
  street?.restore();
  clearBits();
});
