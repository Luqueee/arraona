import type { GroundHeight } from "@arraona/physics";
import { cellAt, type CellId, type DrivingEvent, type Placed, profile, runtime } from "@arraona/shared";
import { type MapCell } from "@arraona/simulation";
import { cells, groundHeight, waterLevel, type CellRequest, type LoadedCell } from "~/shared/world";

import { closuresOf, stubTest } from "../../../world/closures/closures";
import { capture } from "../../frame-capture";
import { type InputState } from "../input";
import type { BenchmarkRoute } from "./benchmark-route";
export const HINTS = { enter: "Entrar al coche", exit: "Salir del coche" } as const;
export const DROWNED_HINT = "Motor ahogado: salir del coche";
/** Why the driver cannot get out, shown for a moment. */
export const REFUSALS = { blocked: "No hay sitio para salir", moving: "Frena para salir" } as const;
export const REFUSAL_TIME = 1.6;
/** Slower than this the car counts as stopped, m/s. */
export const STOPPED = 0.3;
/** Getting out is only suggested to someone who has clearly stopped, seconds. */
export const EXIT_HINT_AFTER = 2;
export const STREET_INTERVAL = 0.5;
export const STREET_REACH = 35;
/** From the air that is this share of the height more. */
export const STREET_VIEW = 0.3;
/** Distance covered per footfall. */
export const STRIDE = { walk: 0.74, run: 1.25 } as const;
/** Knocks below this many m/s make no sound, and the next one waits a moment. */
export const AUDIBLE_KNOCK = 0.7;
export const KNOCK_INTERVAL = 0.14;
/** The drone hits a wall with less of a bang than the car. */
export const DRONE_WEIGHT = 0.12;
/** From farther than this the drone does not fly back to the player: the picture fades, metres. */
export const FLY_BACK = 400;
/** Fade in after a jump across town, milliseconds. */
export const JUMP_FADE = 250;
/** The game begins in this cell. */
export const START_CELL: CellId = "0_0";
/** Cells within this distance of where the player is set down have to be there, metres. */
export const ARRIVAL_REACH = 150;
/** Of the course of an event, this many cells are kept from before the countdown until the event is over. */
export const COURSE_CELLS = 4;

/** Stronger pops leave a puff of smoke behind. */
export const SMOKY_POP = 0.6;

declare global {
  interface Window {
    /** Hooks for automated tests. */
    __arraona?: Partial<BenchmarkRoute["api"]> & {
      capture?: typeof capture;
      teleport(x: number, z: number, heading: number): Promise<void>;
      state(): typeof runtime & { phase: string; profile: typeof profile; carModel: string | null };
      frame(x: number, z: number, height: number, targetX: number, targetZ: number, rise: number): Promise<void>;
      input(partial: Partial<InputState>, seconds: number): Promise<void>;
    };
  }
}

/** The cells around a place, its own first. */
export function cellsAround({ x, z }: { x: number; z: number }): CellId[] {
  const ids = new Set<CellId>([cellAt(x, z)]);
  for (const dx of [-ARRIVAL_REACH, ARRIVAL_REACH])
    for (const dz of [-ARRIVAL_REACH, ARRIVAL_REACH]) ids.add(cellAt(x + dx, z + dz));
  return [...ids];
}

/** The cells around the start of an event and then those of its course, in driving order. */
export function cellsOfCourse({ start, path }: DrivingEvent): CellId[] {
  const ids = new Set(cellsAround(start));
  for (let i = 0; i < path.length && ids.size < COURSE_CELLS; i += 2) ids.add(cellAt(path[i]!, path[i + 1]!));
  return [...ids];
}

/** The lens stays this far above water, metres. */
export const LENS_DRY = 0.25;
/** Falling into this much water splashes, metres. */
export const SPLASH_DEPTH = 0.08;

/** What the drone flies over. */
export const openHeight: GroundHeight = (x, z, y) => Math.max(groundHeight(x, z, y), waterLevel(x, z));

export const areLoaded = (ids: readonly CellId[]) => ids.every((id) => cells.loaded.has(id) || !cells.exists(id));

/** With barriers where a street ends at the end of the map, and nobody parked behind the last junction before them. */
export const asMapCell = (cell: LoadedCell): MapCell => ({
  id: cell.id,
  x: cell.x,
  z: cell.z,
  physics: cell.physics,
  barriers: closuresOf(cell),
  keepClear: stubTest(cell),
});

/** The way to a place that is still loading. The game stands still behind a veil until the player can be set down. */
export interface Trip {
  /** What it is for: the jump or the event asked for. */
  to: Placed | DrivingEvent;
  request: CellRequest;
  arrived: boolean;
}
