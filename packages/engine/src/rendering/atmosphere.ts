import { Color, MathUtils, Vector3 } from "three";

const LATITUDE = MathUtils.degToRad(41.548);
/** Mid July. */
const DECLINATION = MathUtils.degToRad(21.5);

export const SKY = { turbidity: 3.2, rayleigh: 1.1, mieCoefficient: 0.005, mieDirectionalG: 0.8 } as const;
/** Preetham in raw sRGB primaries overshoots measured daylight in both level and blueness; these bring it back. */
export const SKY_SCALE = 0.21;
export const SKY_SATURATION = 0.5;

/** Unit vector towards the sun in the game frame (x east, z south) at a local solar hour. */
export function sunDirection(hour: number, out: Vector3): Vector3 {
  const h = MathUtils.degToRad((hour - 12) * 15);
  const cosD = Math.cos(DECLINATION);
  const sinD = Math.sin(DECLINATION);
  const north = sinD * Math.cos(LATITUDE) - cosD * Math.cos(h) * Math.sin(LATITUDE);
  const up = sinD * Math.sin(LATITUDE) + cosD * Math.cos(h) * Math.cos(LATITUDE);
  return out.set(-cosD * Math.sin(h), up, -north).normalize();
}

// Preetham constants, identical to three's Sky shader so CPU colours match the rendered dome.
const MIE_CONST = [1.8399918514433978e14, 2.7798023919660528e14, 4.0790479543861094e14] as const;
const BETA_R = [5.804542996261093e-6, 1.3562911419845635e-5, 3.0265902468824876e-5].map((b) => b * SKY.rayleigh);
const BETA_M = MIE_CONST.map((k) => 0.434 * (0.2 * SKY.turbidity * 1e-17) * k * SKY.mieCoefficient);

function airMass(cosZenith: number): number {
  const zenith = Math.acos(MathUtils.clamp(cosZenith, 0, 1));
  return 1 / (Math.cos(zenith) + 0.15 * (93.885 - MathUtils.radToDeg(zenith)) ** -1.253);
}

function extinction(path: number, channel: number): number {
  return Math.exp(-(BETA_R[channel]! * 8.4e3 + BETA_M[channel]! * 1.25e3) * path);
}

/** Colour of direct sunlight after crossing the atmosphere. */
export function sunTransmittance(sunY: number, out: Color): Color {
  const path = airMass(sunY);
  return out.setRGB(extinction(path, 0), extinction(path, 1), extinction(path, 2));
}

/** Cloudless radiance of the rendered dome in a direction. */
function skyRadiance(direction: Vector3, sun: Vector3, out: Color, transmission: Color): Color {
  const cosTheta = direction.dot(sun);
  const sunE = 1000 * Math.max(0, 1 - Math.exp(-(1.6110731556870734 - Math.acos(MathUtils.clamp(sun.y, -1, 1))) / 1.5));
  const g = SKY.mieDirectionalG;
  const phaseR = 0.05968310365946075 * (1 + (cosTheta * 0.5 + 0.5) ** 2);
  const phaseM = (0.07957747154594767 * (1 - g * g)) / (1 - 2 * g * cosTheta + g * g) ** 1.5;
  const lowSun = MathUtils.clamp((1 - sun.y) ** 5, 0, 1);
  const channel = (i: number, fex: number): number => {
    const scatter = (sunE * (BETA_R[i]! * phaseR + BETA_M[i]! * phaseM)) / (BETA_R[i]! + BETA_M[i]!);
    const inscatter = (scatter * (1 - fex)) ** 1.5 * MathUtils.lerp(1, Math.sqrt(scatter * fex), lowSun);
    return (inscatter + 0.1 * fex) * 0.04;
  };
  const r = channel(0, transmission.r);
  const gr = channel(1, transmission.g) + 0.0003;
  const b = channel(2, transmission.b) + 0.00075;
  const luma = 0.2126 * r + 0.7152 * gr + 0.0722 * b;
  return out
    .setRGB(
      MathUtils.lerp(luma, r, SKY_SATURATION),
      MathUtils.lerp(luma, gr, SKY_SATURATION),
      MathUtils.lerp(luma, b, SKY_SATURATION),
    )
    .multiplyScalar(SKY_SCALE);
}

/** Irradiance the whole dome delivers to a horizontal surface. */
export function skyIrradiance(sun: Vector3, out: Color): Color {
  const ELEVATIONS = 12;
  const AZIMUTHS = 24;
  const direction = new Vector3();
  const sample = new Color();
  const transmission = new Color();
  out.setRGB(0, 0, 0);
  for (let i = 0; i < ELEVATIONS; i++) {
    // Equal steps of sin^2(elevation) give every sample the same cosine-weighted solid angle.
    const up = Math.sqrt((i + 0.5) / ELEVATIONS);
    const flat = Math.sqrt(1 - up * up);
    // Every azimuth on this ring crosses the same amount of air.
    sunTransmittance(up, transmission);
    for (let j = 0; j < AZIMUTHS; j++) {
      const a = ((j + 0.5) / AZIMUTHS) * Math.PI * 2;
      out.add(skyRadiance(direction.set(Math.cos(a) * flat, up, Math.sin(a) * flat), sun, sample, transmission));
    }
  }
  return out.multiplyScalar(Math.PI / (ELEVATIONS * AZIMUTHS));
}

/** Sky just above the horizon in a direction, which is changed: what distant haze converges to. */
export function horizonColor(direction: Vector3, sun: Vector3, out: Color): Color {
  direction.y = 0;
  direction.normalize().y = 0.03;
  direction.normalize();
  return skyRadiance(direction, sun, out, sunTransmittance(direction.y, out));
}
