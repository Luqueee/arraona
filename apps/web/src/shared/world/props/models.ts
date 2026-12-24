export const TREES_URL = "/models/props_trees.glb";
export const FURNITURE_URL = import.meta.env?.VITE_FURNITURE_URL ?? "/models/props_furniture.glb";
/** What is left of the furniture when it breaks. */
export const PIECES_URL = import.meta.env?.VITE_PIECES_URL ?? "/models/props_pieces.glb";

export interface TreeModel {
  name: string;
  height: number;
  crown: number;
  card: number;
  cell: number;
}

/** What placing props needs to know about their models. */
export interface PropModels {
  trees: TreeModel[];
  /** Bounding radius around the point half way up, and height, by kind of furniture. */
  items: Record<string, { radius: number; height: number }>;
}

interface GltfHeader {
  nodes: { name: string; mesh: number; extras?: Omit<TreeModel, "name"> }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { min: number[]; max: number[] }[];
}

/** Reads the description at the start of a .glb and leaves the rest. */
async function readHeader(url: string): Promise<GltfHeader> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${url}: HTTP ${response.status}`);
  const reader = response.body.getReader();
  let data = new Uint8Array();
  let end = 20;
  for (;;) {
    if (data.length >= 20) end = 20 + new DataView(data.buffer).getUint32(12, true);
    if (data.length >= end && end > 20) break;
    const { done, value } = await reader.read();
    if (done) throw new Error(`${url}: truncated`);
    const joined = new Uint8Array(data.length + value.length);
    joined.set(data);
    joined.set(value, data.length);
    data = joined;
  }
  void reader.cancel();
  return JSON.parse(new TextDecoder().decode(data.subarray(20, end))) as GltfHeader;
}

export async function loadPropModels(): Promise<PropModels> {
  const [trees, furniture] = await Promise.all([readHeader(TREES_URL), readHeader(FURNITURE_URL)]);
  return describeModels(trees, furniture);
}

export function describeModels(trees: GltfHeader, furniture: GltfHeader): PropModels {
  const first = /_lod0$/;
  return {
    trees: trees.nodes
      .filter(({ name }) => first.test(name))
      .map(({ name, extras }) => ({ ...extras!, name: name.replace(first, "") })),
    items: Object.fromEntries(
      furniture.nodes
        .filter(({ name }) => first.test(name))
        .map(({ name, mesh }) => {
          const { min, max } = furniture.accessors[furniture.meshes[mesh]!.primitives[0]!.attributes.POSITION]!;
          const size = Math.hypot(max[0]! - min[0]!, max[1]! - min[1]!, max[2]! - min[2]!);
          return [name.replace(first, ""), { radius: size / 2 + 0.6, height: max[1]! }];
        }),
    ),
  };
}
