import type { Chunked } from "@arraona/engine";
import {
  type CellId,
  type GraphicsAuxFile,
  type GraphicsMesh,
  type GraphicsNode,
  graphicsFingerprint,
  validGraphicsHierarchy,
} from "@arraona/shared";

/** Optional data is never required for cell loading. */
export async function loadGraphicsAux(id: CellId, signal: AbortSignal): Promise<GraphicsAuxFile | null> {
  try {
    const response = await fetch(`/world/cells/${id}/graphics-aux.json`, { signal });
    if (!response.ok) return null;
    const file = (await response.json()) as GraphicsAuxFile;
    return file.version === 1 && file.cell === id && file.meshes && typeof file.meshes === "object" ? file : null;
  } catch {
    return null;
  }
}

/** Fingerprints snapshot the original buffers without delaying uploads or transferring their ownership. */
export function fingerprintMesh(mesh: Chunked): Promise<string[]> | null {
  const position = mesh.attributes.find((attribute) => attribute.name === "position");
  if (!position) return null;
  return Promise.all([position.array, mesh.index, mesh.ranges, mesh.boxes].map(graphicsFingerprint));
}

export function matchingHierarchy(
  mesh: GraphicsMesh | undefined,
  fingerprints: string[],
  boxes: Float32Array,
): GraphicsNode[] | null {
  if (
    !mesh ||
    !Array.isArray(mesh.fingerprints) ||
    mesh.fingerprints.length !== fingerprints.length ||
    !fingerprints.every((hash, i) => mesh.fingerprints[i] === hash) ||
    !validGraphicsHierarchy(mesh.nodes, boxes)
  )
    return null;
  return mesh.nodes;
}
