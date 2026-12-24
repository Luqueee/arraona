import polygonClipping, { type Pair, type Polygon as ClipPolygon } from "polygon-clipping";
import type { Ring } from "../../../app/game/contracts";
import type { RawPart } from "./catastro";
import { bounds, cleanRing, inPolygon, selfIntersects, signedArea } from "./geom";
import type { Shape } from "./roof";

/** Roofs of one building closer than this read as a single terrace. */
const LEVEL = 0.35;

const netArea = (p: { ring: Ring; holes: Ring[] }) => p.holes.reduce((a, h) => a + signedArea(h), signedArea(p.ring));

function toPairs(r: Ring): Pair[] {
  const out: Pair[] = [];
  for (let i = 0; i < r.length; i += 2) out.push([r[i]!, r[i + 1]!]);
  return out;
}

/** The union as one clean polygon, or null when the parts only touch at a corner or the result is not trustworthy. */
function unite(a: RawPart, b: RawPart): { ring: Ring; holes: Ring[] } | null {
  const clip = (p: RawPart): ClipPolygon => [p.ring, ...p.holes].map(toPairs);
  const result = polygonClipping.union(clip(a), clip(b));
  if (result.length !== 1) return null;
  const [outer, ...inner] = result[0]!.map((r) => r.slice(0, -1).flatMap(([x, z]) => [x, z]));
  const ring = cleanRing(outer!, true);
  if (!ring || selfIntersects(ring)) return null;
  const holes = inner.map((h) => cleanRing(h, false)).filter((h) => h !== null);
  if (holes.some(selfIntersects)) return null;
  const drift = Math.abs(netArea({ ring, holes }) - netArea(a) - netArea(b));
  return drift < 0.15 + 0.004 * netArea(a) ? { ring, holes } : null;
}

/** Cadastral parts often split one terrace into stair wells, light wells and flats: joins those back together. */
export function mergeLevels(parts: RawPart[], shapes: Shape[]): RawPart[] {
  const byRef = new Map<string, { part: RawPart; shape: Shape }[]>();
  parts.forEach((part, i) => {
    const list = byRef.get(part.ref);
    if (list) list.push({ part, shape: shapes[i]! });
    else byRef.set(part.ref, [{ part, shape: shapes[i]! }]);
  });
  const out: RawPart[] = [];
  for (const list of byRef.values()) {
    list.sort((a, b) => netArea(b.part) - netArea(a.part));
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length;) {
        const a = list[i]!;
        const b = list[j]!;
        const p = bounds(a.part.ring);
        const q = bounds(b.part.ring);
        const alike =
          a.shape.roof.kind === "flat" &&
          b.shape.roof.kind === "flat" &&
          a.shape.measured === b.shape.measured &&
          a.part.inside === b.part.inside &&
          a.shape.floors === b.shape.floors &&
          Math.abs(a.shape.y1 - b.shape.y1) < LEVEL &&
          p.x0 <= q.x1 &&
          q.x0 <= p.x1 &&
          p.z0 <= q.z1 &&
          q.z0 <= p.z1;
        const union = alike ? unite(a.part, b.part) : null;
        if (!union) {
          j++;
          continue;
        }
        // The larger part keeps its identity; its height moves by far less than LEVEL.
        a.part = { ...a.part, ...union };
        list.splice(j, 1);
        j = i + 1;
      }
      out.push(list[i]!.part);
    }
  }
  return out;
}

/** Closed balconies that hang over the street are drawn by the facades; extruded to the ground they would block it. */
export function dropOverhangs(parts: RawPart[], onParcel: (x: number, z: number) => boolean): RawPart[] {
  return parts.filter((p) => {
    let perimeter = 0;
    let outside = 0;
    let probes = 0;
    const r = p.ring;
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2)
      perimeter += Math.hypot(r[i]! - r[j]!, r[i + 1]! - r[j + 1]!);
    if ((2 * netArea(p)) / perimeter > 1.6) return true;
    const b = bounds(r);
    for (let x = b.x0 + 0.1; x < b.x1; x += 0.2)
      for (let z = b.z0 + 0.1; z < b.z1; z += 0.2) {
        if (!inPolygon(p, x, z)) continue;
        probes++;
        if (!onParcel(x, z)) outside++;
      }
    return outside * 2 <= probes;
  });
}
