import { type BuildingUse, HALF, type Ring } from "../../../app/game/contracts";
import { download } from "../streets/fetch";
import { CACHE, holds, onMap, toLocal } from "../cell";
import { bounds, centroid, cleanRing, inRing, type Polygon, selfIntersects, signedArea } from "./geom";

const BASE = "https://www.catastro.hacienda.gob.es/INSPIRE";
/** Towns with ground on the map. */
const TOWNS = [
  "08186-SABADELL",
  "08252-BARBERA DEL VALLES",
  "08260-SANTA PERPETUA DE MOGODA",
  "08166-POLINYA",
  "08238-SANT QUIRZE DEL VALLES",
];
const fetchTowns = (theme: "Buildings" | "CadastralParcels", code: "BU" | "CP"): Promise<string[]> =>
  Promise.all(
    TOWNS.map((town) => {
      const number = town.slice(0, 5);
      const url = `${BASE}/${theme}/08/${encodeURIComponent(town)}/A.ES.SDGC.${code}.${number}.zip`;
      return download(`${CACHE}/catastro/${code.toLowerCase()}_${number}.zip`, url);
    }),
  );

/** Parts that come this close to the cell still count as neighbours. */
const AROUND = 160;

export interface RawPart extends Polygon {
  id: string;
  ref: string;
  floors: number;
  year: number;
  use: BuildingUse;
  /** The cell stores it: the one that holds the centre of the largest part of the building stores all its parts. */
  inside: boolean;
  /** Some cell that is part of the map stores it. */
  standing: boolean;
}

const USES: Record<string, BuildingUse> = {
  "1_residential": "residential",
  "2_agriculture": "agriculture",
  "3_industrial": "industrial",
  "4_1_office": "office",
  "4_2_retail": "retail",
  "4_3_publicServices": "public",
};

/** Streams a zipped GML and yields one string per feature. */
async function* features(zip: string, entry: string, closing: string): AsyncGenerator<string> {
  const proc = Bun.spawn(["unzip", "-p", zip, entry], { stdout: "pipe" });
  const decoder = new TextDecoder("latin1");
  let rest = "";
  const reader = proc.stdout.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) {
    rest += decoder.decode(r.value, { stream: true });
    let from = 0;
    for (let end = rest.indexOf(closing, from); end >= 0; end = rest.indexOf(closing, from)) {
      yield rest.slice(from, end);
      from = end + closing.length;
    }
    rest = rest.slice(from);
  }
  if ((await proc.exited) !== 0) throw new Error(`unzip failed on ${zip}: ${entry}`);
}

function firstPoint(gml: string): [number, number] | null {
  const m = /<gml:posList[^>]*>\s*([\d.]+) ([\d.]+)/.exec(gml);
  return m ? toLocal(Number(m[1]), Number(m[2])) : null;
}

function parseRing(pos: string): Ring {
  const v = pos.trim().split(/\s+/);
  const r: Ring = [];
  for (let i = 0; i + 1 < v.length; i += 2) {
    const [x, z] = toLocal(Number(v[i]), Number(v[i + 1]));
    r.push(Math.round(x * 100) / 100, Math.round(z * 100) / 100);
  }
  return r;
}

function parsePolygons(gml: string): Polygon[] {
  const out: Polygon[] = [];
  for (const patch of gml.split("<gml:PolygonPatch>").slice(1)) {
    const rings = [...patch.matchAll(/<gml:posList[^>]*>([^<]+)</g)].map((m) => parseRing(m[1]!));
    const ring = rings[0] && cleanRing(rings[0], true);
    if (!ring) continue;
    const holes = rings.slice(1).flatMap((h) => {
      const hole = cleanRing(h, false);
      // A hole outside its ring is an artefact of the cadastral export.
      return hole && inRing(ring, ...centroid(hole)) ? [hole] : [];
    });
    out.push({ ring, holes });
  }
  return out;
}

const text = (gml: string, tag: string) => new RegExp(`<${tag}[^>]*>([^<]*)</${tag}>`).exec(gml)?.[1] ?? "";

export async function loadParts(): Promise<RawPart[]> {
  const zips = await fetchTowns("Buildings", "BU");
  const info = new Map<string, { year: number; use: BuildingUse }>();
  for (const zip of zips)
    for await (const f of features(zip, "*.building.gml", "</gml:featureMember>")) {
      const p = firstPoint(f);
      // Buildings can be long: accept a wider ring so every part finds its parent.
      if (!p || Math.abs(p[0]) > HALF + 1600 || Math.abs(p[1]) > HALF + 1600) continue;
      info.set(text(f, "base:localId"), {
        year: Number(text(f, "bu-core2d:beginning").slice(0, 4)),
        use: USES[text(f, "bu-ext2d:currentUse")] ?? "other",
      });
    }

  const parts: RawPart[] = [];
  /** Largest part of each building, wherever it lies. */
  const largest = new Map<string, { area: number; x: number; z: number }>();
  let broken = 0;
  const read = (f: string) => {
    const p = firstPoint(f);
    if (!p || Math.abs(p[0]) > HALF + 1000 || Math.abs(p[1]) > HALF + 1000) return;
    const floors = Number(text(f, "bu-ext2d:numberOfFloorsAboveGround"));
    if (!(floors > 0)) return;
    const id = text(f, "base:localId");
    const ref = id.replace(/_part.*$/, "");
    const parent = info.get(ref);
    if (!parent) throw new Error(`Part ${id} has no building`);
    const polygons = parsePolygons(f);
    polygons.forEach((polygon, i) => {
      const [x, z] = centroid(polygon.ring);
      const area = signedArea(polygon.ring);
      if (area > (largest.get(ref)?.area ?? 0)) largest.set(ref, { area, x, z });
      if (selfIntersects(polygon.ring)) {
        broken++;
        return;
      }
      parts.push({
        ...polygon,
        id: polygons.length > 1 ? `${id}_${i + 1}` : id,
        ref,
        floors,
        year: parent.year > 1000 && parent.year < 2100 ? parent.year : 0,
        use: parent.use,
        inside: false,
        standing: false,
      });
    });
  };
  for (const zip of zips) for await (const f of features(zip, "*.buildingpart.gml", "</gml:featureMember>")) read(f);
  for (const p of parts) {
    const main = largest.get(p.ref);
    if (!main) continue;
    p.inside = holds(main.x, main.z);
    p.standing = onMap(main.x, main.z);
  }
  const near = parts.filter((p) => {
    const b = bounds(p.ring);
    return (
      p.inside || (b.x1 >= -HALF - AROUND && b.x0 <= HALF + AROUND && b.z1 >= -HALF - AROUND && b.z0 <= HALF + AROUND)
    );
  });
  if (broken) console.warn(`${broken} self-intersecting footprints dropped`);

  const years = near.flatMap((p) => (p.year ? [p.year] : [])).sort((a, b) => a - b);
  const median = years[years.length >> 1]!;
  for (const p of near) p.year ||= median;
  return near;
}

export async function loadParcels(): Promise<Polygon[]> {
  const out: Polygon[] = [];
  for (const zip of await fetchTowns("CadastralParcels", "CP"))
    for await (const f of features(zip, "*.cadastralparcel.gml", "</member>")) {
      const p = firstPoint(f);
      // Farmland parcels are long, and any of their corners may come first.
      if (!p || Math.abs(p[0]) > HALF + 1500 || Math.abs(p[1]) > HALF + 1500) continue;
      for (const polygon of parsePolygons(f)) {
        const b = bounds(polygon.ring);
        if (b.x1 > -HALF - 220 && b.x0 < HALF + 220 && b.z1 > -HALF - 220 && b.z0 < HALF + 220) out.push(polygon);
      }
    }
  return out;
}
