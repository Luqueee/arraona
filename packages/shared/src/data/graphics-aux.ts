import type { CellId } from "./contracts";

/** Optional draw-only metadata. It never replaces collision or source geometry. */
export interface GraphicsNode {
  bounds: [number, number, number, number, number, number];
  children: number[];
  pieces: number[];
}

export interface GraphicsMesh {
  /** SHA-256 of position, index, range and bounds buffers, in that order. */
  fingerprints: string[];
  nodes: GraphicsNode[];
}

export interface GraphicsAuxFile {
  version: 1;
  cell: CellId;
  source: Record<"terrain.bin" | "streets.json" | "buildings.json", string>;
  meshes: Partial<Record<"facade" | "solid" | "rail" | "detail", GraphicsMesh>>;
}

export function graphicsFingerprint(bytes: ArrayBufferView): Promise<string> {
  return crypto.subtle
    .digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)
    .then((digest) => Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join(""));
}

/** Builds a balanced tree over the original draw pieces without changing their order or geometry. */
export function graphicsHierarchy(boxes: Float32Array): GraphicsNode[] {
  const nodes: GraphicsNode[] = [];
  const build = (first: number, end: number): number => {
    const bounds: GraphicsNode["bounds"] = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let piece = first; piece < end; piece++)
      for (let axis = 0; axis < 3; axis++) {
        bounds[axis] = Math.min(bounds[axis]!, boxes[piece * 6 + axis]!);
        bounds[axis + 3] = Math.max(bounds[axis + 3]!, boxes[piece * 6 + axis + 3]!);
      }
    const index = nodes.length;
    const node: GraphicsNode = { bounds, children: [], pieces: [] };
    nodes.push(node);
    if (end - first <= 4) node.pieces = Array.from({ length: end - first }, (_, i) => first + i);
    else {
      const middle = Math.floor((first + end) / 2);
      node.children = [build(first, middle), build(middle, end)];
    }
    return index;
  };
  if (boxes.length) build(0, boxes.length / 6);
  return nodes;
}

function validGraphicsNode(node: GraphicsNode | undefined): node is GraphicsNode {
  if (
    !node ||
    !Array.isArray(node.bounds) ||
    node.bounds.length !== 6 ||
    !node.bounds.every(Number.isFinite) ||
    !Array.isArray(node.children) ||
    !Array.isArray(node.pieces)
  )
    return false;
  for (let axis = 0; axis < 3; axis++) if (node.bounds[axis]! > node.bounds[axis + 3]!) return false;
  return true;
}

function validPiece(
  piece: number,
  boxes: Float32Array,
  pieces: Set<number>,
  contains: (bounds: ArrayLike<number>, offset: number) => boolean,
): boolean {
  if (
    !Number.isInteger(piece) ||
    piece < 0 ||
    piece >= boxes.length / 6 ||
    pieces.has(piece) ||
    !contains(boxes, piece * 6)
  )
    return false;
  pieces.add(piece);
  return true;
}

function validNodeIndex(index: number, nodes: GraphicsNode[], visited: Set<number>): boolean {
  return Number.isInteger(index) && index >= 0 && index < nodes.length && !visited.has(index);
}

/** Reject malformed trees, missing pieces and bounds that could incorrectly cull geometry. */
export function validGraphicsHierarchy(nodes: GraphicsNode[], boxes: Float32Array): boolean {
  if (!Array.isArray(nodes) || !nodes.length || boxes.length % 6) return false;
  const visited = new Set<number>();
  const pieces = new Set<number>();
  const visit = (index: number): boolean => {
    if (!validNodeIndex(index, nodes, visited)) return false;
    visited.add(index);
    const node = nodes[index];
    if (!validGraphicsNode(node)) return false;
    const contains = (bounds: ArrayLike<number>, offset: number) => {
      for (let axis = 0; axis < 3; axis++)
        if (node.bounds[axis]! > bounds[offset + axis]! || node.bounds[axis + 3]! < bounds[offset + axis + 3]!)
          return false;
      return true;
    };
    for (const piece of node.pieces) {
      if (!validPiece(piece, boxes, pieces, contains)) return false;
    }
    for (const child of node.children) {
      if (!visit(child) || !contains(nodes[child]!.bounds, 0)) return false;
    }
    return node.pieces.length > 0 || node.children.length > 0;
  };
  return visit(0) && visited.size === nodes.length && pieces.size === boxes.length / 6;
}
