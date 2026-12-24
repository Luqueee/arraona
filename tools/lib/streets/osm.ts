import type { Ring } from "../../../app/game/contracts";
import type { Polygon } from "../buildings/geom";
import { ORIGIN, REACH, toLocal } from "../cell";
import { overpass } from "./fetch";
import { toEN } from "./utm";

type Tags = Record<string, string>;
interface LatLon {
  lat: number;
  lon: number;
}
interface Raw {
  type: "node" | "way" | "relation";
  id: number;
  tags?: Tags;
  lat: number;
  lon: number;
  nodes: number[];
  geometry: LatLon[];
  members: { type: string; role: string; geometry?: LatLon[] }[];
}

export interface OsmNode {
  id: number;
  tags: Tags;
  x: number;
  z: number;
}
export interface OsmWay {
  id: number;
  tags: Tags;
  nodes: number[];
  path: Ring;
}
export interface OsmArea extends Polygon {
  id: number;
  tags: Tags;
}
export interface Osm {
  nodes: Map<number, OsmNode>;
  highways: OsmWay[];
  areas: OsmArea[];
}

/**
 * Points that OpenStreetMap has on the wrong side of a retaining wall, moved to where the orthophoto and the LiDAR
 * show the street, EPSG:25831: the end of Carrer de l'Onyar, above Ronda de l'Ebre.
 */
const MOVED = new Map<number, [e: number, n: number]>([
  [1446381565, [426838, 4599994]],
  [1446381969, [426842, 4599987.5]],
]);

export async function loadOsm(path: string): Promise<Osm> {
  const { e, n } = ORIGIN;
  const body = (await overpass(path, [e - REACH, n - REACH, e + REACH, n + REACH])) as { elements: Raw[] };
  const osm: Osm = { nodes: new Map(), highways: [], areas: [] };
  for (const el of body.elements) {
    if (!el.tags) continue;
    const { id, tags } = el;
    if (el.type === "node") {
      const [x, z] = toLocal(...toEN(el.lat, el.lon));
      osm.nodes.set(id, { id, tags, x, z });
      continue;
    }
    if (el.type === "relation") {
      if (tags.type !== "multipolygon") continue;
      const rings = (role: string) =>
        el.members.flatMap((m) => (m.role === role && m.geometry && closed(m.geometry) ? [ringOf(m.geometry)] : []));
      for (const ring of rings("outer")) osm.areas.push({ id, tags, ring, holes: rings("inner") });
      continue;
    }
    const area = closed(el.geometry) && (tags.area === "yes" || !tags.highway);
    if (area) osm.areas.push({ id, tags, ring: ringOf(el.geometry), holes: [] });
    else if (tags.highway) {
      const path = el.nodes.flatMap((node, i) =>
        toLocal(...(MOVED.get(node) ?? toEN(el.geometry[i]!.lat, el.geometry[i]!.lon))),
      );
      osm.highways.push({ id, tags, nodes: el.nodes, path });
    }
  }
  return osm;
}

function closed(g: LatLon[]): boolean {
  const a = g[0];
  const b = g[g.length - 1];
  return g.length > 3 && a !== undefined && b !== undefined && a.lat === b.lat && a.lon === b.lon;
}

const project = (g: LatLon[]): Ring => g.flatMap((p) => toLocal(...toEN(p.lat, p.lon)));
const ringOf = (g: LatLon[]): Ring => project(g.slice(0, -1));
