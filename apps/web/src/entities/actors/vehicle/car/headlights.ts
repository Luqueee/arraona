import { type Group, MathUtils, type SpotLight, Vector3 } from "three";

import { type Bodywork, sunDirection } from "@arraona/engine";
import { type CarState, onTrack, useGame } from "@arraona/shared";

import { BACKLIGHT, LIT_INK, type Palette } from "../materials";
import { DippedBeam } from "./dipped-beam";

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
function lightBeam(beam: SpotLight, enabled: boolean, state: CarState) {
  if (!enabled) {
    beam.intensity = 0;
    return;
  }
  const night = opticalNight();
  // Blend the selected beams into one cone per side without adding scene lights.
  const { headlights: low, highBeams: high, fogLights: fog } = state;
  beam.userData.cutoff = high ? 0 : 1;
  const power = Number(low) + Number(high) * 1.8 + Number(fog) * 0.48;
  const intensity = (170 - 110 * night) * power;
  const angle = (low ? 0.62 : high ? 0.42 : 0.72) + Number(fog) * 0.22;
  if (beam.intensity === intensity && beam.angle === angle) return;
  beam.intensity = intensity;
  beam.decay = 1.8 - 0.45 * night;
  beam.angle = angle;
  aimBeam(beam, state, night);
}

function aimBeam(beam: SpotLight, { headlights: low, highBeams: high }: CarState, night: number) {
  beam.distance = high ? 145 + 35 * night : low ? 70 + 25 * night : 32;
  beam.penumbra = high ? 0.65 : 0.75 + 0.15 * night;
  const reach = high ? 48 + 20 * night : low ? 12 + 8 * night : 6;
  beam.target.position.z = beam.position.z - reach;
}

/** Attach paired lamps and their targets in the vehicle frame. */
export function headlights(root: Group, lamp: readonly [number, number, number]) {
  const beams: SpotLight[] = [];
  const [x, y, z] = lamp;
  for (const side of [-1, 1]) {
    const beam = new DippedBeam("#ffeccf", 0, 70, 0.62, 0.75, 1.8);
    beam.position.set(side * x, y, z);
    beam.target.position.set(side * x * 1.15, 0, z - 12);
    beam.userData.cutoff = 1;
    root.add(beam, beam.target);
    beams.push(beam);
  }
  return beams;
}

/** Update beam intensity without changing the number of scene lights. */
function updateBeams(beams: SpotLight[], bodywork: Bodywork, lit: boolean, state: CarState) {
  // Dimmed to zero rather than hidden: changing the light count would recompile every material.
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const out = lit && bodywork.damaged && bodywork.dark((x, z) => z < 0 && x * side > 0.2);
    lightBeam(beams[i]!, lit && !out, state);
  }
}

/** Adjust instrument illumination for the current headlight state. */
function updateInstrumentLights(palette: Palette, lit: boolean) {
  for (const name of LIT_INK) palette.light(name, lit ? 0.9 : 0.35);
  palette.light("needle", lit ? 1 : 0.5);
  palette.backlight.value = lit ? BACKLIGHT : 0;
}

function frontLamps(palette: Palette, state: CarState) {
  // Cars without separate reflectors use their existing lens for every beam.
  const sharedHigh = state.highBeams && !palette.names.includes("lamp_high");
  const sharedFog = state.fogLights && !palette.names.includes("lamp_fog");
  palette.light("lamp_head", sharedHigh ? 7 : state.headlights ? 5 : sharedFog ? 3 : 0);
  palette.light("lamp_high", state.highBeams ? 8 : 0);
  palette.light("lamp_fog", state.fogLights ? 4 : 0);
  palette.light("lamp_signal_left", state.signalLeft ? 2.4 : 0);
  palette.light("lamp_signal_right", state.signalRight ? 2.4 : 0);
}

/** Synchronize lamp emission and beams with the vehicle state. */
export function updateLights(
  lights: { palette: Palette; beams: SpotLight[]; bodywork: Bodywork },
  state: CarState,
  intensity: number,
) {
  const { palette, beams, bodywork } = lights;
  const lit = state.headlights || state.highBeams || state.fogLights;
  palette.optics.value = lit ? opticalNight() : state.brake > 0.02 ? -opticalNight() : 0;
  frontLamps(palette, state);
  palette.light("lamp_beam", intensity);
  palette.light("lamp_tail", lit ? 1.4 : 0.1);
  palette.light("lamp_brake", state.brake > 0.02 ? 3.5 : lit ? 0.4 : 0);
  palette.light("lamp_reverse", state.gear < 0 ? 4 : 0);
  updateInstrumentLights(palette, lit);
  updateBeams(beams, bodywork, lit, state);
}
