import type { BuildingPart } from "../../../app/game/contracts";
import { selfIntersects, signedArea } from "./geom";

/** Throws with every broken part listed: a bad footprint becomes a hole in the city. */
export function validate(parts: BuildingPart[]): void {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const p of parts) {
    const fail = (what: string) => errors.push(`${p.id}: ${what}`);
    if (ids.has(p.id)) fail("repeated id");
    ids.add(p.id);
    const numbers = [
      ...p.ring,
      ...p.holes.flat(),
      ...p.edges.map((e) => e.lo),
      p.y0,
      p.y1,
      p.floors,
      p.year,
      p.roof.ridgeY,
      p.roof.axis,
    ];
    if (!numbers.every(Number.isFinite)) fail("not a finite number");
    if (p.ring.length < 6 || p.ring.length !== p.edges.length * 2) fail("ring and edges differ");
    if (!(p.y1 > p.y0 + 2)) fail(`only ${(p.y1 - p.y0).toFixed(2)} m tall`);
    if (p.roof.ridgeY < p.y1) fail("ridge below the eaves");
    if (p.roof.kind === "flat" && p.roof.ridgeY !== p.y1) fail("flat roof with a ridge");
    if (!/^#[0-9a-f]{6}$/.test(p.roof.color)) fail("bad colour");
    if (signedArea(p.ring) <= 0) fail("ring is clockwise");
    if (p.holes.some((h) => signedArea(h) >= 0)) fail("hole is counter-clockwise");
    if (selfIntersects(p.ring) || p.holes.some(selfIntersects)) fail("self-intersection");
    if (p.edges.some((e) => e.lo < p.y0 || e.lo > p.roof.ridgeY)) fail("edge.lo outside the wall");
    for (let i = 0, j = p.ring.length - 2; i < p.ring.length; j = i, i += 2)
      if (Math.hypot(p.ring[i]! - p.ring[j]!, p.ring[i + 1]! - p.ring[j + 1]!) < 0.01) fail("zero-length edge");
  }
  if (errors.length) throw new Error(`${errors.length} invalid parts\n${errors.slice(0, 40).join("\n")}`);
}
