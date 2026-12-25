import { type Group, MathUtils, SpotLight, Vector3 } from "three";

import { type Bodywork, sunDirection } from "@arraona/engine";
import { type CarState, onTrack, useGame } from "@arraona/shared";

import { BACKLIGHT, LIT_INK, type Palette } from "../materials";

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
function lightBeam(beam: SpotLight, enabled: boolean) {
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

/** Update beam intensity without changing the number of scene lights. */
function updateBeams(beams: SpotLight[], bodywork: Bodywork, lit: boolean) {
  // Dimmed to zero rather than hidden: changing the light count would recompile every material.
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const out = lit && bodywork.damaged && bodywork.dark((x, z) => z < 0 && x * side > 0.2);
    lightBeam(beams[i]!, lit && !out);
  }
}

/** Adjust instrument illumination for the current headlight state. */
function updateInstrumentLights(palette: Palette, lit: boolean) {
  for (const name of LIT_INK) palette.light(name, lit ? 0.9 : 0.35);
  palette.light("needle", lit ? 1 : 0.5);
  palette.backlight.value = lit ? BACKLIGHT : 0;
}

/** Synchronize lamp emission and beams with the vehicle state. */
export function updateLights(
  lights: { palette: Palette; beams: SpotLight[]; bodywork: Bodywork },
  state: CarState,
  intensity: number,
) {
  const { palette, beams, bodywork } = lights;
  const lit = state.headlights;
  palette.optics.value = lit ? opticalNight() : state.brake > 0.02 ? -opticalNight() : 0;
  palette.light("lamp_head", lit ? 5 : 1.2);
  palette.light("lamp_beam", intensity);
  palette.light("lamp_tail", lit ? 1.4 : 0.1);
  palette.light("lamp_brake", state.brake > 0.02 ? 3.5 : lit ? 0.4 : 0);
  palette.light("lamp_reverse", state.gear < 0 ? 4 : 0);
  updateInstrumentLights(palette, lit);
  updateBeams(beams, bodywork, lit);
}
