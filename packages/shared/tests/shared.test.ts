import { expect, test } from "bun:test";
import { cellAt, cellCentre, HALF } from "@arraona/shared";

test("Negative cell boundaries belong to just one cell", () => {
  expect(cellAt(-HALF, HALF)).toBe("0_1");
  expect(cellAt(-HALF - 0.01, HALF - 0.01)).toBe("-1_0");
  const { x, z } = cellCentre("-3_2");
  expect(cellAt(x, z)).toBe("-3_2");
});
