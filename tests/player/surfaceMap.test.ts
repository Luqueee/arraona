import { expect, test } from "bun:test";
import { rasterSurfaces, SurfaceMap } from "../../app/game/player/surfaceMap";

test("paving material alone cannot lead a pedestrian into a road or a courtyard", () => {
  const map = new SurfaceMap();
  map.set(
    0,
    0,
    rasterSurfaces([
      { kind: "sidewalk", material: "stone", ring: [0, 0, 10, 0, 10, 10, 0, 10], holes: [[2, 2, 4, 2, 4, 4, 2, 4]] },
      { kind: "court", material: "stone", ring: [2, 2, 4, 2, 4, 4, 2, 4], holes: [] },
      { kind: "road", material: "stone", ring: [-5, 0, 0, 0, 0, 10, -5, 10], holes: [] },
    ]),
  );
  expect(map.walkable(1, 3)).toBe(true);
  expect(map.walkable(3, 3)).toBe(false);
  expect(map.walkable(-1, 3)).toBe(false);
  expect(map.at(1, 3)).toBe(map.at(-1, 3));
  expect(map.at(1, 3).grip).toBeLessThan(map.at(20, 3).grip);
});

test("asphalt plazas stay walkable only as long as their cell is loaded", () => {
  const map = new SurfaceMap();
  const plaza = rasterSurfaces([
    { kind: "pedestrian", material: "asphalt", ring: [490, 0, 500, 0, 500, 10, 490, 10], holes: [] },
  ]);
  map.set(-1000, -1000, plaza);
  expect(map.walkable(-500.25, -995)).toBe(true);
  expect(map.walkable(-500, -995)).toBe(false);
  expect(map.at(-500.25, -995)).toBe(map.at(-500, -995));
  map.set(-1000, -1000, null);
  expect(map.walkable(-500.25, -995)).toBe(false);
});
