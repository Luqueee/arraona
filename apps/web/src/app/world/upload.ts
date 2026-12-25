import { BufferAttribute, BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute } from "three";
import { AttributeType } from "three/src/renderers/common/Constants.js";
import type { WebGLRenderer } from "three";
import type { Chunked } from "@arraona/engine";

/** Bytes per call: small enough for the time limit to be checked often. */
const SLICE = 1 << 18;

type GpuBuffer = BufferAttribute | InterleavedBuffer;

// Three r187 has no initAttribute equivalent of initTexture. Use the renderer's
// own cache so that drawing the geometry later reuses the prepared buffers.
interface AttributeCache {
  backend: {
    device: GPUDevice;
    get(attribute: GpuBuffer): { buffer?: GPUBuffer };
  };
  update(buffer: GpuBuffer, type: AttributeType): void;
  delete(buffer: GpuBuffer): void;
}

/** Stage uploads before revealing a complete cell. */
export class Uploader {
  private readonly cache: AttributeCache;
  private readonly pending: Generator<number, void>[] = [];

  constructor(renderer: WebGLRenderer) {
    this.cache = (renderer as unknown as { _attributes: AttributeCache })._attributes;
  }

  get busy() {
    return this.pending.length > 0;
  }

  /** Calls `ready` with the geometry once all of it is on the GPU. Returns what gives it up before that. */
  add({ attributes, index }: Chunked, ready: (geometry: BufferGeometry) => void): () => void {
    const geometry = new BufferGeometry();
    return this.stage(geometry, attributes, index, ready);
  }

  private stage(
    geometry: BufferGeometry,
    attributes: Chunked["attributes"],
    indices: Uint32Array,
    ready: (geometry: BufferGeometry) => void,
  ) {
    const cache = this.cache!;
    const buffers = new Set<GpuBuffer>();
    function* upload() {
      yield* packColors(geometry, attributes);
      for (const { name, array, size, normalized } of attributes) {
        if (!geometry.hasAttribute(name)) geometry.setAttribute(name, new BufferAttribute(array, size, normalized));
      }
      geometry.setIndex(new BufferAttribute(indices, 1));
      for (const attr of Object.values(geometry.attributes)) {
        const buffer = attr instanceof InterleavedBufferAttribute ? attr.data : attr;
        if (buffers.has(buffer)) continue;
        buffers.add(buffer);
        yield* stageBuffer(cache, buffer, AttributeType.VERTEX);
      }
      const index = geometry.index!;
      buffers.add(index);
      yield* stageBuffer(cache, index, AttributeType.INDEX);
      ready(geometry);
    }
    const job = upload();
    this.pending.push(job);
    return () => {
      const i = this.pending.indexOf(job);
      if (i !== -1) this.pending.splice(i, 1);
      geometry.dispose();
      // Before first draw Three has not registered its geometry dispose handler.
      for (const buffer of buffers) cache.delete(buffer);
      buffers.clear();
    };
  }

  private runPending(bytes: number, until: number) {
    let sent = 0;
    // Stop at slice boundaries even inside one large facade.
    while (this.pending.length && sent < bytes && performance.now() < until) {
      const job = this.pending[0]!;
      const step = job.next();
      if (!step.done) sent += step.value;
      else if (this.pending[0] === job) this.pending.shift();
    }
  }

  /** Works for about `milliseconds`, and sends at most `bytes`: the GPU process needs its time too. */
  run(milliseconds: number, bytes: number) {
    if (!this.busy) return;
    this.runPending(bytes, performance.now() + milliseconds);
  }
}

function* packColors(geometry: BufferGeometry, attributes: Chunked["attributes"]) {
  // Pack facade colours within the frame budget, not in the worker message handler.
  if (attributes.length <= 8) return;
  const colors = attributes.filter((a) => a.array instanceof Uint8Array && a.size === 4 && a.normalized);
  if (colors.length <= 1) return;
  const count = colors[0]!.array.length / 4;
  const packed = new Uint32Array(colors.length * count);
  const buffer = new InterleavedBuffer(new Uint8Array(packed.buffer), 4 * colors.length);
  for (const [slot, attr] of colors.entries()) {
    const words = new Uint32Array(attr.array.buffer, attr.array.byteOffset, count);
    for (let first = 0; first < count; first += SLICE / 4) {
      const end = Math.min(count, first + SLICE / 4);
      for (let i = first; i < end; i++) packed[i * colors.length + slot] = words[i]!;
      yield 0;
    }
    geometry.setAttribute(attr.name, new InterleavedBufferAttribute(buffer, 4, slot * 4, true));
  }
}

function needsDirectUpload(attribute: GpuBuffer, widen: boolean) {
  const source = attribute.array;
  const stride = attribute instanceof InterleavedBuffer ? attribute.stride : attribute.itemSize;
  const aligned = (stride * source.BYTES_PER_ELEMENT) % 4 === 0;
  const packed = attribute instanceof InterleavedBuffer || attribute.normalized || source.BYTES_PER_ELEMENT === 4;
  return source.byteLength <= SLICE || (!widen && (!aligned || !packed));
}

/** Register the native buffer in Three's cache before the first write, so cancellation
 * and normal geometry disposal have the same owner even halfway through an upload. */
function* stageBuffer(cache: AttributeCache, attribute: GpuBuffer, type: AttributeType) {
  const source = attribute.array;
  const widen =
    attribute instanceof BufferAttribute &&
    !attribute.normalized &&
    source instanceof Uint16Array &&
    type === AttributeType.VERTEX;
  if (needsDirectUpload(attribute, widen)) {
    cache.update(attribute, type);
    yield attribute.array.byteLength;
    return;
  }
  // Match r187's integer vertex format. Keep padding and unusual formats in Three.
  if (widen) {
    const wide = new Uint32Array(source.length);
    for (let i = 0; i < source.length; i += SLICE / 4) {
      wide.set(source.subarray(i, i + SLICE / 4), i);
      yield 0;
    }
    attribute.array = wide;
  }
  const { backend } = cache;
  const data = attribute.array;
  const usage = type === AttributeType.INDEX ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX;
  const buffer = backend.device.createBuffer({ size: data.byteLength, usage: usage | GPUBufferUsage.COPY_DST });
  backend.get(attribute).buffer = buffer;
  cache.update(attribute, type);
  for (let offset = 0; offset < data.byteLength; offset += SLICE) {
    const bytes = Math.min(SLICE, data.byteLength - offset);
    backend.device.queue.writeBuffer(buffer, offset, data.buffer, data.byteOffset + offset, bytes);
    yield bytes;
  }
}
