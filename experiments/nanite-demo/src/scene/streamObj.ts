import { BYTES_VEC3 } from '../constants.ts';
import { optimizeMeshBuffers } from '../meshPreprocessing/optimizeMeshBuffers.ts';
import { calculateBounds } from '../utils/calcBounds.ts';
import { ParsedMesh, splitVerticesWithAttributesIntoSeparateLists } from './objLoader.ts';

interface GeometryWasm extends WebAssembly.Exports {
  memory: WebAssembly.Memory;
  parser_new(scale: number): number;
  parser_free(parser: number): void;
  alloc(size: number): number;
  dealloc(ptr: number, size: number): void;
  parser_feed(parser: number, ptr: number, size: number, last: number): number;
  vertices_ptr(parser: number): number;
  vertices_len(parser: number): number;
  indices_ptr(parser: number): number;
  indices_len(parser: number): number;
}

/** Stream the neighborhood's triangulated, fully attributed OBJ into WASM. */
export async function loadStreamedObj(url: string, scale: number): Promise<ParsedMesh> {
  const [response, moduleResponse] = await Promise.all([fetch(url), fetch('geometry-wasm.wasm')]);
  if (!response.ok) throw new Error(`Could not download mesh file '${url}'`);
  if (!moduleResponse.ok) throw new Error('Could not download geometry WASM');
  const { instance } = await WebAssembly.instantiate(await moduleResponse.arrayBuffer());
  const wasm = instance.exports as GeometryWasm;
  const parser = wasm.parser_new(scale);
  const reader = response.body?.getReader();
  if (!reader) {
    wasm.parser_free(parser);
    throw new Error('Streaming mesh response is unavailable');
  }
  let vertices: Float32Array;
  let indices: Uint32Array;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const ptr = wasm.alloc(value.length);
      try {
        new Uint8Array(wasm.memory.buffer, ptr, value.length).set(value);
        if (!wasm.parser_feed(parser, ptr, value.length, 0)) throw new Error('Unsupported or invalid neighborhood OBJ');
      } finally {
        wasm.dealloc(ptr, value.length);
      }
    }
    const ptr = wasm.alloc(1);
    try {
      if (!wasm.parser_feed(parser, ptr, 0, 1)) throw new Error('Unsupported or invalid neighborhood OBJ');
    } finally {
      wasm.dealloc(ptr, 1);
    }
    vertices = new Float32Array(wasm.memory.buffer, wasm.vertices_ptr(parser), wasm.vertices_len(parser)).slice();
    indices = new Uint32Array(wasm.memory.buffer, wasm.indices_ptr(parser), wasm.indices_len(parser)).slice();
  } finally {
    reader.releaseLock();
    wasm.parser_free(parser);
  }
  const stride = 32;
  const [verticesNew, indicesNew] = await optimizeMeshBuffers(vertices, vertices.length / 8, stride, indices);
  const attributes = splitVerticesWithAttributesIntoSeparateLists(verticesNew);
  return {
    vertexCount: attributes.vertexCount,
    positions: attributes.positions,
    positionsStride: BYTES_VEC3,
    normals: attributes.normals,
    uv: attributes.uv,
    verticesAndAttributes: verticesNew,
    verticesAndAttributesStride: stride,
    indices: indicesNew,
    indicesCount: indicesNew.length,
    bounds: calculateBounds(attributes.positions),
  };
}
