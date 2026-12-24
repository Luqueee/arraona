import type { PropsFile, StreetWay } from "@arraona/shared";
import { segmentDistance } from "./buildings/geom";
import type { OsmNode } from "./streets/sources/osm";

/** Free middle of a pedestrian street that service vehicles need. */
export function onLane(
  ways: readonly Pick<StreetWay, "path" | "highway">[],
  x: number,
  z: number,
  half: number,
): boolean {
  return ways.some((w) => {
    if (w.highway === "footway" || w.highway === "steps") return false;
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      if (segmentDistance(x, z, w.path[i]!, w.path[i + 1]!, w.path[i + 2]!, w.path[i + 3]!) < half) return true;
    }
    return false;
  });
}

export function terraceGrid(x: number, z: number, reach: number, [wx, wz]: [number, number]) {
  const SPACING = 3.1;
  const spots: { x: number; z: number; d: number }[] = [];
  // Rows follow the closest facade.
  const ax = wx === 0 && wz === 0 ? 1 : wx;
  const az = wx === 0 && wz === 0 ? 0 : wz;
  for (let i = -6; i <= 6; i++) {
    for (let j = -6; j <= 6; j++) {
      const px = x + (ax * i - az * j) * SPACING;
      const pz = z + (az * i + ax * j) * SPACING;
      const d = Math.hypot(px - x, pz - z);
      if (d <= reach) spots.push({ x: px, z: pz, d });
    }
  }
  spots.sort((a, b) => a.d - b.d);
  return { spots, ax, az };
}

// Estimated seats, not licence boundaries. The west shopfronts and the FGC lift
// bracket the two groups. Never carry this layout over to a relocated POI.
const north = 5484118062;
const south = 5484136626;
const anchors = [
  [north, 143.06, 46.8],
  [south, 141.92, 57.04],
  [13578203636, 153.28, 55.18],
] as const;

export function fitPasseigTerraces(
  nodes: ReadonlyMap<number, OsmNode>,
  items: PropsFile["items"],
  rebuildOccupancy: () => void,
  place: (seat: PropsFile["items"][number]) => PropsFile["items"][number] | undefined,
) {
  for (const [id, x, z] of anchors) {
    const node = nodes.get(id);
    if (!node || Math.hypot(node.x - x, node.z - z) > 1) return;
  }
  const heading = 1.475;
  const seats = [
    { x: 149.05, z: 46.8, variant: 4 },
    { x: 149.35, z: 43.7, variant: 4 },
    { x: 150.4, z: 57.35, variant: 0 },
    { x: 150.1, z: 60.45, variant: 0 },
    { x: 153.2, z: 60.75, variant: 0 },
  ];
  // Only replace the two clusters, including any overlapping square fallback.
  const slots: number[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const { type, x, z } = items[i]!;
    if (type !== "terrace_set" || !seats.some((s) => Math.hypot(s.x - x, s.z - z) < 2.85)) continue;
    slots.push(i);
    items.splice(i, 1);
  }
  rebuildOccupancy();
  let skipped = 0;
  for (const seat of seats) {
    const index = slots.pop();
    const placed = place({ type: "terrace_set", heading, ...seat });
    if (!placed) skipped++;
    else if (index === undefined) items.push(placed);
    else items.splice(index - skipped, 0, placed);
  }
}
