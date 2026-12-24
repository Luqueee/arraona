import { describe, expect, test } from "bun:test";
import { parseKn5 } from "../../apps/web/src/entities/actors/vehicle/kn5/parse";
import { settings } from "../../apps/web/src/entities/actors/vehicle/kn5/settings";

test("rejects KN5 sidecar paths outside the mod and malformed overrides", () => {
  for (const lod of ["../car.kn5", "https://example.com/car.kn5", "foo%2Fcar.kn5", "a\\b.kn5", "test.glb"])
    expect(settings.safeParse({ lod }).success).toBe(false);
  for (const bad of [
    { eye: [0, 1] },
    { materials: { window: { roughness: 2 } } },
    { steering: "right" },
    { shadwo: "lod.kn5" },
  ])
    expect(settings.safeParse(bad).success).toBe(false);
  expect(
    settings.parse({ lod: "my car.kn5", materials: { window: { name: "glass" }, damage: null } }).materials?.window
      ?.name,
  ).toBe("glass");
});

class Writer {
  bytes: number[] = [];
  u8(value: number) {
    this.bytes.push(value);
    return this;
  }
  u16(value: number) {
    this.bytes.push(value & 255, value >>> 8);
    return this;
  }
  u32(value: number) {
    for (let i = 0; i < 4; i++) this.u8((value >>> (i * 8)) & 255);
    return this;
  }
  f32(value: number) {
    const data = new DataView(new ArrayBuffer(4));
    data.setFloat32(0, value, true);
    for (let i = 0; i < 4; i++) this.u8(data.getUint8(i));
    return this;
  }
  text(value: string) {
    const bytes = new TextEncoder().encode(value);
    this.u32(bytes.length);
    this.bytes.push(...bytes);
    return this;
  }
  matrix(x: number) {
    for (const n of [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]) this.f32(n);
    return this;
  }
  buffer() {
    return new Uint8Array(this.bytes).buffer;
  }
}

type FixtureOptions = {
  visible?: number;
  render?: number;
  index?: number;
  material?: number;
  kind?: number;
  parentActive?: number;
};

function fixtureValues(options: FixtureOptions) {
  return {
    visible: options.visible ?? 1,
    render: options.render ?? 1,
    index: options.index ?? 0,
    material: options.material ?? 0,
    kind: options.kind ?? 2,
    parentActive: options.parentActive ?? 1,
  };
}

function fixture(options: FixtureOptions = {}) {
  const { kind, visible, render, index, material, parentActive } = fixtureValues(options);
  const w = new Writer();
  for (const n of new TextEncoder().encode("sc6969")) w.u8(n);
  w.u32(6).u32(0).u32(1).u32(1).text("Body.DDS").u32(3).u8(1).u8(2).u8(3);
  w.u32(1).text("Body").text("shader").u8(0).u8(0).u32(0).u32(0).u32(1).text("txDiffuse").u32(0).text("BODY.DDS");
  w.u32(1).text("root").u32(1).u8(1).matrix(2);
  w.u32(1).text("group").u32(1).u8(parentActive).matrix(3);
  w.u32(kind).text("mesh").u32(0).u8(1).u8(1).u8(visible).u8(0);
  if (kind === 3) w.u32(1).text("bone").matrix(0);
  w.u32(1);
  for (const n of [1, 2, 3, 0, 1, 0, 1.25, -0.5, 0, 0, 0]) w.f32(n);
  if (kind === 3) for (let i = 0; i < 8; i++) w.f32(0);
  w.u32(3).u16(index).u16(0).u16(0).u32(material).u32(0).u32(0).u32(0);
  if (kind === 2) w.u32(0).u32(0).u32(0).u32(0).u8(render);
  return w.buffer();
}

describe("KN5 parser", () => {
  test("preserves local geometry, raw UVs, textures, and composed transforms", () => {
    const result = parseKn5(fixture());
    expect([...result.textures.get("body.dds")!]).toEqual([1, 2, 3]);
    expect(result.materials).toEqual([{ name: "Body", shader: "shader", diffuse: "body.dds" }]);
    const node = result.nodes[2]!;
    expect(node.path).toBe("/root/group/mesh");
    expect(node.world.elements[12]).toBe(5);
    expect(node.active).toBe(true);
    expect([...node.mesh!.positions]).toEqual([1, 2, 3]);
    expect([...node.mesh!.normals]).toEqual([0, 1, 0]);
    expect([...node.mesh!.uv]).toEqual([1.25, -0.5]);
    expect([...node.mesh!.indices]).toEqual([0, 0, 0]);
  });
  test("handles skinned meshes and visibility flags", () => {
    expect(parseKn5(fixture({ kind: 3 })).nodes[2]!.mesh!.positions[2]).toBe(3);
    expect(parseKn5(fixture({ visible: 0 })).nodes[2]!.active).toBe(false);
    expect(parseKn5(fixture({ render: 0 })).nodes[2]!.active).toBe(false);
    expect(parseKn5(fixture({ parentActive: 0 })).nodes[2]!.active).toBe(false);
  });
  test("rejects truncated and malformed files", () => {
    const source = fixture();
    for (let end = 0; end < source.byteLength; end++) expect(() => parseKn5(source.slice(0, end))).toThrow();
    expect(() => parseKn5(fixture({ index: 1 }))).toThrow();
    expect(() => parseKn5(fixture({ material: 1 }))).toThrow();
    expect(() => parseKn5(fixture({ kind: 4 }))).toThrow();
    const trailing = new Uint8Array(source.byteLength + 1);
    trailing.set(new Uint8Array(source));
    expect(() => parseKn5(trailing.buffer)).toThrow();
  });
});
