import type { InstancedBufferAttribute, InstancedMesh } from "three";

export interface InstanceUploads {
  mesh: InstancedMesh;
  attributes: InstancedBufferAttribute[];
  dirty: number[];
  count: number;
}

export function flush(batches: InstanceUploads[]) {
  for (const batch of batches) {
    batch.mesh.count = batch.count;
    batch.mesh.visible = batch.count > 0;
    for (let i = 0; i < batch.attributes.length; i++) {
      const first = batch.dirty[i * 2]!;
      const last = batch.dirty[i * 2 + 1]!;
      if (last < first) continue;
      const attribute = batch.attributes[i]!;
      // Three clears ranges after upload; retain earlier updates until then.
      attribute.addUpdateRange(first * attribute.itemSize, (last - first + 1) * attribute.itemSize);
      attribute.needsUpdate = true;
    }
  }
}

export function mark(batch: InstanceUploads, attribute: number, slot: number): void {
  const at = attribute * 2;
  batch.dirty[at] = Math.min(batch.dirty[at]!, slot);
  batch.dirty[at + 1] = Math.max(batch.dirty[at + 1]!, slot);
}
