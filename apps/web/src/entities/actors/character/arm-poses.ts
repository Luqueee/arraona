import { MathUtils, type Quaternion, type Vector3 } from "three";

/** The steering wheel in the car: `turned` takes the rim's frame to the car's. */
export interface Wheel {
  centre: Vector3;
  turned: Quaternion;
}

/** How far a hand travels with the rim before regripping, in radians. */
export const REACH_UP = 1.75;
export const REACH_DOWN = 1.1;
/** Regrip angle on the other side of nine or three o'clock. */
export const REGRIP_TO = 0.6;
export const REGRIP_TIME = 0.42;
/** Time before a hand returns to nine or three on a straight wheel. */
export const RECENTRE_AFTER = 0.5;
/** Angle between upper arm and forearm that the seat is set for. */
export const ELBOW = MathUtils.degToRad(131);
/** Part of the forearm's turn that happens along it; the wrist does the rest. */
export const PRONATION = 0.7;
/** Hand roll angles used to find comfortable rim holds. */
export const ROLLS = [-45, -30, -15, 0, 15, 30, 45].map(MathUtils.degToRad);
/** Rim angles for which the best roll is worked out. */
export const ROLL_STEP = MathUtils.degToRad(15);
export const ROLL_COUNT = 17;
