// Shared by the pipeline (tools/) and the game: no DOM and no three.js here.
import type { SignPost } from "@arraona/shared";
import { BOARD, PANELS, panelHeight } from "./panels";

export interface Plate {
  /** Metres. */
  width: number;
  height: number;
}

const round: Plate = { width: 0.6, height: 0.6 };
const triangle: Plate = { width: 0.7, height: 0.62 };
const square: Plate = { width: 0.6, height: 0.6 };
const tall: Plate = { width: 0.6, height: 0.9 };
/** Supplementary plate under another one. */
const note: Plate = { width: 0.6, height: 0.22 };
const deep: Plate = { width: 0.6, height: 0.34 };

/** Codes of the Spanish catalogue (Reglamento General de Circulación). "+" marks plates that only add to another. */
const CATALOGUE: Record<string, Plate> = {
  "R-1": triangle,
  "R-2": round,
  "R-5": round,
  "R-6": square,
  "R-100": round,
  "R-101": round,
  "R-203": round,
  "R-301-20": round,
  "R-301-30": round,
  "R-301-40": round,
  "R-301-50": round,
  "R-301-60": round,
  "R-301-70": round,
  "R-301-80": round,
  "R-301-90": round,
  "R-301-100": round,
  "R-301-120": round,
  "R-302": round,
  "R-303": round,
  "R-304": round,
  "R-307": round,
  "R-308": round,
  "R-400a": round,
  "R-400b": round,
  "R-400c": round,
  "R-401a": round,
  "R-402": round,
  "R-403a": round,
  "R-403b": round,
  "P-3": triangle,
  "P-13a": triangle,
  "P-15a": triangle,
  "P-17": triangle,
  "P-20": triangle,
  "P-21": triangle,
  "P-25": triangle,
  "S-11": square,
  "S-13": square,
  "S-15a": square,
  "S-17": square,
  "S-17-moto": square,
  "S-17-bici": square,
  "S-17-pmr": tall,
  "S-17-blava": tall,
  "S-17-taxi": tall,
  "S-17-fira": tall,
  "S-17-fila": tall,
  "S-19": tall,
  "S-28": { width: 0.9, height: 0.6 },
  "S-29": { width: 0.9, height: 0.6 },
  "S-30": tall,
  "S-31": tall,
  "S-51": square,
  chevron: { width: 1.6, height: 0.4 },
  gual: { width: 0.3, height: 0.42 },
  "+bus": note,
  "+veins": note,
  "+motos": note,
  "+turismes": note,
  "+cyd": deep,
  "+ambulancia": note,
  "+pmr": note,
  "+grua": note,
  "+recordi": note,
};

export const PLATES: Record<string, Plate> = {
  ...CATALOGUE,
  ...Object.fromEntries(
    Object.entries(PANELS).map(([code, boards]) => [code, { width: BOARD.width, height: panelHeight(boards) }]),
  ),
};
export const PLATE_CODES = Object.keys(PLATES);

/** Between two plates on one pole, metres. */
export const PLATE_GAP = 0.03;
/** People walk under the lowest plate. */
export const PLATE_CLEARANCE = 2.2;
/** At most this many plates on a pole: they travel as the three numbers of an instance. */
export const PLATES_PER_POST = 3;

export const stackHeight = (codes: readonly string[]): number =>
  codes.reduce((sum, code) => sum + PLATES[code]!.height + PLATE_GAP, -PLATE_GAP);

/** Height of the pole of the model, and what it stands above the top plate, metres. */
const POLE = 2.94;
const ABOVE = 0.06;
const numberOf = new Map(PLATE_CODES.map((code, i) => [code, i + 1]));

/**
 * One instance carries all plates of its pole: their numbers from the top down, which start at 1 (0 is none), and as its
 * variant the arm that holds them to a wall: 1 to the right of the reader, 2 to the left.
 */
export function platesOf({ plates, arm }: SignPost) {
  const height = PLATE_CLEARANCE + stackHeight(plates);
  const [a = 0, b = 0, c = 0] = plates.map((code) => numberOf.get(code)!);
  return {
    numbers: [a, b, c] as const,
    variant: arm ? (arm > 0 ? 1 : 2) : 0,
    height,
    radius: height / 2 + Math.max(...plates.map((code) => PLATES[code]!.width)) / 2,
    /** How much taller and thicker than the model the pole has to be. */
    pole: { sy: Math.max(1, (height + ABOVE) / POLE), sx: plates.some((code) => code.startsWith("panel")) ? 1.2 : 1 },
  };
}
