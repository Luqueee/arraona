// What the city of Sabadell publishes about its streets: the posts of the traffic lights on its map, and the inventory of
// reserved bays. (c) Ajuntament de Sabadell.
import { existsSync } from "node:fs";
import { rename } from "node:fs/promises";
import { ORIGIN } from "../../../app/game/contracts";

type Box = [e0: number, n0: number, e1: number, n1: number];

export type ReserveKind =
  | "loading"
  | "disabled"
  | "blue"
  | "bus"
  | "motorbike"
  | "taxi"
  | "ambulance"
  | "driveway"
  | "dropoff"
  | "raised"
  | "cushion";

export interface Reserve {
  kind: ReserveKind;
  /** Map coordinates. */
  x: number;
  z: number;
  /** Bays across the kerb instead of along it. */
  angled: boolean;
  /** Metres along the kerb. */
  length: number;
  places: number;
}

export interface CityData {
  /** One per post, with the way its symbol points left out: it follows the map sheet, not the street. */
  lights: { x: number; z: number }[];
  busStops: { x: number; z: number }[];
  reserves: Reserve[];
}

interface Feature {
  geometry: { coordinates: number[][][] };
  properties: Record<string, string | number | null>;
}

const KINDS: Record<string, ReserveKind> = {
  "VR-CyD": "loading",
  "VR-Minus": "disabled",
  "VR-ZonaBlava": "blue",
  "VR-Bus": "bus",
  "VR-Moto": "motorbike",
  "VR-Taxi": "taxi",
  "VR-Ambulancia": "ambulance",
  "VR-Vado": "driveway",
};
/** Metres along the kerb for each place where the inventory does not say how long a bay is. */
const PLACE = { along: 5, across: 2.5 };
/** Strokes of one symbol lie this close together, metres. */
const SYMBOL = 0.7;

const round = (v: number): number => Math.round(v * 100) / 100;

async function features(layer: string, filter: string): Promise<Feature[]> {
  const url = new URL("https://planol.sabadell.cat/geoserver/geo.sbd/wms");
  url.search = new URLSearchParams({
    service: "WFS",
    version: "2.0.0",
    request: "GetFeature",
    typeNames: `geo.sbd:${layer}`,
    outputFormat: "application/json",
    srsName: "EPSG:25831",
    cql_filter: filter,
  }).toString();
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!response.ok) throw new Error(`${layer}: HTTP ${response.status}`);
  return ((await response.json()) as { features: Feature[] }).features;
}

function posts(strokes: Feature[]): { x: number; z: number }[] {
  const found: { x: number; z: number; n: number }[] = [];
  for (const { geometry } of strokes) {
    const points = geometry.coordinates.flat();
    const x = points.reduce((sum, p) => sum + p[0]!, 0) / points.length - ORIGIN.e;
    const z = ORIGIN.n - points.reduce((sum, p) => sum + p[1]!, 0) / points.length;
    const near = found.find((f) => Math.hypot(f.x - x, f.z - z) < SYMBOL);
    if (!near) found.push({ x, z, n: 1 });
    else {
      near.x += (x - near.x) / (near.n + 1);
      near.z += (z - near.z) / (near.n + 1);
      near.n++;
    }
  }
  return found.map(({ x, z }) => ({ x: round(x), z: round(z) }));
}

function reserveOf({ properties: p }: Feature): Reserve[] {
  const note = String(p.observacio ?? "");
  let kind = KINDS[String(p.codigo)];
  if (p.codigo === "VR-Otros") {
    if (/pas de vianants elevat/i.test(note)) kind = "raised";
    else if (/coix/i.test(note)) kind = "cushion";
    else if (/pet[oó] i adeu/i.test(note)) kind = "dropoff";
  }
  if (!kind || p.f_baja) return [];
  const angled = p.tipo === "Batería";
  const places = Math.max(1, Number(p.numplazas ?? 1));
  const length = Number(p.longitud) || places * (angled ? PLACE.across : PLACE.along);
  return [{ kind, x: round(Number(p.x) - ORIGIN.e), z: round(ORIGIN.n - Number(p.y)), angled, length, places }];
}

/** Only what is drawn is kept: the inventory also has number plates and notes about people, which stay with the city. */
export async function cityData(cache: string, [e0, n0, e1, n1]: Box): Promise<CityData> {
  if (existsSync(cache)) return (await Bun.file(cache).json()) as CityData;
  const box = `BBOX(geom,${e0},${n0},${e1},${n1})`;
  const [lights, busStops, reserves] = await Promise.all([
    features("CTG-1_P_2L", `layer='P-Semàfor' AND ${box}`),
    features("CTG-1_P_2L", `layer='P-Senyal de parada de transport públic' AND ${box}`),
    features("mob_01_infr_reserves_info", box),
  ]);
  const data: CityData = { lights: posts(lights), busStops: posts(busStops), reserves: reserves.flatMap(reserveOf) };
  await Bun.write(`${cache}.tmp`, JSON.stringify(data));
  await rename(`${cache}.tmp`, cache);
  return data;
}
