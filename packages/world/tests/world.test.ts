import { expect, test } from "bun:test";
import { packRing, eachPoint } from "@arraona/world";

test("Map outlines keep negative deltas and closure but omit coincident vertices", () => {
  const points: [number, number, boolean][] = [];
  eachPoint(packRing([2, -1, 2.01, -1, -3, 4, 0, 1, 2, -1]), (x, z, first) => points.push([x, z, first]));
  expect(points).toEqual([
    [2, -1, true],
    [-3, 4, false],
    [0, 1, false],
    [2, -1, false],
  ]);
});
