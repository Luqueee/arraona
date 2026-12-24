import { describe, expect, test } from "bun:test";
import { areaOf, polygonsOf } from "../../tools/world/lib/streets/region";
import { passageRoads } from "../../tools/world/lib/streets/features/passages";
import type { OsmWay } from "../../tools/world/lib/streets/sources/osm";

const building = { ring: [-3, -3, -3, 3, 3, 3, 3, -3], holes: [] };
const road = (tags: Record<string, string>, path = [-10, 0, 10, 0]): OsmWay => ({ id: 1, nodes: [1, 2], path, tags });

describe("building passages", () => {
  test("opens only the road's intersection with the building", () => {
    const area = passageRoads([road({ highway: "residential", layer: "-1", oneway: "yes", width: "4" })], [building]);
    expect(areaOf(area)).toBeCloseTo(24, 1);
    expect(polygonsOf(area)).toHaveLength(1);
  });

  test("does not turn ordinary roads or tunnels into building passages", () => {
    const area = passageRoads(
      [
        road({ highway: "residential" }),
        road({ highway: "tertiary", layer: "-1", tunnel: "yes" }),
        road({ highway: "residential", layer: "0" }),
      ],
      [building],
    );
    expect(area).toHaveLength(0);
  });
});
