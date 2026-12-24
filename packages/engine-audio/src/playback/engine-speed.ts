export function setEngineSpeed(parameter: AudioParam | undefined, rpm: number, now: number) {
  if (!parameter) return;
  const target = Math.max(parameter.minValue, Math.min(parameter.maxValue, rpm));
  parameter.setTargetAtTime(target, now, 0.02);
}
