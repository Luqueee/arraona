import { expect, test } from "bun:test";
import { BufferGeometry, MeshBasicMaterial, OrthographicCamera, PerspectiveCamera } from "three";
import { ChunkMesh, chunkSettings } from "../../app/game/world/chunkMesh";

test("offscreen chunks disappear and reappear in the camera and shadow passes", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(new BufferGeometry(), {
    ranges: new Uint32Array([0, 3]), boxes: new Float32Array([-1, -1, -11, 1, 1, -9]),
  }, { material, depth: material });
  const camera = new PerspectiveCamera(60, 1, 1, 100);
  camera.updateMatrixWorld();
  mesh.updateMatrixWorld();
  // Three's private draw count is the actual range list submitted to the renderer.
  const draws = mesh as unknown as { _multiDrawCount: number };
  const render = () => mesh.onBeforeRender(null as never, null as never, camera, null as never, null as never, null as never);
  const shadow = () => mesh.onBeforeShadow(null as never, null as never, camera, camera, null as never, null as never, null as never);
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

test("a caster outside the view still casts into it", () => {
  const material = new MeshBasicMaterial();
  const mesh = new ChunkMesh(new BufferGeometry(), {
    ranges: new Uint32Array([0, 3]), boxes: new Float32Array([8, 0, -11, 9, 8, -9]),
  }, { material, depth: material });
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
  } finally {
    chunkSettings.shadowDistance = previous;
    mesh.dispose();
    material.dispose();
  }
});
