/** Bump stop and the end of the damper, N/m. */
const BUMP_STOP = 160_000;
const DROOP_STOP = 60_000;
const KNEE = 0.25;

interface Rates {
  rest: number;
  spring: number;
  bump: number;
  rebound: number;
}

/** Upward force on the body. Positive travel extends the spring. */
export function springForce(rates: Rates, drop: number, speed: number, travel: readonly [number, number]) {
  const limit = drop < 0 ? travel[0] : travel[1];
  // Compliant around ride height, reaching the nominal force at full travel.
  const stroke = Math.min(1, Math.abs(drop) / limit);
  const spring = rates.spring * drop * (0.85 + 0.15 * stroke * stroke);
  // Let the wheel rise over sharp edges without giving up rebound control afterwards.
  const fast = Math.max(0, Math.abs(speed) - KNEE);
  const damper = speed < 0 ? rates.bump * (speed + 0.78 * fast) : rates.rebound * (speed - 0.65 * fast);
  const compression = Math.max(0, -drop - travel[0]);
  // The rubber stop builds resistance through its first 20 mm rather than hitting at full stiffness.
  const stop = BUMP_STOP * compression * Math.min(1, compression / 0.02);
  return rates.rest - spring - damper + stop - DROOP_STOP * Math.max(0, drop - travel[1]);
}
