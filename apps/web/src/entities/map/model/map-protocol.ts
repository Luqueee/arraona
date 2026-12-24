import type { CellId, Ring } from "@arraona/shared";
import type { Parking } from "~/shared/addresses";
import type { ThemeId } from "~/shared/map-theme";

// What the page and mapWorker.ts say to each other. Everything is in map coordinates.

/** Side of a tile and what it repeats of its neighbours on every side, so that no seam shows; pixels. */
export const TILE = 512;
export const TILE_MARGIN = 2;

/**
 * Pixels, which the page turns into a bitmap itself: in WebKit, bitmaps made in a worker get mixed up with one another
 * once on the page.
 */
export type Picture = ImageData;

export interface Sprite {
  /** Place on the sheet. */
  sx: number;
  sy: number;
  sw: number;
  /** Place on the map. */
  x: number;
  z: number;
  angle: number;
}
export interface NameSheet {
  image: Picture;
  rowHeight: number;
  sprites: Sprite[];
}

interface Cells {
  cells: readonly CellId[];
}
export interface Naming extends Cells {
  theme: ThemeId;
  scale: number;
  fontPx: number;
  /** Points of the route to keep clear, or null. */
  route: Ring | null;
  /** Whether notable buildings get their name too. */
  buildings: boolean;
}
export interface Questions {
  /** The square whose north-west corner is (x, z), at `resolution` pixels per metre. */
  tile: Cells & { theme: ThemeId; x: number; z: number; resolution: number };
  names: Naming;
  park: Cells & { x: number; z: number; street: string };
  streets: Cells & { points: { x: number; z: number }[] };
}
export interface Answers {
  tile: Picture;
  names: NameSheet;
  park: Parking | null;
  streets: string[];
}
export type Question = keyof Questions;
export interface Asked<K extends Question = Question> {
  id: number;
  question: K;
  about: Questions[K];
}

export type Reply = { id: number; result: Answers[Question] } | { id: number; error: string };
