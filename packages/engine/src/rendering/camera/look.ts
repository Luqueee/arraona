export const smoothstep = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

/** Yaw is positive towards the left, so the signs match when looking inboard. */
export function lookDownLimit(yaw: number, [ahead, aside]: readonly [number, number], seatX: number) {
  const turn = Math.abs(yaw);
  if (yaw * seatX <= 0) return ahead + (aside - ahead) * smoothstep(turn / 1.2);
  const consolePitch = 1.05;
  return (
    ahead + (consolePitch - ahead) * smoothstep(turn / 0.65) - (consolePitch - aside) * smoothstep((turn - 0.85) / 0.9)
  );
}
