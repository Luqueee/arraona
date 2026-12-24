import { expect, test } from "bun:test";
import {
  BufferGeometry,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  OrthographicCamera,
} from "three";
import { PropField } from "../../apps/web/src/app/world/props/field";
import type { Instances } from "../../apps/web/src/shared/world/props/placement";

function instances(xs: number[], z = -10): Instances {
  const matrices = new Float32Array(xs.length * 16);
  const chunks = new Float32Array(xs.length * 6);
  for (let i = 0; i < xs.length; i++) {
    matrices.set(new Matrix4().makeTranslation(xs[i]!, 0, z).elements, i * 16);
    chunks.set([xs[i]!, 0, z, 1, i, i + 1], i * 6);
  }
  return {
    matrices,
    chunks,
    count: xs.length,
    state: new Float32Array(xs.length * 2),
    tints: Float32Array.from(xs.flatMap((_, i) => [i + 1, 0.5, 0.25])),
    radius: new Float32Array(xs.length).fill(1),
    height: new Float32Array(xs.length).fill(1),
    props: new Uint16Array(xs.length),
  };
}

function setup(until = 100) {
  const group = new Group();
  const field = new PropField(group);
  const geometry = new BufferGeometry();
  const material = new MeshBasicMaterial();
  field.define("prop", [{ geometry, from: 0, until }], { lit: material, depth: null }, []);
  const camera = new OrthographicCamera(-5, 5, 5, -5, 0.1, 200);
  const update = (x = 0, z = 0) => {
    camera.position.set(x, 0, z);
    camera.updateMatrixWorld();
    field.update(camera, 1, 1);
  };
  const mesh = () => group.children[0] as InstancedMesh;
  const attribute = (name: string) => {
    const value = mesh().geometry.getAttribute(name);
    if (!(value instanceof InstancedBufferAttribute)) throw new Error(`Missing instance attribute: ${name}`);
    return value;
  };
  const attributes = () => [mesh().instanceMatrix, attribute("iState"), attribute("iTint")];
  const clear = () => attributes().forEach((attribute) => attribute.clearUpdateRanges());
  const dispose = () => {
    field.dispose();
    geometry.dispose();
    material.dispose();
  };
  return { field, update, mesh, attributes, clear, dispose, geometry, material };
}

test("camera motion keeps unchanged instance buffers and reorders visible sources", () => {
  const s = setup();
  const a = instances([-4]);
  const b = instances([4]);
  b.tints[0] = 0.3;
  s.field.add("prop", a);
  s.field.add("prop", b);
  s.update();
  s.clear();
  const versions = s.attributes().map((a) => a.version);
  s.update(0.1);
  expect(s.attributes().map((a) => a.version)).toEqual(versions);
  s.update(4);
  expect(s.mesh().count).toBe(1);
  expect(s.mesh().instanceMatrix.array[12]).toBe(4);
  expect(s.attributes()[2]!.array[0]).toBeCloseTo(0.3);
  s.clear();
  s.update(0);
  expect(s.mesh().count).toBe(2);
  expect(s.mesh().instanceMatrix.array[12]).toBe(-4);
  expect(s.mesh().instanceMatrix.array[28]).toBe(4);
  s.field.remove("prop", a);
  s.update();
  expect(s.mesh().count).toBe(1);
  expect(s.mesh().instanceMatrix.array[12]).toBe(4);
  expect(s.attributes()[2]!.array[0]).toBeCloseTo(0.3);
  s.dispose();
});

test("invalidation refreshes mutable matrices, tints, state and visibility", () => {
  const s = setup();
  const source = instances([0, 20]);
  s.field.add("prop", source);
  s.update();
  s.clear();
  source.matrices[12] = 2;
  source.tints[0] = 0.75;
  source.state[0] = 0.4;
  source.matrices[28] = 3;
  source.chunks[6] = 3;
  source.radius[1] = 2;
  source.height[1] = 2;
  s.field.invalidate("prop", "instances");
  s.update();
  expect(s.mesh().count).toBe(2);
  expect(s.mesh().instanceMatrix.array[12]).toBe(2);
  expect(s.mesh().instanceMatrix.array[28]).toBe(3);
  expect(s.attributes()[2]!.array[0]).toBe(0.75);
  expect(s.attributes()[1]!.array[1]).toBeCloseTo(0.4);
  s.field.remove("prop", source);
  s.update();
  expect(s.mesh().visible).toBe(false);
  s.dispose();
});

test("stationary lamp changes preserve unrelated buffers and cannot cancel a pending transform", () => {
  const s = setup();
  const lamp = instances([0]);
  s.field.add("prop", lamp);
  s.update();
  const versions = () => s.attributes().map((a) => a.version);
  const initial = versions();
  s.field.define("other", [{ geometry: s.geometry, from: 0, until: 100 }], { lit: s.material, depth: null }, []);
  s.field.add("other", instances([1]));
  s.update();
  expect(versions()).toEqual(initial);
  lamp.state[0] = 2;
  s.field.invalidate("prop", "visibility");
  s.update();
  expect(versions()).toEqual([initial[0]!, initial[1]! + 1, initial[2]!]);
  lamp.matrices[12] = 1;
  s.field.invalidate("prop", "instances");
  s.field.invalidate("prop", "visibility");
  s.update();
  expect(s.mesh().instanceMatrix.array[12]).toBe(1);
  s.dispose();
});

test("fade changes upload state without rewriting matrices or tint", () => {
  const s = setup(100);
  s.field.add("prop", instances([0], -95));
  s.update();
  s.clear();
  const before = s.attributes().map((a) => a.version);
  s.update(0, -1);
  const after = s.attributes().map((a) => a.version);
  expect(after[0]).toBe(before[0]);
  expect(after[1]).toBeGreaterThan(before[1]!);
  expect(after[2]).toBe(before[2]);
  s.dispose();
});

test("growth preserves identity and pending dirty ranges survive successive updates", () => {
  const s = setup();
  const source = instances(Array.from({ length: 20 }, (_, i) => i * 0.1));
  s.field.add("prop", source);
  s.update();
  expect(s.mesh().count).toBe(20);
  s.clear();
  const versions = s.attributes().map((a) => a.version);
  s.update(0.1);
  expect(s.attributes().map((a) => a.version)).toEqual(versions);
  source.state[0] = 1;
  s.field.invalidate("prop", "instances");
  s.update();
  const state = s.attributes()[1]!;
  expect(state.updateRanges).toContainEqual({ start: 0, count: 3 });
  source.state[38] = 1;
  s.update(0.2);
  expect(state.updateRanges).toContainEqual({ start: 0, count: 3 });
  expect(state.updateRanges).toContainEqual({ start: 57, count: 3 });
  s.dispose();
});
