import { expect, test } from "bun:test";
import { inPolygon, signedArea } from "../../tools/world/lib/buildings/geom";
import { node, withoutCrumbs } from "../../tools/world/lib/streets/surfaces";
import { cutTo, splitSurfaces } from "../../tools/world/lib/streets/seams";

test("a snapped duplicate corner does not erase the ground at a cell border", () => {
  const [surface] = node([
    { kind: "court", material: "concrete", ring: [-500, 0, -500, 0, -500, 4, -498, 4, -498, 0], holes: [] },
    { kind: "sidewalk", material: "panot", ring: [-498, 0, -498, 2, -498, 4, -496, 4, -496, 0], holes: [] },
  ]);
  expect(surface).toBeDefined();
  expect(signedArea(surface!.ring)).toBeCloseTo(8);
  expect(inPolygon(surface!, -499.5, 2)).toBe(true);
  expect(withoutCrumbs(surface!)).toHaveLength(1);
});

test("a tiny tip crossing the border is collapsed before either cell cuts it", () => {
  const [surface] = splitSurfaces([
    { kind: "sidewalk", material: "panot", ring: [-502, -0.4, -502, 0.4, -499.8, 0], holes: [] },
  ]);
  const own = cutTo([surface!], { x0: -500, x1: 500, z0: -500, z1: 500 });
  const neighbour = cutTo([surface!], { x0: -1500, x1: -500, z0: -500, z1: 500 });
  expect(own.flatMap(withoutCrumbs)).toHaveLength(0);
  const border = neighbour.flatMap((s) =>
    s.ring.flatMap((v, i) => (i % 2 === 0 && v === -500 ? [s.ring[i + 1]!] : [])),
  );
  expect(new Set(border).size).toBeLessThanOrEqual(1);
});
