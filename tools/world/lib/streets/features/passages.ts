import type { Ring } from "@arraona/shared";
import type { Polygon } from "../../buildings/geom";
import type { OsmWay } from "../sources/osm";
import { intersect, type Region, unionOf } from "../region";

/** A mapped road below a building. Tunnels are separate structures, not building passages. */
export function passageRoads(ways: OsmWay[], buildings: Polygon[]): Region {
  const ribbons: Polygon[] = [];
  for (const way of ways) {
    if (Number(way.tags.layer) >= 0 || !way.tags.layer || way.tags.tunnel === "yes") continue;
    // OSM rarely has widths for covered streets. Use its width if present, otherwise the normal clear lane width.
    const tagged = Number.parseFloat(way.tags.width ?? "");
    const width = tagged > 0 ? tagged : way.tags.oneway === "yes" ? 3.2 : 5.6;
    const r = width / 2;
    for (let i = 0; i + 3 < way.path.length; i += 2) {
      const [ax, az, bx, bz] = way.path.slice(i, i + 4) as [number, number, number, number];
      const length = Math.hypot(bx - ax, bz - az);
      if (!length) continue;
      const [ux, uz] = [(bx - ax) / length, (bz - az) / length];
      const ring: Ring = [
        ax - ux * r - uz * r,
        az - uz * r + ux * r,
        ax - ux * r + uz * r,
        az - uz * r - ux * r,
        bx + ux * r + uz * r,
        bz + uz * r - ux * r,
        bx + ux * r - uz * r,
        bz + uz * r + ux * r,
      ];
      ribbons.push({ ring, holes: [] });
    }
  }
  return ribbons.length ? intersect(unionOf(ribbons), unionOf(buildings)) : [];
}
