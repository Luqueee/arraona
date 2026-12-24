/** Numbers per vertex, as the GPU reads them. */
export interface Attribute {
  name: string;
  array: Float32Array | Int16Array | Uint16Array | Int8Array | Uint8Array;
  size: number;
  normalized: boolean;
}

/** Geometry of one material in pieces that are culled one by one. Plain data, so that a worker can make it. */
export interface Chunked {
  attributes: Attribute[];
  index: Uint32Array;
  /** First index and number of indices of each piece. */
  ranges: Uint32Array;
  /** x, y, z of the lowest and of the highest corner of each piece. */
  boxes: Float32Array;
}

/** Bounds of the vertices that some indices use, grown by `margin`. */
export function boxOf(positions: Float32Array, indices: Uint32Array, from: number, to: number, margin = 0): number[] {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  for (let i = from; i < to; i++) {
    const v = indices[i]! * 3;
    const x = positions[v]!;
    const y = positions[v + 1]!;
    const z = positions[v + 2]!;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  }
  return [x0 - margin, y0 - margin, z0 - margin, x1 + margin, y1 + margin, z1 + margin];
}

type Buffer = Float32Array | Int16Array;

/** Joins buffers of the same kind. */
function join<T extends Buffer>(arrays: T[]): T {
  const out = new (arrays[0]!.constructor as new (length: number) => T)(arrays.reduce((sum, a) => sum + a.length, 0));
  let at = 0;
  for (const array of arrays) {
    out.set(array as never, at);
    at += array.length;
  }
  return out;
}

/** Puts parts with the same attributes, positions first, into one set of buffers, a piece for each. */
export function chunk(
  parts: { attributes: { name: string; array: Buffer; size: number }[]; indices: Uint32Array }[],
): Chunked {
  const index = new Uint32Array(parts.reduce((sum, p) => sum + p.indices.length, 0));
  const ranges = new Uint32Array(parts.length * 2);
  const boxes = new Float32Array(parts.length * 6);
  let used = 0;
  let vertices = 0;
  parts.forEach(({ attributes, indices }, k) => {
    const positions = attributes[0]!.array as Float32Array;
    ranges[k * 2] = used;
    ranges[k * 2 + 1] = indices.length;
    boxes.set(boxOf(positions, indices, 0, indices.length), k * 6);
    for (let i = 0; i < indices.length; i++) index[used++] = indices[i]! + vertices;
    vertices += positions.length / 3;
  });
  return {
    attributes: parts[0]!.attributes.map(({ name, size }, a) => {
      const array = join(parts.map((p) => p.attributes[a]!.array));
      return { name, array, size, normalized: array instanceof Int16Array };
    }),
    index,
    ranges,
    boxes,
  };
}
