import { expect, test } from "bun:test";
import { Color } from "three";
import { placeProps } from "../../apps/web/src/shared/world/props/placement";

test("terrace variants retain their colors and impact indices across model batches", () => {
  const world = {
    streets: { surfaces: [], crossings: [], markings: [], ways: [], signals: [], parking: [] },
    props: {
      trees: [],
      items: [0, 1, 2, 3, 4].map((variant) => ({
        type: "terrace_set" as const,
        variant,
        x: variant * 2,
        z: 0,
        heading: 0,
      })),
    },
  };
  const models = {
    trees: [],
    items: { terrace_set: { height: 3, radius: 2 }, terrace_open: { height: 1, radius: 1 } },
  };
  const steps = placeProps(world, () => 0, models, 0, 0);
  let step = steps.next();
  while (!step.done) step = steps.next();
  const covered = step.value.get("terrace_set")!;
  const open = step.value.get("terrace_open")!;

  expect(covered.count).toBe(4);
  expect([...covered.props]).toEqual([0, 1, 2, 3]);
  expect([...covered.state].filter((_, i) => i % 2 === 1)).toEqual([0, 1, 2, 3]);
  for (const [i, hex] of ["#e6dcc6", "#8f2f2a", "#2f5145", "#d8d4cb"].entries()) {
    const color = new Color(hex);
    expect(covered.tints[i * 3]).toBeCloseTo(color.r);
    expect(covered.tints[i * 3 + 1]).toBeCloseTo(color.g);
    expect(covered.tints[i * 3 + 2]).toBeCloseTo(color.b);
  }
  expect(open.count).toBe(1);
  expect([...open.props]).toEqual([4]);
  expect(open.state[1]).toBe(4);
  expect(open.height[0]).toBe(1);
  expect(open.radius[0]).toBe(1);
});
