import { expect, test } from "bun:test";
import { gateCrossing } from "@arraona/simulation";

test("A gate counts forward crossings inside its width, even between frames", () => {
  const gate = { x: 0, z: 0, heading: 0, width: 6 };
  const start = { x: 0, z: 3 },
    end = { x: 0, z: -1 };
  expect(gateCrossing(gate, start, end)).toBeCloseTo(0.75);
  expect(gateCrossing(gate, end, start)).toBe(-1);
  expect(gateCrossing(gate, start, { x: 20, z: -1 })).toBe(-1);
});
