import { expect, test } from "bun:test";
import { Ray, Vector3 } from "three";
import type { BuildingPart } from "../../../app/game/contracts";
import { prepareCellPhysics } from "../../../app/game/player/physics/cellPhysics";
import { paintSight, SightMask } from "../../../app/game/traffic/raster";

// A covered street through a block, with a split front edge and a one-centimetre rounding difference at the exit.
const block: BuildingPart = {
  id: "block",
  ref: "block",
  use: "residential",
  year: 1985,
  floors: 3,
  y0: 0,
  y1: 10,
  roof: { kind: "flat", ridgeY: 10, axis: 0, color: "#999999" },
  ring: [-8, -5, -8, 5, 0, 5, 8, 5, 8, -5],
  holes: [],
  edges: Array.from({ length: 5 }, () => ({ k: "street", lo: 0 })),
  passages: [{ ring: [-2, -4.99, -2, 5, 2, 5, 2, -4.99], holes: [], ceiling: 3.2 }],
};

test("a car fits under the block; the lintel, side walls and ceiling still collide", () => {
  const prepare = prepareCellPhysics(
    "-1_-1",
    {
      buildings: { parts: [block] },
      props: { trees: [], items: [] },
      streets: { ways: [], surfaces: [], crossings: [], signals: [], markings: [], parking: [] },
    },
    { positions: new Float32Array(), indices: new Uint32Array() },
    () => 0,
  );
  let result = prepare.next();
  while (!result.done) result = prepare.next();
  const walls = result.value.tiles.flatMap(({ walls }) => (walls ? [walls] : []));
  function distance(origin: Vector3, direction: Vector3) {
    const ray = new Ray(origin, direction);
    const hit = new Vector3();
    let nearest = Infinity;
    for (const { positions, indices } of walls) {
      const point = (i: number) => new Vector3().fromArray(positions, indices[i]! * 3);
      for (let i = 0; i < indices.length; i += 3) {
        if (ray.intersectTriangle(point(i), point(i + 1), point(i + 2), false, hit))
          nearest = Math.min(nearest, hit.distanceTo(origin));
      }
    }
    return nearest;
  }
  const north = new Vector3(0, 0, -1);
  for (const x of [-1, 0, 1]) expect(distance(new Vector3(x, 1.6, 8), north)).toBe(Infinity);
  expect(distance(new Vector3(3, 1, 8), north)).toBeCloseTo(3);
  expect(distance(new Vector3(0, 4, 8), north)).toBeCloseTo(3);
  expect(distance(new Vector3(0, 1, 0), new Vector3(1, 0, 0))).toBeCloseTo(2);
  expect(distance(new Vector3(0, 1, 0), new Vector3(0, 1, 0))).toBeCloseTo(2.2);
});

test("traffic sees through the passage, not the rest of the block", () => {
  const mask = paintSight({ parts: [block] });
  const sight = new SightMask(() => mask);
  expect(sight.clear(0, 8, 0, -8)).toBe(true);
  expect(sight.clear(3, 8, 3, -8)).toBe(false);
});
