import { ShapeUtils, Vector2 } from "three";
import type { BuildingPart, EdgeKind, Ring } from "@arraona/shared";

interface Side {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  k: EdgeKind;
  lo: number;
  /** Physical clearance, unlike lo which may also hide a party wall. */
  opening?: number;
}

interface Span extends Side {
  openings: { start: number; end: number; ceiling: number }[];
}

// The footprint and the clipped passage are independently rounded to centimetres.
const TOLERANCE = 0.02;

function sides(ring: Ring, part: BuildingPart): Span[] {
  const result: Span[] = [];
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const edge = ring === part.ring ? part.edges[i / 2] : undefined;
    result.push({
      ax: ring[i]!,
      az: ring[i + 1]!,
      bx: ring[j]!,
      bz: ring[j + 1]!,
      k: edge?.k ?? "court",
      lo: edge?.lo ?? part.y0,
      openings: [],
    });
  }
  return result;
}

/** A common length of two boundaries is a portal, even if one of them has extra vertices. */
function match(a: Span, b: Span, ceiling: number) {
  const dx = a.bx - a.ax;
  const dz = a.bz - a.az;
  const length = Math.hypot(dx, dz);
  if (length < TOLERANCE) return;
  const u = dx / length;
  const v = dz / length;
  const start = (b.ax - a.ax) * u + (b.az - a.az) * v;
  const end = (b.bx - a.ax) * u + (b.bz - a.az) * v;
  const left = Math.max(0, Math.min(start, end));
  const right = Math.min(length, Math.max(start, end));
  if (right - left < TOLERANCE) return;
  const from = (left - start) / (end - start);
  const to = (right - start) / (end - start);
  const offset = (b.ax - a.ax) * v - (b.az - a.az) * u;
  const drift = (b.bx - b.ax) * v - (b.bz - b.az) * u;
  if (Math.max(Math.abs(offset + from * drift), Math.abs(offset + to * drift)) > TOLERANCE) return;
  a.openings.push({ start: left / length, end: right / length, ceiling });
  b.openings.push({ start: Math.min(from, to), end: Math.max(from, to), ceiling });
}

function divide(span: Span, inside: boolean): Side[] {
  const { ax, az, bx, bz, k, lo, openings } = span;
  const dx = bx - ax;
  const dz = bz - az;
  const epsilon = TOLERANCE / Math.hypot(dx, dz);
  const result: Side[] = [];
  const emit = (start: number, end: number, opening?: number) => {
    if (end - start <= epsilon) return;
    result.push({
      ax: ax + dx * start,
      az: az + dz * start,
      bx: ax + dx * end,
      bz: az + dz * end,
      k,
      lo: Math.max(lo, opening ?? lo),
      opening,
    });
  };
  let t = 0;
  for (const opening of openings.sort((a, b) => a.start - b.start)) {
    const start = opening.start < t + epsilon ? t : opening.start;
    const end = opening.end > 1 - epsilon ? 1 : opening.end;
    emit(t, start);
    if (!inside) emit(start, end, opening.ceiling);
    t = Math.max(t, end);
  }
  emit(t, 1);
  return result;
}

const points = (ring: Ring) => {
  const out: Vector2[] = [];
  for (let i = 0; i < ring.length; i += 2) out.push(new Vector2(ring[i]!, ring[i + 1]!));
  return out;
};

/** One cut shared by the visible walls and Rapier. Interior walls face into the passage, ceilings face down. */
export function passagePlan(part: BuildingPart) {
  const outside = sides(part.ring, part);
  const courts = part.holes.flatMap((hole) => sides(hole, part));
  const perimeter = outside.concat(courts);
  const liners: (Side & { top: number })[] = [];
  const ceilings: number[][] = [];
  for (const { ring, holes, ceiling } of part.passages!) {
    const inside = sides(ring, part).concat(holes.flatMap((hole) => sides(hole, part)));
    for (const side of inside) {
      for (const wall of perimeter) match(wall, side, ceiling);
      for (const { ax, az, bx, bz } of divide(side, true)) {
        liners.push({ ax: bx, az: bz, bx: ax, bz: az, k: "court", lo: part.y0, top: ceiling });
      }
    }
    const outline = points(ring);
    const voids = holes.map(points);
    const vertices = [outline, ...voids].flat();
    for (const face of ShapeUtils.triangulateShape(outline, voids)) {
      const a = vertices[face[0]!]!;
      const b = vertices[face[1]!]!;
      const c = vertices[face[2]!]!;
      const up = (b.y - a.y) * (c.x - a.x) > (b.x - a.x) * (c.y - a.y);
      const second = up ? c : b;
      const third = up ? b : c;
      ceilings.push([a.x, ceiling, a.y, second.x, ceiling, second.y, third.x, ceiling, third.y]);
    }
  }
  return {
    edges: outside.flatMap((edge) => divide(edge, false)),
    holes: courts.flatMap((edge) => divide(edge, false)),
    liners,
    ceilings,
  };
}
