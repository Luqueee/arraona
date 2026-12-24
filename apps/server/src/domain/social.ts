export function challengeWinner(ids: readonly [string, string], distance: readonly [number, number]): string | null {
  return distance[0] === distance[1] ? null : ids[distance[0] > distance[1] ? 0 : 1];
}

export function movementDistance(position: readonly [number, number], x: number, z: number): number {
  return Math.hypot(x - position[0], z - position[1]);
}

export function withinRange(
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  range: number,
): boolean {
  return (a[0] - b[0]) ** 2 + (a[2] - b[2]) ** 2 <= range ** 2;
}
