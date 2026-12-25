import { expect, test } from "bun:test";
import type { DataTexture } from "three";
import { buildLightMap } from "../../apps/web/src/shared/world/light-map";
import { GroundLighting } from "../../apps/web/src/app/world/ground/lighting";
import { addLightVisibility } from "../../apps/web/src/shared/world/light-visibility";

const size = 1026;
const pixel = (texture: DataTexture, x: number, z: number, channel: number) =>
  (texture.image.data as Uint8Array)[(z * size + x) * 2 + channel]!;
const column = (x: number) => Math.round(((x + 500) * 1024) / 1000 + 0.5);

test("lamp footprints cross cell borders, follow damage and preserve overlapping lights", () => {
  const lights = new GroundLighting();
  const items = [499, 488].map((x) => ({ type: "lamp_post" as const, x, z: 0, heading: 0, variant: 0 }));
  const west = lights.arrive("0_0", buildLightMap("0_0", { trees: [], items }, []));
  const east = lights.arrive("1_0", buildLightMap("1_0", { trees: [], items: [] }, []));
  const row = column(0);
  const before = pixel(east, 1, row, 0);
  expect(lights.lampAt("1_0", 500.5, 0)).toBeCloseTo(before / 255);
  lights.changed.clear();
  expect(before).toBeGreaterThan(0);
  expect(pixel(west, 1024, row, 0)).toBe(pixel(east, 0, row, 0));
  expect(pixel(west, 1025, row, 0)).toBe(before);
  lights.setDark("0_0", 0, true);
  const remaining = pixel(east, 1, row, 0);
  expect(remaining).toBeGreaterThan(0);
  expect(remaining).toBeLessThan(before);
  expect(lights.changed.has("1_0")).toBe(true);
  expect(lights.lampAt("1_0", 500.5, 0)).toBeCloseTo(remaining / 255);
  lights.setDark("0_0", 1, true);
  expect(pixel(east, 1, row, 0)).toBe(0);
  lights.setDark("0_0", 0, false);
  expect(pixel(east, 1, row, 0)).toBeGreaterThan(0);
  let disposed = false;
  west.addEventListener("dispose", () => {
    disposed = true;
  });
  lights.leave("0_0");
  expect(disposed).toBe(true);
  expect(lights.lampAt("1_0", 500.5, 0)).toBe(0);
  expect(pixel(east, 1, row, 0)).toBe(0);
  lights.dispose();
});

test("bridge visibility separates ground-level shops from bridge lamps", () => {
  const layer = {
    attributes: [
      { name: "position", array: new Float32Array([0, 0, 0, 0, 5, 0, 20, 0, 0]), size: 3, normalized: false },
    ],
    index: new Uint32Array(),
    ranges: new Uint32Array(),
    boxes: new Float32Array(),
  };
  const layers = new Map([["road", layer]]);
  addLightVisibility(layers, [{ at: (x) => (x === 0 ? 5 : -Infinity) }], () => 0);
  const visibility = layer.attributes[1]!;
  expect(visibility.name).toBe("lightVisibility");
  expect(visibility.size).toBe(2);
  expect(visibility.normalized).toBe(true);
  expect([...visibility.array]).toEqual([0, 255, 255, 0, 255, 255]);
});

test("shop footprints face outward and fade away from the opening", () => {
  const lights = new GroundLighting();
  const texture = lights.arrive(
    "0_0",
    buildLightMap("0_0", { trees: [], items: [] }, [{ x: 0, z: 0, nx: 0, nz: 1, width: 4 }]),
  );
  const center = column(0);
  expect(pixel(texture, center, column(2), 1)).toBeGreaterThan(pixel(texture, center, column(8), 1));
  expect(pixel(texture, center, column(-2), 1)).toBe(0);
  expect(pixel(texture, column(15), column(2), 1)).toBe(0);
  expect(pixel(texture, center, column(2), 0)).toBe(0);
  lights.dispose();
});
