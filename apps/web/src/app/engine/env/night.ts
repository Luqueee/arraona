import { sunDirection } from "@arraona/engine";
import { MathUtils, Vector3 } from "three";

const sun = new Vector3();
let lastHour = NaN;
let intensity = 0;

/** Urban lighting follows solar elevation through both twilight transitions. */
export function nightFromSunY(sunY: number): number {
  return 1 - MathUtils.smoothstep(sunY, -0.16, 0.12);
}

export function urbanNight(timeOfDay: number): number {
  if (timeOfDay !== lastHour) {
    intensity = nightFromSunY(sunDirection(timeOfDay, sun).y);
    lastHour = timeOfDay;
  }
  return intensity;
}
