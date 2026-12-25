import { expect, test } from "bun:test";
import { BufferGeometry, type Camera, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera, Scene } from "three";
import { ChunkMesh, chunkSettings } from "../../apps/web/src/app/world/chunk-mesh";

/** The WebGPU shadow pass: an override material on the scene, drawn from the light while the player looks elsewhere. */
function castShadow(mesh: ChunkMesh, player: Camera, light: Camera) {
  const scene = new Scene();
  scene.overrideMaterial = new MeshBasicMaterial();
  chunkSettings.camera = player;
  try {
    mesh.onBeforeRender(null as never, scene, light, null as never, null as never, null as never);
  } finally {
    chunkSettings.camera = null;
    scene.overrideMaterial.dispose();
  }
}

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
    castShadow(mesh, camera, camera);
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
    castShadow(mesh, camera, sun);
    expect(draws._multiDrawCount).toBe(1);
    chunkSettings.shadowDistance = 9;
    castShadow(mesh, camera, sun);
    expect(draws._multiDrawCount).toBe(0);
    chunkSettings.shadowDistance = 100;
    mesh.hidden.add(0);
    castShadow(mesh, camera, sun);
    expect(draws._multiDrawCount).toBe(0);
  } finally {
    chunkSettings.shadowDistance = previous;
    mesh.dispose();
    material.dispose();
  }
});
