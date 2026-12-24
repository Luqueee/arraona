import type { Ring } from "@arraona/shared";
import { overpass } from "../streets/sources/fetch";
import { toEN } from "../streets/sources/utm";
import { CELL_CACHE, REACH, toLocal, toUtm } from "../cell";

export interface OsmFeature {
  tags: Record<string, string>;
  /** Flat local [x, z, ...]; closed ways do not repeat their first point. A node has one point. */
  path: Ring;
  closed: boolean;
}

interface OsmElement {
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  geometry?: { lat: number; lon: number }[];
}

export async function loadOsm(): Promise<OsmFeature[]> {
  const [w, s] = toUtm(-REACH, REACH);
  const [e, n] = toUtm(REACH, -REACH);
  const osm = (await overpass(`${CELL_CACHE}/osm.json`, [w, s, e, n])) as { elements: OsmElement[] };
  return osm.elements.flatMap((el): OsmFeature[] => {
    if (!el.tags) return [];
    const points = el.geometry ?? (el.lat !== undefined && el.lon !== undefined ? [{ lat: el.lat, lon: el.lon }] : []);
    if (points.length === 0) return [];
    const path: Ring = points.flatMap((g) => toLocal(...toEN(g.lat, g.lon)));
    const closed = path.length >= 8 && path[0] === path.at(-2) && path[1] === path.at(-1);
    return [{ tags: el.tags, path: closed ? path.slice(0, -2) : path, closed }];
  });
}

const STREETS: Record<string, true> = {
  primary: true,
  secondary: true,
  tertiary: true,
  residential: true,
  unclassified: true,
  living_street: true,
  pedestrian: true,
};

/** Squares, parks and streets that the cadastre registers as parcels although anyone can walk there. */
export function publicSpace(osm: OsmFeature[]): { areas: Ring[]; streets: Ring[] } {
  const areas: Ring[] = [];
  const streets: Ring[] = [];
  for (const { tags, path, closed } of osm) {
    if (tags.access === "private" || tags.access === "no") continue;
    const open =
      tags.place === "square" || tags.leisure === "park" || (tags.highway === "pedestrian" && tags.area === "yes");
    if (closed && open) areas.push(path);
    else if (STREETS[tags.highway ?? ""] && !tags.tunnel) streets.push(closed ? [...path, path[0]!, path[1]!] : path);
  }
  return { areas, streets };
}
