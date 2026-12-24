// Shared by the pipeline (tools/) and the game: no DOM and no three.js here.
import { layOut } from "./sheet";

export interface SymbolSize {
  /** Metres across the lane and along it, after Norma 8.2-IC for roads up to 60 km/h. */
  width: number;
  length: number;
}

const arrow: SymbolSize = { width: 1.2, length: 5 };
const text: SymbolSize = { width: 2.1, length: 1.6 };

/** Every painted sign. Its place is the middle; its heading is the way that those who read it drive. */
export const SYMBOLS = {
  through: arrow,
  left: arrow,
  right: arrow,
  "left|through": arrow,
  "through|right": arrow,
  "left|right": arrow,
  /** Change lanes to the right. */
  merge_right: arrow,
  merge_left: arrow,
  yield: { width: 1.2, length: 3.6 },
  stop: text,
  bus: text,
  taxi: text,
  "20": { width: 1.4, length: 2.6 },
  "30": { width: 1.4, length: 2.6 },
  "50": { width: 1.4, length: 2.6 },
  disabled: { width: 1.3, length: 1.5 },
  bicycle: { width: 1.2, length: 2 },
  /** Bicycles share the lane. */
  shared: { width: 1.2, length: 3 },
  motorbike: { width: 1, length: 1.5 },
} as const satisfies Record<string, SymbolSize>;

export type SymbolKind = keyof typeof SYMBOLS;
export const SYMBOL_KINDS = Object.keys(SYMBOLS) as SymbolKind[];
export const isSymbol = (kind: string): kind is SymbolKind => kind in SYMBOLS;

/** Side of the sheet with all of them, pixels. */
export const SYMBOL_SHEET = 1024;
export const SYMBOL_CELLS = layOut(
  Object.fromEntries(
    SYMBOL_KINDS.map((kind) => [kind, { width: SYMBOLS[kind].width, height: SYMBOLS[kind].length }]),
  ) as Record<SymbolKind, { width: number; height: number }>,
  SYMBOL_SHEET,
  110,
);
