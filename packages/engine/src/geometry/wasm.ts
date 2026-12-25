import { GEOMETRY_ABI_VERSION, TRIANGLES_PER_GROUP, groupGeometry, type GeometryGroups } from "./groups";

type GeometryExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory;
  geometry_alloc(length: number): number;
  geometry_free(pointer: number, length: number): void;
  geometry_process(pointer: number, length: number): number;
};

// A valid module containing an i8x16.splat instruction.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 10, 9, 1, 7, 0, 65, 0, 253, 15, 26, 11,
]);
export type GeometryVariant = "scalar" | "simd";
export type GeometryProcessor = {
  (positions: Float32Array, indices: Uint32Array): GeometryGroups;
  readonly variant?: GeometryVariant | "ts";
};

/** Loads only on explicit request; SIMD failures fall back to scalar. */
export async function loadGeometryWasm(preferred: GeometryVariant): Promise<GeometryProcessor> {
  const variants: GeometryVariant[] =
    preferred === "simd" && WebAssembly.validate(SIMD_PROBE) ? ["simd", "scalar"] : ["scalar"];
  let error: unknown;
  for (const variant of variants) {
    try {
      const response = await fetch(`/geometry/${variant}.wasm`);
      if (!response.ok) throw new Error(`Geometry ${variant}: HTTP ${response.status}`);
      const { instance } = await WebAssembly.instantiate(await response.arrayBuffer());
      const wasm = instance.exports as GeometryExports;
      if (
        !(wasm.memory instanceof WebAssembly.Memory) ||
        typeof wasm.geometry_alloc !== "function" ||
        typeof wasm.geometry_free !== "function" ||
        typeof wasm.geometry_process !== "function"
      )
        throw new Error("Invalid geometry module");
      const run: GeometryProcessor = (positions, indices) => process(wasm, positions, indices);
      return Object.assign(run, { variant });
    } catch (cause) {
      error = cause;
    }
  }
  throw error;
}

function process(wasm: GeometryExports, positions: Float32Array, indices: Uint32Array): GeometryGroups {
  const capacity = Math.ceil(indices.length / (TRIANGLES_PER_GROUP * 3));
  const words = 5 + positions.length + indices.length + capacity * 8;
  const bytes = words * 4;
  if (!Number.isSafeInteger(bytes) || bytes > 0xffffffff) throw new Error("Geometry batch too large");
  const pointer = wasm.geometry_alloc(bytes);
  if (!pointer) throw new Error("Geometry allocation failed");
  try {
    // Allocation may grow memory, so never retain views between calls.
    let u32 = new Uint32Array(wasm.memory.buffer, pointer, words);
    u32.set([GEOMETRY_ABI_VERSION, positions.length, indices.length, TRIANGLES_PER_GROUP, capacity]);
    new Float32Array(wasm.memory.buffer, pointer + 20, positions.length).set(positions);
    u32.set(indices, 5 + positions.length);
    const count = wasm.geometry_process(pointer, bytes);
    if (count < 0 || count !== capacity) throw new Error(`Geometry batch rejected: ${count}`);
    u32 = new Uint32Array(wasm.memory.buffer, pointer, words);
    const floats = new Float32Array(wasm.memory.buffer, pointer, words);
    const ranges = new Uint32Array(count * 2);
    const boxes = new Float32Array(count * 6);
    const offset = 5 + positions.length + indices.length;
    for (let i = 0; i < count; i++) {
      const start = offset + i * 8;
      ranges[i * 2] = u32[start]!;
      ranges[i * 2 + 1] = u32[start + 1]!;
      for (let k = 0; k < 6; k++) boxes[i * 6 + k] = floats[start + 2 + k]!;
    }
    return { ranges, boxes };
  } finally {
    wasm.geometry_free(pointer, bytes);
  }
}

/** Once WASM fails, repeat the current batch once and keep using the reference. */
export function recoverGeometry(wasm: GeometryProcessor): GeometryProcessor {
  let current = wasm;
  const run: GeometryProcessor = (positions, indices) => {
    try {
      return current(positions, indices);
    } catch (error) {
      if (current === groupGeometry) throw error;
      current = groupGeometry;
      return current(positions, indices);
    }
  };
  return Object.defineProperty(run, "variant", {
    get: () => current.variant ?? "ts",
  });
}
