import type { PropsFile } from "@arraona/shared";
import { expect, test } from "bun:test";
import { fitPasseigTerraces, onLane } from "../../tools/world/lib/terraces";

test("clearance counts the corners of a rotated set but not footpaths", () => {
  const path = [0, 0, 0, 20];
  const margin = 3 + Math.SQRT2 * 1.25;
  expect(onLane([{ highway: "pedestrian", path }], 4, 10, margin)).toBe(true);
  expect(onLane([{ highway: "pedestrian", path }], 5, 10, margin)).toBe(false);
  expect(onLane([{ highway: "footway", path }], 1, 10, margin)).toBe(false);
});
const lift = { id: 13578203636, tags: { highway: "elevator" }, x: 153.28, z: 55.18 };
const nodes = [
  { id: 5484118062, tags: { amenity: "restaurant" }, x: 143, z: 46.8 },
  { id: 5484136626, tags: { amenity: "ice_cream" }, x: 142, z: 57 },
  lift,
];

type Item = PropsFile["items"][number];
const nearby: Item = { type: "terrace_set", x: 144.88, z: 64.05, heading: 1.582, variant: 0 };
const automatic = { ...nearby, x: 149.26, z: 46.8 };
const bench: Item = { ...automatic, type: "bench", x: 151.41, z: 42.91 };
function fit(points: typeof nodes, items: Item[], blocked = false) {
  fitPasseigTerraces(
    new Map(points.map((n) => [n.id, n])),
    items,
    () => {
      expect(items).toEqual([nearby, bench]);
    },
    (seat) => (blocked && seat.z < 45 ? undefined : seat),
  );
  return items;
}

test("missing or moved landmarks leave automatic placement alone", () => {
  expect(fit(nodes.slice(0, 2), [automatic])).toEqual([automatic]);
  expect(fit([...nodes, { ...lift, x: 156 }], [automatic])).toEqual([automatic]);
});

test("a blocked seat is not filled again by the square or a nearby shop", () => {
  const result = fit(nodes, [nearby, automatic, bench, { ...automatic, z: 43.7 }], true);
  expect(result).toHaveLength(6);
  expect(result[0]).toBe(nearby);
  expect(result[2]).toBe(bench);
  expect(result.filter((s) => s.variant === 4).map((s) => s.z)).toEqual([46.8]);
});

test("the two frontages leave the lift, tree pit and through route free", () => {
  const seats = fit(nodes, [nearby, bench]).slice(2);
  expect(seats.filter((s) => s.variant === 4)).toHaveLength(2);
  expect(seats.filter((s) => s.variant === 0)).toHaveLength(3);
  for (const [i, seat] of seats.entries()) {
    expect(161 - seat.x - Math.SQRT2 * 1.25).toBeGreaterThan(3);
    expect(Math.hypot(seat.x - lift.x, seat.z - lift.z)).toBeGreaterThan(1.42 + 1.2);
    expect(Math.hypot(seat.x - 149.74, seat.z - 65.04)).toBeGreaterThan(1.42 + 0.65);
    expect(seat.x - 1.42 - 144).toBeGreaterThan(1.2);
    for (const other of seats.slice(i + 1))
      expect(Math.hypot(seat.x - other.x, seat.z - other.z)).toBeGreaterThan(2.84);
  }
});
