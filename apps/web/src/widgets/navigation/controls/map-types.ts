import type { DrivingEvent } from "@arraona/shared";
import type { Parking } from "~/shared/addresses";
/** What the player pointed at on the map itself. */
export type Picked =
  | { kind: "event"; event: DrivingEvent }
  | { kind: "place"; door: { x: number; z: number }; parking: Parking | null };

/** Everything the map can do. The mouse, the keys and any other control go through here; distances in pixels. */
export interface MapActions {
  /** Moves the view. `snap` leaves out the glide, for movement that is already continuous. */
  pan(right: number, down: number, snap: boolean): void;
  /** Around a point of the canvas, from its middle. */
  zoom(factor: number, snap: boolean, right?: number, down?: number): void;
  /** Takes what lies at a point of the canvas, from its middle: an event or a street. */
  pick(right?: number, down?: number): void;
  /** Does what the panel offers first: starts the event, shows the way or sets off. */
  accept(): void;
  /** What it offers second: appears there at once, or shows the way to the start of the event. */
  other(): void;
  /** For controls without a pointer: picks what is in the middle, and once picked takes it. */
  press(): void;
  centre(): void;
  close(): void;
}
