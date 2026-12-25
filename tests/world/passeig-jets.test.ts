import { expect, test } from "bun:test";
import { Group, InstancedMesh, Matrix4, PerspectiveCamera, Vector3 } from "three";
import { PasseigJets } from "../../apps/web/src/app/world/passeig-jets";

const ground = (x: number, z: number) => x * 0.02 - z * 0.01;

function batches(group: Group) {
  const [plates, water] = group.children;
  if (!(plates instanceof InstancedMesh) || !(water instanceof InstancedMesh))
    throw new Error("Missing fountain batches");
  return [plates, water] as const;
}

test("the three rows follow the Passeig slope with low central mist and tall outer streams", () => {
  const group = new Group();
  const jets = new PasseigJets(group, { value: 0 }, ground, { value: 0 });
  const [plates, water] = batches(group);
  const matrix = new Matrix4();
  const points = new Set<string>();
  expect(plates.count).toBe(72);
  expect(water.count).toBe(72);
  for (let i = 0; i < water.count; i++) {
    water.getMatrixAt(i, matrix);
    const point = new Vector3().setFromMatrixPosition(matrix);
    const { x, y, z } = point;
    points.add(`${x},${z}`);
    expect(y - ground(x, z)).toBeCloseTo(0.006, 4);
    const across = (x - 162.15) * 0.997685 - (z - 38.85) * 0.068;
    expect(across).toBeCloseTo(((i % 3) - 1) * 0.8, 3);
    expect(Math.hypot(x - 162.15, z - 38.85) ** 2 - across ** 2).toBeCloseTo(
      (((Math.floor(i / 3) + 0.5) * 28) / 24) ** 2,
      2,
    );
    expect(matrix.elements[5]).toBe(Math.abs(across) < 0.1 ? 1 : 2.5);
    plates.getMatrixAt(i, matrix);
    expect(new Vector3().setFromMatrixPosition(matrix)).toEqual(point);
  }
  expect(points.size).toBe(72);
  jets.dispose();
});

test("manual time jumps and cell reloads preserve outlets but never stale spray", () => {
  const group = new Group();
  const camera = new PerspectiveCamera();
  for (const hour of [12, 15, 20, 22]) {
    const jets = new PasseigJets(group, { value: 0 }, ground, { value: 1 });
    const [plates, water] = batches(group);
    camera.position.set(163, 3, 54);
    camera.updateMatrixWorld();
    jets.update(camera, hour);
    expect(water.visible).toBe(hour === 12 || hour === 20);
    for (const [time, active] of [
      [9.99, false],
      [10, true],
      [13.99, true],
      [14, false],
      [16.99, false],
      [17, true],
      [21.99, true],
      [22, false],
      [0, false],
      [12, true],
    ] as const) {
      jets.update(camera, time);
      expect(plates.visible).toBe(true);
      expect(water.visible).toBe(active);
    }
    camera.position.x += 200;
    camera.updateMatrixWorld();
    jets.update(camera, 12);
    expect(plates.visible || water.visible).toBe(false);
    let released = 0;
    for (const mesh of [plates, water]) {
      mesh.addEventListener("dispose", () => released++);
      mesh.geometry.addEventListener("dispose", () => released++);
      if (!Array.isArray(mesh.material)) mesh.material.addEventListener("dispose", () => released++);
    }
    jets.dispose();
    expect(released).toBe(6);
    expect(group.children).toHaveLength(0);
  }
});
