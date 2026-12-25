import type { Chunked } from "../world";

export const GEOMETRY_ABI_VERSION = 1;
export const TRIANGLES_PER_GROUP = 256;
export interface GeometryGroups {
  ranges: Uint32Array;
  boxes: Float32Array;
}

function validateGeometry(positions: Float32Array, indices: Uint32Array, trianglesPerGroup: number): void {
  if (
    positions.length % 3 ||
    indices.length % 3 ||
    !Number.isSafeInteger(trianglesPerGroup) ||
    trianglesPerGroup < 1 ||
    trianglesPerGroup > 0xffffffff
  )
    throw new Error("Invalid geometry length or group size");
  for (const value of positions) if (!Number.isFinite(value)) throw new Error("Non-finite geometry position");
  for (const index of indices) if (index >= positions.length / 3) throw new Error("Geometry index out of range");
}

/** Validates the complete batch before returning any geometry. */
export function groupGeometry(
  positions: Float32Array,
  indices: Uint32Array,
  trianglesPerGroup = TRIANGLES_PER_GROUP,
): GeometryGroups {
  validateGeometry(positions, indices, trianglesPerGroup);
  const size = trianglesPerGroup * 3;
  const count = Math.ceil(indices.length / size);
  const ranges = new Uint32Array(count * 2);
  const boxes = new Float32Array(count * 6);
  for (let group = 0; group < count; group++) {
    const first = group * size;
    const end = Math.min(first + size, indices.length);
    ranges[group * 2] = first;
    ranges[group * 2 + 1] = end - first;
    let x0 = Infinity,
      y0 = Infinity,
      z0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      z1 = -Infinity;
    for (let i = first; i < end; i++) {
      const at = indices[i]! * 3;
      const x = positions[at]!,
        y = positions[at + 1]!,
        z = positions[at + 2]!;
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      z0 = Math.min(z0, z);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
      z1 = Math.max(z1, z);
    }
    boxes.set([x0, y0, z0, x1, y1, z1], group * 6);
  }
  return { ranges, boxes };
}

export function geometryPositions(chunk: Chunked): Float32Array {
  const position = chunk.attributes.find((attribute) => attribute.name === "position");
  if (!position || position.size !== 3 || !(position.array instanceof Float32Array))
    throw new Error("Invalid geometry positions");
  return position.array;
}
