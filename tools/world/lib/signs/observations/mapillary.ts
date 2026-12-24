import { existsSync } from "node:fs";
import { mkdir, rename } from "node:fs/promises";
import { dirname } from "node:path";
import { toEN, toLatLon } from "../../streets/sources/utm";

/** Something Mapillary found in street photographs. Map licence: CC BY-SA 4.0, "© Mapillary contributors". */
export interface Found {
  id: string;
  /** Mapillary's name: `regulatory--stop--g1`, `object--street-light`. */
  value: string;
  e: number;
  n: number;
  /** Compass bearing its front looks to, where Mapillary worked one out. */
  bearing: number | null;
  /** ISO dates of the first and the last photograph that show it. */
  first: string;
  last: string;
  /** Photographs that show it. */
  images: number;
}

/** A photograph: where it was taken, which way it looks and when. */
export interface Shot {
  id: string;
  e: number;
  n: number;
  bearing: number | null;
  date: string;
  pano: boolean;
}

export interface Survey {
  /** When it was fetched. */
  fetched: string;
  licence: "CC BY-SA 4.0";
  credit: "© Mapillary contributors";
  found: Found[];
  shots: Shot[];
}

type Box = [e0: number, n0: number, e1: number, n1: number];

/** Side of a request, metres. The API leaves things out without a word when a box holds many. */
const TILE = 125;
const LIMIT = 2000;
const AT_ONCE = 6;
const TRIES = 4;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const text = (value: unknown): string => (typeof value === "string" || typeof value === "number" ? String(value) : "");
const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const date = (value: unknown): string => {
  const time = typeof value === "number" ? value : Date.parse(text(value));
  return Number.isFinite(time) ? new Date(time).toISOString() : "";
};

function place(value: unknown): { e: number; n: number } | null {
  if (!isRecord(value) || !Array.isArray(value.coordinates)) return null;
  const [lon, lat] = value.coordinates as unknown[];
  if (typeof lon !== "number" || typeof lat !== "number") return null;
  const [e, n] = toEN(lat, lon);
  return { e: Math.round(e * 100) / 100, n: Math.round(n * 100) / 100 };
}

/** The token goes in a header and errors carry the path only, so that it can end up in no log and no cache. */
async function ask(path: string, query: Record<string, string>, token: string): Promise<Record<string, unknown>[]> {
  let failure = "";
  for (let attempt = 0; attempt < TRIES; attempt++) {
    if (attempt) await Bun.sleep(2000 * 2 ** attempt);
    try {
      const response = await fetch(`https://graph.mapillary.com/${path}?${new URLSearchParams(query)}`, {
        headers: { Authorization: `OAuth ${token}` },
        signal: AbortSignal.timeout(60_000),
      });
      const body: unknown = await response.json();
      if (response.ok && isRecord(body) && Array.isArray(body.data)) return body.data.filter(isRecord);
      failure = `HTTP ${response.status}`;
    } catch (cause) {
      failure = cause instanceof Error ? cause.name : "failed";
    }
  }
  throw new Error(`Mapillary ${path} ${query.bbox}: ${failure}`);
}

/** Everything Mapillary knows inside a box, from the cache after the first time. Null without a token and a cache. */
export async function survey(cache: string, [e0, n0, e1, n1]: Box): Promise<Survey | null> {
  if (existsSync(cache)) return (await Bun.file(cache).json()) as Survey;
  const token = process.env.MAPILLARY_TOKEN;
  if (!token) return null;
  const found = new Map<string, Found>();
  const shots = new Map<string, Shot>();
  const boxes: string[] = [];
  for (let e = e0; e < e1; e += TILE)
    for (let n = n0; n < n1; n += TILE) {
      const corners = [toLatLon(e, n), toLatLon(e + TILE, n), toLatLon(e, n + TILE), toLatLon(e + TILE, n + TILE)];
      const [lat, lon] = [corners.map((c) => c[0]), corners.map((c) => c[1])];
      boxes.push(
        [Math.min(...lon), Math.min(...lat), Math.max(...lon), Math.max(...lat)].map((v) => v.toFixed(7)).join(),
      );
    }
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let bbox = boxes.pop(); bbox; bbox = boxes.pop()) {
        const [features, images] = await Promise.all([
          ask(
            "map_features",
            {
              fields: "id,object_value,geometry,aligned_direction,first_seen_at,last_seen_at,images",
              bbox,
              limit: String(LIMIT),
            },
            token,
          ),
          ask(
            "images",
            {
              fields: "id,geometry,computed_geometry,compass_angle,computed_compass_angle,captured_at,is_pano",
              bbox,
              limit: String(LIMIT),
            },
            token,
          ),
        ]);
        if (features.length === LIMIT || images.length === LIMIT)
          console.warn(`Mapillary: more than ${LIMIT} in ${bbox}`);
        for (const f of features) {
          const at = place(f.geometry);
          if (!at) continue;
          const seen = isRecord(f.images) && Array.isArray(f.images.data) ? f.images.data.length : 0;
          const [id, value, first, last] = [
            text(f.id),
            text(f.object_value),
            date(f.first_seen_at),
            date(f.last_seen_at),
          ];
          found.set(id, { id, value, ...at, bearing: number(f.aligned_direction), first, last, images: seen });
        }
        for (const s of images) {
          const at = place(s.computed_geometry) ?? place(s.geometry);
          const bearing = number(s.computed_compass_angle) ?? number(s.compass_angle);
          if (at)
            shots.set(text(s.id), {
              id: text(s.id),
              ...at,
              bearing,
              date: date(s.captured_at),
              pano: s.is_pano === true,
            });
        }
      }
    }),
  );
  const result: Survey = {
    fetched: new Date().toISOString(),
    licence: "CC BY-SA 4.0",
    credit: "© Mapillary contributors",
    found: [...found.values()],
    shots: [...shots.values()],
  };
  await mkdir(dirname(cache), { recursive: true });
  await Bun.write(`${cache}.tmp`, JSON.stringify(result));
  await rename(`${cache}.tmp`, cache);
  return result;
}
