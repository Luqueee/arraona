import { DynamicDrawUsage, InstancedBufferAttribute, type BufferGeometry, type Frustum, type Vector3 } from "three";

/** Signed clearance of the centre from the nearest frustum plane. */
export function clearance(frustum: Frustum, centre: Vector3, limit: number) {
  let nearest = Infinity;
  for (let i = 0; i < 6; i++) {
    const distance = frustum.planes[i]!.distanceToPoint(centre);
    if (distance < -limit) return distance;
    nearest = Math.min(nearest, distance);
  }
  return nearest;
}

/** Bind compact tree position and height data without rebinding the instance matrix. */
export function treeAttribute(
  geometry: BufferGeometry,
  capacity: number,
  enabled: boolean,
  previous: Float32Array | null,
) {
  if (!enabled) return null;
  const attribute = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(DynamicDrawUsage);
  if (previous) attribute.array.set(previous);
  geometry.setAttribute("iTree", attribute);
  return attribute;
}

export function setTreeData(data: Float32Array | null, matrices: Float32Array, slot: number, at: number) {
  if (!data) return;
  data[slot * 3] = matrices[at + 12]!;
  data[slot * 3 + 1] = matrices[at + 14]!;
  data[slot * 3 + 2] = Math.hypot(matrices[at + 4]!, matrices[at + 5]!, matrices[at + 6]!);
}
