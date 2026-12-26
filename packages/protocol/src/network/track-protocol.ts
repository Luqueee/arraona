import type { CarId, CarState } from "@arraona/shared";
import type { DriveControls } from "@arraona/physics";

export const RANGE = 300;
export const ROOM = /^[a-zA-Z0-9_-]{1,32}$/;
export interface Drive extends DriveControls {
  carId: CarId;
  modId: string | null;
  easy: boolean;
  headlights: boolean;
  highBeams?: boolean;
  fogLights?: boolean;
  signalLeft?: boolean;
  signalRight?: boolean;
  paint: string;
  reset: boolean;
  sent: number;
}

export interface Pose {
  carId: CarId;
  modId: string | null;
  position: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  velocity: { x: number; y: number; z: number };
  wheels: CarState["wheels"];
  speed: number;
  brake: number;
  headlights: boolean;
  highBeams?: boolean;
  fogLights?: boolean;
  signalLeft?: boolean;
  signalRight?: boolean;
  paint: string;
}

export interface Update {
  self: Pose;
  other: Pose | null;
  count: number;
  sent: number;
}
