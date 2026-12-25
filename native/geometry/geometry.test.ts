import { afterEach, expect, test } from "bun:test";
import { groupGeometry } from "../../packages/engine/src/geometry/groups";
import { loadGeometryWasm, recoverGeometry } from "../../packages/engine/src/geometry/wasm";
import { geometryProcessor } from "../../apps/web/src/shared/world/worker-geometry";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

for (const variant of ["scalar", "simd"] as const) {
  test(`${variant} matches TypeScript for empty and multi-group geometry`, async () => {
    const requests: string[] = [];
    globalThis.fetch = async (input) => {
      const path = new URL(String(input), "http://localhost").pathname;
      requests.push(path);
      return new Response(await Bun.file(`public${path}`).arrayBuffer());
    };
    const process = await loadGeometryWasm(variant);
    const simdSupported = WebAssembly.validate(await Bun.file("public/geometry/simd.wasm").arrayBuffer());
    expect(requests[0]).toBe(`/geometry/${variant === "simd" && simdSupported ? "simd" : "scalar"}.wasm`);
    expect(process(new Float32Array(), new Uint32Array())).toEqual(
      groupGeometry(new Float32Array(), new Uint32Array()),
    );
    const positions = new Float32Array([-2.5, 1, 3, 4, -5, 6, 0, 2, -1]);
    const indices = new Uint32Array(900);
    for (let i = 0; i < indices.length; i++) indices[i] = i % 3;
    expect(process(positions, indices)).toEqual(groupGeometry(positions, indices));
    expect(() => process(positions, new Uint32Array([0, 1, 3]))).toThrow();
  });
}

test("failed SIMD loading falls back to scalar and failed scalar loading is reported", async () => {
  const requests: string[] = [];
  globalThis.fetch = async (input) => {
    const path = new URL(String(input), "http://localhost").pathname;
    requests.push(path);
    if (path.endsWith("simd.wasm")) return new Response(null, { status: 503 });
    return new Response(await Bun.file(`public${path}`).arrayBuffer());
  };
  const process = await loadGeometryWasm("simd");
  expect(process(new Float32Array(), new Uint32Array())).toEqual(groupGeometry(new Float32Array(), new Uint32Array()));
  expect(requests.at(-1)).toBe("/geometry/scalar.wasm");
  expect(process.variant).toBe("scalar");

  globalThis.fetch = async () => new Response(null, { status: 503 });
  await expect(loadGeometryWasm("scalar")).rejects.toThrow("HTTP 503");
});

test("worker retains the TypeScript fallback after WASM loading fails", async () => {
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw new Error("offline");
  };
  const process = await geometryProcessor("scalar");
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);
  expect(process(positions, indices)).toEqual(groupGeometry(positions, indices));
  expect(await geometryProcessor("scalar")).toBe(process);
  expect(requests).toBe(1);
});

test("WASM remains usable after memory growth and a subsequent small batch", async () => {
  globalThis.fetch = async (input) => {
    const path = new URL(String(input), "http://localhost").pathname;
    return new Response(await Bun.file(`public${path}`).arrayBuffer());
  };
  const process = await loadGeometryWasm("scalar");
  const positions = new Float32Array(300_000);
  const indices = new Uint32Array([0, 1, 2]);
  positions[3] = 4;
  positions[7] = 2;
  expect(process(positions, indices)).toEqual(groupGeometry(positions, indices));
  expect(process(positions.subarray(0, 9), indices)).toEqual(groupGeometry(positions.subarray(0, 9), indices));
});

test("recovers a failed WASM batch once without modifying input", () => {
  let calls = 0;
  const process = recoverGeometry(() => {
    calls++;
    throw new Error("wasm failed");
  });
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint32Array([0, 1, 2]);
  expect(process(positions, indices)).toEqual(groupGeometry(positions, indices));
  expect(process(positions, indices)).toEqual(groupGeometry(positions, indices));
  expect(calls).toBe(1);
  expect([...indices]).toEqual([0, 1, 2]);
});

test("ABI rejects unknown versions, truncated blocks and invalid indices", async () => {
  const { instance } = await WebAssembly.instantiate(await Bun.file("public/geometry/scalar.wasm").arrayBuffer());
  const { memory, geometry_alloc, geometry_free, geometry_process } = instance.exports as unknown as {
    memory: WebAssembly.Memory;
    geometry_alloc(n: number): number;
    geometry_free(p: number, n: number): void;
    geometry_process(p: number, n: number): number;
  };
  const bytes = 20 + 9 * 4 + 3 * 4 + 8 * 4;
  const pointer = geometry_alloc(bytes);
  try {
    const words = new Uint32Array(memory.buffer, pointer, bytes / 4);
    words.set([2, 9, 3, 256, 1]);
    expect(geometry_process(pointer, bytes)).toBe(-2);
    words[0] = 1;
    expect(geometry_process(pointer, bytes - 4)).toBe(-1);
    words.set([0, 1, 3], 14);
    expect(geometry_process(pointer, bytes)).toBe(-3);
  } finally {
    geometry_free(pointer, bytes);
  }
});
