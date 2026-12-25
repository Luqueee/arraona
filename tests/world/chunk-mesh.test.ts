import { expect, test } from "bun:test";
import {
  BufferGeometry,
  Frustum,
  Matrix4,
  MeshBasicMaterial,
  OrthographicCamera,
  PerspectiveCamera,
  Scene,
} from "three";
import { runtime } from "@arraona/shared";
import { ChunkMesh, chunkSettings } from "../../apps/web/src/app/world/chunk-mesh";

test("WebGPU batches select visible index ranges and restore hidden pieces for each view", () => {
  const previous = runtime.webgpu;
  runtime.webgpu = true;
  const geometry = new BufferGeometry();
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    geometry,
    {
      ranges: new Uint32Array([0, 3, 3, 6]),
      boxes: new Float32Array([-1, -1, -11, 1, 1, -9, 19, -1, -11, 21, 1, -9]),
    },
    { material, depth: material },
  );
  const scene = new Scene();
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  mesh.updateMatrixWorld(true);
  const batch = mesh as unknown as {
    _mergedDrawStarts: Int32Array;
    _mergedDrawCounts: Int32Array;
    _mergedDrawCount: number;
    _multiDrawBytesPerElement: number;
  };
  const draw = () => {
    mesh.onBeforeRender(null as never, scene, camera, geometry, material, null as never);
    return Array.from({ length: batch._mergedDrawCount }, (_, i) => [
      batch._mergedDrawStarts[i]! / batch._multiDrawBytesPerElement,
      batch._mergedDrawCounts[i],
    ]);
  };
  try {
    expect(draw()).toEqual([[0, 3]]);
    mesh.hidden.add(0);
    expect(draw()).toEqual([]);
    mesh.hidden.clear();
    camera.position.x = 20;
    camera.updateMatrixWorld();
    expect(draw()).toEqual([[3, 6]]);
  } finally {
    mesh.dispose();
    material.dispose();
    runtime.webgpu = previous;
  }
});

test("validated hierarchy preserves the same visible ranges as flat traversal", () => {
  const geometry = new BufferGeometry();
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    geometry,
    {
      ranges: new Uint32Array([0, 3, 3, 3]),
      boxes: new Float32Array([-1, -1, -11, 1, 1, -9, 19, -1, -11, 21, 1, -9]),
    },
    { material },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  mesh.updateMatrixWorld(true);
  const draws = mesh as unknown as {
    _multiDrawCount: number;
    _multiDrawStarts: Int32Array;
    _multiDrawCounts: Int32Array;
  };
  const render = () => {
    mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
    return [
      [...draws._multiDrawStarts.slice(0, draws._multiDrawCount)],
      [...draws._multiDrawCounts.slice(0, draws._multiDrawCount)],
    ];
  };
  try {
    const flat = render();
    mesh.setHierarchy([
      { bounds: [-1, -1, -11, 21, 1, -9], children: [1, 2], pieces: [] },
      { bounds: [-1, -1, -11, 1, 1, -9], children: [], pieces: [0] },
      { bounds: [19, -1, -11, 21, 1, -9], children: [], pieces: [1] },
    ]);
    expect(render()).toEqual(flat);
    camera.position.x = 20;
    camera.updateMatrixWorld();
    const hierarchical = render();
    mesh.setHierarchy([]);
    expect(render()).toEqual(hierarchical);
  } finally {
    mesh.dispose();
    material.dispose();
  }
});

test("render lists reject distant cells independently for the camera and the sun", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    new BufferGeometry(),
    {
      ranges: new Uint32Array([0, 3]),
      boxes: new Float32Array([-1, 0, -11, 1, 2, -9]),
    },
    { material, depth: material },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  const sun = new OrthographicCamera(-50, 50, 50, -50, 1, 100);
  const listed = (view: PerspectiveCamera | OrthographicCamera) => {
    view.updateMatrixWorld();
    const projection = new Matrix4().multiplyMatrices(view.projectionMatrix, view.matrixWorldInverse);
    return !mesh.frustumCulled || mesh.intersectsFrustum(new Frustum().setFromProjectionMatrix(projection));
  };
  try {
    for (const [x, visible, casts] of [
      [20, false, true],
      [1000, false, false],
      [0, true, true],
    ] as const) {
      mesh.position.x = x;
      mesh.updateMatrix();
      mesh.updateMatrixWorld(true);
      expect(listed(camera)).toBe(visible);
      expect(listed(sun)).toBe(casts);
    }
  } finally {
    mesh.dispose();
    material.dispose();
  }
});

test("offscreen chunks disappear and reappear in the camera and shadow passes", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    new BufferGeometry(),
    {
      ranges: new Uint32Array([0, 3]),
      boxes: new Float32Array([-1, -1, -11, 1, 1, -9]),
    },
    { material, depth: material },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  mesh.updateMatrixWorld();
  // Three's private draw count is the actual range list submitted to the renderer.
  const draws = mesh as unknown as { _multiDrawCount: number };
  const render = () =>
    mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
  const shadow = () =>
    mesh.onBeforeShadow(null as never, null as never, camera, camera, null as never, null as never, null as never);
  const previous = chunkSettings.shadowDistance;
  try {
    chunkSettings.shadowDistance = 100;
    render();
    expect(draws._multiDrawCount).toBe(1);
    shadow();
    expect(draws._multiDrawCount).toBe(1);
    mesh.position.x = 1000;
    mesh.updateMatrix();
    mesh.updateMatrixWorld(true);
    render();
    expect(draws._multiDrawCount).toBe(0);
    shadow();
    expect(draws._multiDrawCount).toBe(0);
    mesh.position.x = 0;
    mesh.updateMatrix();
    mesh.updateMatrixWorld(true);
    render();
    expect(draws._multiDrawCount).toBe(1);
    shadow();
    expect(draws._multiDrawCount).toBe(1);
  } finally {
    chunkSettings.shadowDistance = previous;
    mesh.dispose();
    material.dispose();
  }
});

test("distance limits exclude the boundary and keep visible chunks nearest first", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    new BufferGeometry(),
    {
      ranges: new Uint32Array([0, 3, 3, 3, 6, 3]),
      boxes: new Float32Array([-1, -1, -10, 1, 1, -9, -1, -1, -11, 1, 1, -10, -1, -1, -6, 1, 1, -5]),
    },
    { material, depth: material, drawn: 10, casts: 5 },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  mesh.updateMatrixWorld();
  const draws = mesh as unknown as { _multiDrawCount: number; _multiDrawStarts: Int32Array };
  try {
    mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
    expect([...draws._multiDrawStarts.slice(0, draws._multiDrawCount)]).toEqual([24, 0]);
    mesh.onBeforeShadow(null as never, null as never, camera, camera, null as never, null as never, null as never);
    expect(draws._multiDrawCount).toBe(0);
  } finally {
    mesh.dispose();
    material.dispose();
  }
});

test("colour ranges join only forward neighbours after distance sorting", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    new BufferGeometry(),
    {
      ranges: Uint32Array.of(0, 3, 3, 6, 9, 3, 12, 3),
      boxes: Float32Array.from([8, 9, 10, 5].flatMap((z) => [-1, 0, -z - 1, 1, 1, -z])),
    },
    { material },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  const draws = mesh as unknown as {
    _multiDrawCount: number;
    _multiDrawStarts: Int32Array;
    _multiDrawCounts: Int32Array;
  };
  const render = () => {
    mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
    return Array.from({ length: draws._multiDrawCount }, (_, i) => [
      draws._multiDrawStarts[i],
      draws._multiDrawCounts[i],
    ]);
  };
  try {
    expect(render()).toEqual([
      [48, 3],
      [0, 12],
    ]);
    mesh.hidden.add(1);
    expect(render()).toEqual([
      [48, 3],
      [0, 3],
      [36, 3],
    ]);
  } finally {
    mesh.dispose();
    material.dispose();
  }
});

test("fully visible groups preserve hidden gaps in colour and shadow passes and shadow distance cutoffs", () => {
  const material = new MeshBasicMaterial();
  const indices = Array.from({ length: 12 }, (_, i) => i);
  const mesh = new ChunkMesh(
    new BufferGeometry(),
    {
      ranges: Uint32Array.from(indices.flatMap((i) => [3 * i, 3])),
      boxes: Float32Array.from(indices.flatMap((i) => [-1, 0, -11 - i, 1, 1, -10 - i])),
    },
    { material, depth: material },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  mesh.updateMatrixWorld();
  const draws = mesh as unknown as {
    _multiDrawCount: number;
    _multiDrawStarts: Int32Array;
    _multiDrawCounts: Int32Array;
  };
  const shadow = (distance: number) => {
    chunkSettings.shadowDistance = distance;
    mesh.onBeforeShadow(null as never, null as never, camera, camera, null as never, null as never, null as never);
    return Array.from({ length: draws._multiDrawCount }, (_, i) => [
      draws._multiDrawStarts[i],
      draws._multiDrawCounts[i],
    ]);
  };
  const previous = chunkSettings.shadowDistance;
  try {
    expect(shadow(100)).toEqual([[0, 36]]);
    mesh.hidden.add(2);
    mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
    expect(draws._multiDrawCount).toBe(2);
    expect(Array.from(draws._multiDrawStarts.slice(0, 2))).toEqual([0, 36]);
    expect(Array.from(draws._multiDrawCounts.slice(0, 2))).toEqual([6, 27]);
    expect(shadow(100)).toEqual([
      [0, 6],
      [36, 27],
    ]);
    expect(shadow(15)).toEqual([
      [0, 6],
      [36, 6],
    ]);
    expect(shadow(10)).toEqual([]);
  } finally {
    chunkSettings.shadowDistance = previous;
    mesh.dispose();
    material.dispose();
  }
});

test("a group outside the view still casts into it through its tallest piece", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(
    new BufferGeometry(),
    {
      ranges: new Uint32Array([0, 3, 3, 3]),
      boxes: new Float32Array([8, 0, -11, 9, 8, -9, 12, 0, -11, 13, 1, -9]),
    },
    { material, depth: material },
  );
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  const sun = new OrthographicCamera(-100, 100, 100, -100, 1, 200);
  sun.position.set(40, 40, 0);
  sun.lookAt(0, 0, -10);
  sun.updateMatrixWorld();
  mesh.updateMatrixWorld();
  const draws = mesh as unknown as { _multiDrawCount: number };
  const previous = chunkSettings.shadowDistance;
  try {
    chunkSettings.shadowDistance = 100;
    mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
    expect(draws._multiDrawCount).toBe(0);
    mesh.onBeforeShadow(null as never, null as never, camera, sun, null as never, null as never, null as never);
    expect(draws._multiDrawCount).toBe(1);
    chunkSettings.shadowDistance = 9;
    mesh.onBeforeShadow(null as never, null as never, camera, sun, null as never, null as never, null as never);
    expect(draws._multiDrawCount).toBe(0);
    chunkSettings.shadowDistance = 100;
    mesh.hidden.add(0);
    mesh.onBeforeShadow(null as never, null as never, camera, sun, null as never, null as never, null as never);
    expect(draws._multiDrawCount).toBe(0);
  } finally {
    chunkSettings.shadowDistance = previous;
    mesh.dispose();
    material.dispose();
  }
});
