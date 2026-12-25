import {
  BufferAttribute,
  BufferGeometry,
  GLBufferAttribute,
  InterleavedBuffer,
  InterleavedBufferAttribute,
} from "three";
import { AttributeType } from "three/src/renderers/common/Constants.js";
import type { WebGLRenderer } from "three";
import type { Attribute, Chunked } from "@arraona/engine";

/** Bytes per call: small enough for the time limit to be checked often. */
const SLICE = 1 << 18;

type Data = Attribute["array"] | Uint32Array;

interface Job {
  data: Data;
  buffer: WebGLBuffer;
  sent: number;
  done: () => void;
}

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

/** Stage uploads before revealing a complete cell in either renderer. */
export class Uploader {
  private readonly jobs: Job[] = [];

  private readonly gl?: WebGL2RenderingContext;
  private readonly cache?: AttributeCache;
  private readonly pending: Generator<number, void>[] = [];

  constructor(renderer: WebGLRenderer) {
    if ("isWebGPURenderer" in renderer)
      this.cache = (renderer as unknown as { _attributes: AttributeCache })._attributes;
    else this.gl = renderer.getContext() as WebGL2RenderingContext;
  }

  get busy() {
    return this.jobs.length > 0 || this.pending.length > 0;
  }

  /** Calls `ready` with the geometry once all of it is on the GPU. Returns what gives it up before that. */
  add({ attributes, index }: Chunked, ready: (geometry: BufferGeometry) => void): () => void {
    const { gl } = this;
    const geometry = new BufferGeometry();
    if (!gl) {
      geometry.userData.webgpu = true;
      return this.stage(geometry, attributes, index, ready);
    }
    const buffers: WebGLBuffer[] = [];
    let left = attributes.length + 1;
    const send = (data: Data) => {
      const buffer = gl.createBuffer();
      if (data === index) claimForIndices(gl, buffer);
      buffers.push(buffer);
      const done = () => {
        if (--left === 0) ready(geometry);
      };
      this.jobs.push({ data, buffer, sent: 0, done });
      return buffer;
    };
    const attribute = (data: Data, type: number, size: number) =>
      // The renderer takes these anywhere; the types of three only know the usual ones.
      new GLBufferAttribute(
        send(data),
        type,
        size,
        data.BYTES_PER_ELEMENT as 1 | 2 | 4,
        data.length / size,
      ) as unknown as BufferAttribute;
    for (const { name, array, size, normalized } of attributes) {
      geometry.setAttribute(name, attribute(array, typeOf(gl, array), size));
      geometry.getAttribute(name).normalized = normalized;
    }
    geometry.setIndex(attribute(index, gl.UNSIGNED_INT, 1));
    return () => {
      for (let i = this.jobs.length - 1; i >= 0; i--)
        if (buffers.includes(this.jobs[i]!.buffer)) this.jobs.splice(i, 1);
      if (left > 0) for (const buffer of buffers) gl.deleteBuffer(buffer);
    };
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
    const { gl, jobs } = this;
    if (!this.busy) return;
    const until = performance.now() + milliseconds;
    let sent = 0;
    if (!gl) {
      this.runPending(bytes, until);
      return;
    }
    let bound: WebGLBuffer | undefined;
    while (jobs.length > 0 && sent < bytes) {
      const job = jobs[0]!;
      const { data } = job;
      // Slices of a large buffer stay bound until the next job.
      if (bound !== job.buffer) gl.bindBuffer(gl.COPY_WRITE_BUFFER, (bound = job.buffer));
      if (job.sent === 0) gl.bufferData(gl.COPY_WRITE_BUFFER, data.byteLength, gl.STATIC_DRAW);
      const count = Math.min(data.length - job.sent, SLICE / data.BYTES_PER_ELEMENT);
      gl.bufferSubData(gl.COPY_WRITE_BUFFER, job.sent * data.BYTES_PER_ELEMENT, data, job.sent, count);
      job.sent += count;
      sent += count * data.BYTES_PER_ELEMENT;
      if (job.sent === data.length) {
        jobs.shift();
        job.done();
      }
      if (performance.now() > until) break;
    }
    gl.bindBuffer(gl.COPY_WRITE_BUFFER, null);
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

/** A buffer holds either indices or anything else for good, and its first binding decides which. */
function claimForIndices(gl: WebGL2RenderingContext, buffer: WebGLBuffer) {
  // The binding belongs to the vertex array in use, which must not change.
  const inUse = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null;
  gl.bindVertexArray(null);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffer);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  gl.bindVertexArray(inUse);
}

function typeOf(gl: WebGL2RenderingContext, array: Data): number {
  if (array instanceof Float32Array) return gl.FLOAT;
  if (array instanceof Int16Array) return gl.SHORT;
  if (array instanceof Uint16Array) return gl.UNSIGNED_SHORT;
  if (array instanceof Int8Array) return gl.BYTE;
  return gl.UNSIGNED_BYTE;
}
