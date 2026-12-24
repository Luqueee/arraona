import { type BufferAttribute, BufferGeometry, GLBufferAttribute } from "three";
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

/**
 * Sends geometry to the GPU a little per frame. The buffers belong to WebGL alone, so nothing of them stays in the
 * memory of the page; disposing of the geometry frees them.
 */
export class Uploader {
  private readonly jobs: Job[] = [];

  constructor(private readonly gl: WebGL2RenderingContext) {}

  get busy() {
    return this.jobs.length > 0;
  }

  /** Calls `ready` with the geometry once all of it is on the GPU. Returns what gives it up before that. */
  add({ attributes, index }: Chunked, ready: (geometry: BufferGeometry) => void): () => void {
    const { gl } = this;
    const geometry = new BufferGeometry();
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

  /** Works for about `milliseconds`, and sends at most `bytes`: the GPU process needs its time too. */
  run(milliseconds: number, bytes: number) {
    const { gl, jobs } = this;
    if (!jobs.length) return;
    const until = performance.now() + milliseconds;
    let sent = 0;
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
