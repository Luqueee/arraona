import { expect, test } from "bun:test";
import { Tyre, tyreSpec, specOf } from "@arraona/vehicles";

test("Tyre forces oppose lateral slip and change sign under braking", () => {
  const tyre = new Tyre(tyreSpec(specOf("vallesa", null), 1));
  tyre.update(1 / 60, 3500, 1, 0.8, 14, 10, 2);
  expect(tyre.along).toBeGreaterThan(0);
  expect(tyre.across).toBeLessThan(0);
  tyre.reset();
  tyre.update(1 / 60, 3500, 1, 0.8, 6, 10, 0);
  expect(tyre.along).toBeLessThan(0);
  expect(tyre.across).toBeCloseTo(0);
});
