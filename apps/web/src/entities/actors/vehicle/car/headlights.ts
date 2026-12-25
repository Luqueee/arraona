import { type Group, MathUtils, SpotLight, Vector3 } from "three";

import { sunDirection } from "@arraona/engine";
import { onTrack, useGame } from "@arraona/shared";

const sun = new Vector3();
let lastHour = NaN;
let night = 0;

/** Read the lighting factor shared by the beams and emissive lenses. */
export function opticalNight() {
  const hour = useGame.getState().timeOfDay;
  if (hour !== lastHour) {
    lastHour = hour;
    night = onTrack ? 0 : 1 - MathUtils.smoothstep(sunDirection(hour, sun).y, -0.16, 0.12);
  }
  return night;
}

/** Update beam visibility and intensity without replacing the light. */
export function lightBeam(beam: SpotLight, enabled: boolean) {
  if (!enabled) {
    beam.intensity = 0;
    return;
  }
  const night = opticalNight();
  if (beam.intensity === 170 - 110 * night) return;
  // Trade near-field intensity for a longer, softer beam without changing light count.
  beam.intensity = 170 - 110 * night;
  beam.decay = 1.8 - 0.45 * night;
  beam.distance = 70 + 25 * night;
  beam.penumbra = 0.75 + 0.15 * night;
  beam.target.position.z = beam.position.z - 12 - 8 * night;
}

/** Attach paired lamps and their targets in the vehicle frame. */
export function headlights(root: Group, lamp: readonly [number, number, number]) {
  const beams: SpotLight[] = [];
  const [x, y, z] = lamp;
  for (const side of [-1, 1]) {
    const beam = new SpotLight("#ffeccf", 0, 70, 0.62, 0.75, 1.8);
    beam.position.set(side * x, y, z);
    beam.target.position.set(side * x * 1.15, 0, z - 12);
    root.add(beam, beam.target);
    beams.push(beam);
  }
  return beams;
}
