/** Works out from the shape of a model alone which pieces of it can come off, crack or go dark. Car's frame, -z ahead. */

export type PartKind = "mirror" | "front_bumper" | "rear_bumper" | "bonnet";

type Triple = [number, number, number];

/** Triangles that hang together. */
export interface Island {
  mesh: number;
  /** Where its triangles start in the index of the mesh. */
  triangles: number[];
  /** Any one of its vertices. */
  vertex: number;
  min: Triple;
  max: Triple;
}

export interface LoosePart {
  kind: PartKind;
  islands: Island[];
  min: Triple;
  max: Triple;
}

export interface PartSource {
  position: Float32Array;
  index: ArrayLike<number>;
}

/** Vertices closer than this are the same point, metres. */
const WELD = 1e-4;
/** What lies this close around a part goes with it. */
const REACH = 0.02;

export function findIslands({ position, index }: PartSource, mesh: number): Island[] {
  const count = position.length / 3;
  const parent = new Int32Array(count);
  // Points on a grid of WELD, packed into one number each.
  const at = new Map<number, number>();
  for (let v = 0; v < count; v++) {
    const key =
      (Math.round(position[v * 3]! / WELD) + 65536) * 2 ** 34 +
      (Math.round(position[v * 3 + 1]! / WELD) + 65536) * 2 ** 17 +
      (Math.round(position[v * 3 + 2]! / WELD) + 65536);
    const same = at.get(key);
    if (same === undefined) at.set(key, v);
    parent[v] = same ?? v;
  }
  const root = (v: number) => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]!]!;
    return v;
  };
  for (let i = 0; i < index.length; i += 3) {
    const first = root(index[i]!);
    parent[root(index[i + 1]!)] = first;
    parent[root(index[i + 2]!)] = root(first);
  }
  const islands = new Map<number, Island>();
  for (let i = 0; i < index.length; i += 3) {
    const key = root(index[i]!);
    let island = islands.get(key);
    if (!island) {
      island = {
        mesh,
        triangles: [],
        vertex: index[i]!,
        min: [Infinity, Infinity, Infinity],
        max: [-Infinity, -Infinity, -Infinity],
      };
      islands.set(key, island);
    }
    island.triangles.push(i);
    for (let corner = i; corner < i + 3; corner++)
      for (let k = 0; k < 3; k++) {
        const value = position[index[corner]! * 3 + k]!;
        if (value < island.min[k]!) island.min[k] = value;
        if (value > island.max[k]!) island.max[k] = value;
      }
  }
  return [...islands.values()];
}

/** What a painted panel is, by its size and place; null for the ones that hold the car together. */
function kindOf({ min, max }: Island, width: number, length: number): PartKind | null {
  const across = max[0] - min[0];
  const high = max[1] - min[1];
  const long = max[2] - min[2];
  const side = Math.abs(min[0] + max[0]) / 2;
  // Door handles are as small and as far out, but flat.
  if (Math.max(across, high, long) < 0.35 && high > 0.08 && side > width / 2 - 0.15 && min[1] > 0.7) return "mirror";
  if (across < width * 0.65) return null;
  if (max[1] < 0.95 && min[1] < 0.4) {
    if (max[2] < -length / 2 + 0.75) return "front_bumper";
    if (min[2] > length / 2 - 0.75) return "rear_bumper";
  }
  return min[1] > 0.55 && min[2] < -length * 0.35 && max[2] < -0.3 ? "bonnet" : null;
}

/**
 * @param skins islands of the painted panels.
 * @param others everything else that may be fixed to one of them.
 */
export function findParts(
  skins: readonly Island[],
  others: readonly Island[],
  width: number,
  length: number,
): LoosePart[] {
  const parts: LoosePart[] = [];
  for (const skin of skins) {
    const kind = kindOf(skin, width, length);
    if (kind) parts.push({ kind, islands: [skin], min: [...skin.min], max: [...skin.max] });
  }
  for (const island of [...skins, ...others]) {
    const host = parts.find(
      ({ islands, min, max }) =>
        islands[0] !== island && island.min.every((v, k) => v > min[k]! - REACH && island.max[k]! < max[k]! + REACH),
    );
    if (host && !parts.some(({ islands }) => islands[0] === island)) host.islands.push(island);
  }
  return parts;
}
