import { Color, MathUtils, Vector3, type HemisphereLight } from "three";
import type { SunLight } from "three/addons/lights/SunLight.js";
import { sunDirection, sunTransmittance } from "@arraona/engine";
import { onTrack } from "@arraona/shared";
import { nightFromSunY } from "./night";
const MOON = new Vector3(0.45, 0.72, 0.53).normalize();
const MOON_COLOR = new Color(0.62, 0.74, 1);
/** About five times the diffuse sky at noon: a clear summer day with some haze. */
export const SUN_IRRADIANCE = 6.5;
const MOON_IRRADIANCE = 0.12;
/** Light street lamps leave on walls and pavements. */
const LAMP_IRRADIANCE = new Color(0.2, 0.148, 0.094);
export function addScaled(target: Color, color: Color, k: number): Color {
  target.r += color.r * k;
  target.g += color.g * k;
  target.b += color.b * k;
  return target;
}
export function updateSolar(rig: { sun: SunLight; urbanAmbient: HemisphereLight }, timeOfDay: number) {
  const dir = sunDirection(timeOfDay, new Vector3());
  const daylight = MathUtils.smoothstep(dir.y, -0.02, 0.07);
  const night = nightFromSunY(dir.y);
  const cityNight = onTrack ? 0 : night;
  // Diffuse-only fill keeps urban shadows readable without brightening the sky or adding specular reflections.
  rig.urbanAmbient.intensity = 0.038 * cityNight;

  // A single shadow-casting light keeps the cost of cascades fixed. Blend its
  // direction and radiance through twilight instead of abruptly replacing the
  // moon with an almost extinguished sun at the horizon.
  const sunPower = SUN_IRRADIANCE * daylight;
  const moonPower = MOON_IRRADIANCE * night * (1 - daylight) * (1 - 0.74 * cityNight);
  const totalPower = sunPower + moonPower;
  rig.sun.position.copy(MOON).multiplyScalar(moonPower).addScaledVector(dir, sunPower).normalize();
  sunTransmittance(dir.y, rig.sun.color).multiplyScalar(sunPower);
  addScaled(rig.sun.color, MOON_COLOR, moonPower);
  rig.sun.color.multiplyScalar(1 / totalPower);
  rig.sun.intensity = totalPower;
  // Longer shadows under low sun have softer edges. Keep the same PCF sample budget.
  rig.sun.shadow.radius = 1.45 + 0.85 * (1 - MathUtils.smoothstep(rig.sun.position.y, 0.08, 0.65));

  // Only bounced light belongs in the shared environment. The ground map supplies direct light.
  const lamps = LAMP_IRRADIANCE.clone().multiplyScalar(night * (1 - 0.965 * cityNight));
  return { dir, lamps, cityNight };
}
