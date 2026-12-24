import {
  CELL,
  cellCentre,
  type CellId,
  HALF,
  type Ring,
  type StreetsFile,
  type Surface,
} from "../../../app/game/contracts";
import { gridAxis } from "../../../app/game/world/ground/arrangement";
import { bounds, signedArea } from "../buildings/geom";
import { intersect, polygonsOf, type Region, regionOf, subtract } from "./region";

/** What tools/streets.ts makes of a cell and its margin, in the cell's own coordinates and not yet cut. */
export interface Drawing extends StreetsFile {
  /** Footprints left out of the surfaces: an outline, then its holes. */
  buildings: Ring[][];
}

/**
 * Two cells draw the ground at their common border on their own and never agree to the centimetre. So close to a border
 * one cell, the first in the list, decides for both: the other takes over a band this wide inside its own square.
 */
export const BAND = 2;
/** Every line that a cut can follow. */
const LINES = [-HALF - BAND, -HALF, -HALF + BAND, HALF - BAND, HALF, HALF + BAND];

export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}
const square = (x: number, z: number, half: number): Rect => ({
  x0: x - half,
  x1: x + half,
  z0: z - half,
  z1: z + half,
});
const common = (a: Rect, b: Rect): Rect => ({
  x0: Math.max(a.x0, b.x0),
  x1: Math.min(a.x1, b.x1),
  z0: Math.max(a.z0, b.z0),
  z1: Math.min(a.z1, b.z1),
});

/** The ground of `target` that `cell` can decide, in the coordinates of `frame`. */
export function decided(cell: CellId, target: CellId, frame: CellId): Rect {
  const [c, t, f] = [cellCentre(cell), cellCentre(target), cellCentre(frame)];
  return common(square(c.x - f.x, c.z - f.z, cell === target ? HALF : HALF + BAND), square(t.x - f.x, t.z - f.z, HALF));
}

export const round = (v: number): number => Math.round(v * 100) / 100;

/** A kerb corner this close to a line lies on it: the sliver in between would turn the surfaces around it inside out, metres. */
const ON_LINE = 0.015;
const snapped = (v: number): number => LINES.find((line) => Math.abs(v - line) < ON_LINE) ?? v;
const key = (x: number, z: number): string => `${x},${z}`;

/** Puts a vertex wherever an edge crosses one of the lines, the same one for both surfaces that share the edge. */
function split(ring: Ring, kerbs: Set<string>): Ring {
  const r = ring.map((v, i) => {
    if (kerbs.has(key(ring[i & ~1]!, ring[i | 1]!))) return snapped(v);
    // A parcel edge coincident with the cut would put two different materials on
    // the seam. Keep it just inside the deciding cell, before clipping either half.
    return Math.abs(Math.abs(v) - HALF) < ON_LINE ? Math.sign(v) * (HALF - 0.12) : v;
  });
  const out: Ring = [];
  for (let i = 0; i < r.length; i += 2) {
    const [ax, az, bx, bz] = [r[i]!, r[i + 1]!, r[(i + 2) % r.length]!, r[(i + 3) % r.length]!];
    out.push(ax, az);
    // Neighbours run along a shared edge in opposite directions.
    const forward = ax < bx || (ax === bx && az < bz);
    const [px, pz, qx, qz] = forward ? [ax, az, bx, bz] : [bx, bz, ax, az];
    const found: [t: number, x: number, z: number][] = [];
    for (const line of LINES) {
      if (px < line !== qx < line && px !== line && qx !== line) {
        const t = (line - px) / (qx - px);
        found.push([t, line, round(pz + (qz - pz) * t)]);
      }
      if (pz < line !== qz < line && pz !== line && qz !== line) {
        const t = (line - pz) / (qz - pz);
        found.push([t, round(px + (qx - px) * t), line]);
      }
    }
    found.sort((a, b) => (forward ? a[0] - b[0] : b[0] - a[0]));
    for (const [, x, z] of found) out.push(x, z);
  }
  return out;
}

/** Prepares surfaces for the cut. Those that a border may cut keep the direction of their paving. */
export function splitSurfaces(surfaces: Surface[]): Surface[] {
  // Kerbs and their matching pavement vertices must move together.
  const kerbs = new Set<string>();
  for (const s of surfaces)
    if (s.kind === "road")
      for (const r of [s.ring, ...s.holes]) for (let i = 0; i < r.length; i += 2) kerbs.add(key(r[i]!, r[i + 1]!));
  const prepared = surfaces.map((s) => {
    const b = bounds(s.ring);
    const whole = LINES.every(
      (l) => (b.x1 < l - ON_LINE || b.x0 > l + ON_LINE) && (b.z1 < l - ON_LINE || b.z0 > l + ON_LINE),
    );
    return whole
      ? s
      : { ...s, axis: gridAxis(s.ring), ring: split(s.ring, kerbs), holes: s.holes.map((r) => split(r, kerbs)) };
  });
  // A tiny triangular fragment cut off by a border is dropped as a crumb on one side but can be substantial on the
  // other. Collapse its short border edge in the source drawing, for both cells, before either one cuts it.
  const moved = new Map<string, [number, number]>();
  const frame = square(0, 0, HALF);
  for (const surface of prepared) {
    const b = bounds(surface.ring);
    if (!(
      (b.x0 < -HALF && b.x1 > -HALF) ||
      (b.x0 < HALF && b.x1 > HALF) ||
      (b.z0 < -HALF && b.z1 > -HALF) ||
      (b.z0 < HALF && b.z1 > HALF)
    ))
      continue;
    // A clipped tip can be on the neighbour's side, including a rounded kerb with several vertices.
    for (const piece of [...cutTo([surface], frame), ...cutAway([surface], frame)]) {
      if (piece.holes.length || signedArea(piece.ring) >= 0.05) continue;
      const points: [number, number][] = [];
      for (let i = 0; i < piece.ring.length; i += 2) points.push([piece.ring[i]!, piece.ring[i + 1]!]);
      for (const axis of [0, 1] as const)
        for (const line of [-HALF, HALF]) {
          const on = points.filter((p) => p[axis] === line);
          const off = points.filter((p) => p[axis] !== line);
          if (on.length !== 2 || !off.length || Math.hypot(on[0]![0] - on[1]![0], on[0]![1] - on[1]![1]) > BAND / 2)
            continue;
          const tip = off.reduce((a, b) => (Math.abs(a[axis] - line) >= Math.abs(b[axis] - line) ? a : b));
          const distance = (p: [number, number]) => Math.hypot(p[0] - tip[0], p[1] - tip[1]);
          const [keep, drop] = distance(on[0]!) <= distance(on[1]!) ? on : [on[1]!, on[0]!];
          moved.set(key(drop![0], drop![1]), keep!);
        }
    }
  }
  if (!moved.size) return prepared;
  const move = (r: Ring): Ring => {
    const out: Ring = [];
    for (let i = 0; i < r.length; i += 2) out.push(...(moved.get(key(r[i]!, r[i + 1]!)) ?? [r[i]!, r[i + 1]!]));
    return out;
  };
  return prepared.map((s) => ({ ...s, ring: move(s.ring), holes: s.holes.map(move) }));
}

const regionOfRect = ({ x0, x1, z0, z1 }: Rect): Region => regionOf([[x0, z0, x1, z0, x1, z1, x0, z1]]);
const apart = (s: Surface, r: Rect): boolean => {
  const b = bounds(s.ring);
  return b.x1 <= r.x0 || b.x0 >= r.x1 || b.z1 <= r.z0 || b.z0 >= r.z1;
};
const within = (s: Surface, r: Rect): boolean => {
  const b = bounds(s.ring);
  return b.x0 >= r.x0 && b.x1 <= r.x1 && b.z0 >= r.z0 && b.z1 <= r.z1;
};
const pieces = (s: Surface, region: Region): Surface[] => polygonsOf(region).map((p) => ({ ...s, ...p }));

/** The part of each surface inside a rectangle. Whole surfaces keep every vertex. */
export function cutTo(surfaces: Surface[], r: Rect): Surface[] {
  const frame = regionOfRect(r);
  return surfaces.flatMap((s) => {
    if (apart(s, r)) return [];
    return within(s, r) ? [s] : pieces(s, intersect(regionOf([s.ring, ...s.holes]), frame));
  });
}

export function cutAway(surfaces: Surface[], r: Rect): Surface[] {
  const frame = regionOfRect(r);
  return surfaces.flatMap((s) => (apart(s, r) ? [s] : pieces(s, subtract(regionOf([s.ring, ...s.holes]), frame))));
}

/** A surface cut in two must look like one: pieces of the later cell take material and paving from what they continue. */
export function continueAcross(own: Surface[], taken: Surface[]): Surface[] {
  const edges = new Map<string, Surface>();
  for (const s of taken)
    for (const r of [s.ring, ...s.holes]) for (let i = 0; i < r.length; i += 2) edges.set(`${r[i]},${r[i + 1]}`, s);
  const onLine = (v: number) => Math.abs(Math.abs(v) - (HALF - BAND)) < 0.005;
  return own.map((s) => {
    const votes = new Map<Surface, number>();
    for (const r of [s.ring, ...s.holes])
      for (let i = 0; i < r.length; i += 2) {
        if (!onLine(r[i]!) && !onLine(r[i + 1]!)) continue;
        const other = edges.get(`${r[i]},${r[i + 1]}`);
        if (other?.kind === s.kind) votes.set(other, (votes.get(other) ?? 0) + 1);
      }
    let best: Surface | null = null;
    for (const [other, n] of votes) if (n >= 2 && (!best || n > votes.get(best)!)) best = other;
    if (!best) return s;
    const { axis: _, ...rest } = s;
    return { ...rest, material: best.material, ...(best.axis !== undefined && { axis: best.axis }) };
  });
}

/** Whether a point in map coordinates lies in a cell or up to `reach` outside it. */
export function touches(id: CellId, x: number, z: number, reach = 0): boolean {
  const c = cellCentre(id);
  return Math.abs(x - c.x) <= CELL / 2 + reach && Math.abs(z - c.z) <= CELL / 2 + reach;
}
