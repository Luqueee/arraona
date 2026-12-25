/** Finds the extent of a route line. */
export function routeBounds(line: Float32Array) {
  let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < line.length; i += 2) {
    minX = Math.min(minX, line[i]!);
    maxX = Math.max(maxX, line[i]!);
    minZ = Math.min(minZ, line[i + 1]!);
    maxZ = Math.max(maxZ, line[i + 1]!);
  }
  return { minX, minZ, maxX, maxZ };
}
