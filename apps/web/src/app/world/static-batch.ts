import { DataTexture, FloatType, RedIntegerFormat, RGBAFormat, UnsignedIntType } from "three";

// Three r187 keys the WebGPU batch shader by the matrix texture UUID. All cell
// vertices are already in place, so every draw uses transform zero in both frames.
class BatchTexture extends DataTexture {
  users = 0;

  retain() {
    this.users++;
    return this;
  }

  override dispose() {
    // BatchedMesh releases its current, previous and index slots separately.
    if (--this.users === 0) super.dispose();
  }
}

const identity = new BatchTexture(
  new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  4,
  1,
  RGBAFormat,
  FloatType,
);
identity.needsUpdate = true;

// A compiled batch also captures its index lookup. Keep a single immutable
// lookup for the shared program; larger batches retain their own unique key.
const SIDE = 256;
let lookup: BatchTexture | undefined;

export function bindStaticBatch(batch: {
  _matricesTexture: DataTexture;
  _previousMatricesTexture: DataTexture | null;
  _indirectTexture: DataTexture;
  _multiDrawStarts: Int32Array;
}) {
  if (batch._multiDrawStarts.length > SIDE * SIDE) {
    (batch._matricesTexture.image.data as unknown as Float32Array).set(identity.image.data as unknown as Float32Array);
    batch._matricesTexture.needsUpdate = batch._indirectTexture.needsUpdate = true;
    return;
  }
  if (!lookup) {
    lookup = new BatchTexture(new Uint32Array(SIDE * SIDE), SIDE, SIDE, RedIntegerFormat, UnsignedIntType);
    lookup.needsUpdate = true;
  }
  batch._matricesTexture = identity.retain();
  batch._previousMatricesTexture = identity.retain();
  batch._indirectTexture = lookup.retain();
}
