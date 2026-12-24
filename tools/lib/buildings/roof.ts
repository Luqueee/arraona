import { type Roof, sampleTerrain, type Terrain } from "../../../app/game/contracts";
import { CELL_CACHE, ORIGIN, REACH } from "../cell";
import type { RawPart } from "./catastro";
import { bounds, type Grid, headingOf, inPolygon, percentile, wallDistance } from "./geom";

const STEP = 0.5;
const N = (2 * REACH) / STEP + 1;

/** Highest building point per 0.5 m node, as altitude; NaN where there is none. */
export type RoofGrid = Float32Array;

export async function loadRoofGrid(): Promise<RoofGrid | null> {
  const file = Bun.file(`${CELL_CACHE}/ndsm05.bin`);
  if (!(await file.exists())) return null;
  if (file.size < N * N * 4) throw new Error("ndsm05.bin is truncated");
  return new Float32Array(await file.slice(0, N * N * 4).arrayBuffer());
}

/** Altitude at the closest node; NaN off the grid too. */
export function roofAt(grid: RoofGrid, x: number, z: number): number {
  const col = Math.round((x + REACH) / STEP);
  const row = Math.round((z + REACH) / STEP);
  return col < 0 || row < 0 || col >= N || row >= N ? NaN : grid[row * N + col]!;
}

export interface Shape {
  y0: number;
  y1: number;
  measured: boolean;
  /** Storeys that fit the height; the cadastre counts a covered light well as one. */
  floors: number;
  roof: Omit<Roof, "color">;
}

export function lowestTerrain(t: Terrain, p: RawPart): number {
  let y = Infinity;
  const r = p.ring;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const n = Math.max(1, Math.ceil(Math.hypot(r[i]! - r[j]!, r[i + 1]! - r[j + 1]!)));
    for (let k = 0; k < n; k++)
      y = Math.min(
        y,
        sampleTerrain(t, r[j]! + ((r[i]! - r[j]!) * k) / n, r[j + 1]! + ((r[i + 1]! - r[j + 1]!) * k) / n),
      );
  }
  const b = bounds(r);
  for (let z = Math.ceil(b.z0); z <= b.z1; z++)
    for (let x = Math.ceil(b.x0); x <= b.x1; x++) if (inPolygon(p, x, z)) y = Math.min(y, sampleTerrain(t, x, z));
  return y;
}

const GROUND_FLOOR = 3.9;
const UPPER_FLOOR = 3.05;

/** Roof points as flat [x, z, y, ...] in the local frame. */
function samples(grid: RoofGrid, p: RawPart, inset: number): { pts: number[]; nodes: number } {
  const pts: number[] = [];
  let nodes = 0;
  const b = bounds(p.ring);
  const c0 = Math.max(0, Math.ceil((b.x0 + REACH) / STEP));
  const c1 = Math.min(N - 1, Math.floor((b.x1 + REACH) / STEP));
  const r1 = Math.min(N - 1, Math.floor((b.z1 + REACH) / STEP));
  for (let row = Math.max(0, Math.ceil((b.z0 + REACH) / STEP)); row <= r1; row++)
    for (let col = c0; col <= c1; col++) {
      const alt = grid[row * N + col]!;
      const x = col * STEP - REACH;
      const z = row * STEP - REACH;
      if (!inPolygon(p, x, z) || wallDistance(p, x, z) < inset) continue;
      nodes++;
      if (!Number.isNaN(alt)) pts.push(x, z, alt - ORIGIN.alt);
    }
  return { pts, nodes };
}

interface Pitch {
  kind: "gable" | "shed";
  low: number;
  high: number;
  axis: number;
  slope: number;
  error: number;
  inliers: number;
}

/** Truncated so chimneys, stair huts and stray points stop counting beyond half a metre. */
function fitError(y: (i: number) => number, pts: number[]): { error: number; inliers: number } {
  let sum = 0;
  let inliers = 0;
  for (let i = 0; i < pts.length; i += 3) {
    const e = Math.abs(pts[i + 2]! - y(i));
    sum += Math.min(0.5, e);
    if (e < 0.25) inliers++;
  }
  return { error: sum / (pts.length / 3), inliers: inliers / (pts.length / 3) };
}

/** Robust line y = a + b * t through (t(i), y_i), reweighted so outliers fade out. */
function robustLine(t: Float64Array, pts: number[]): [a: number, b: number] {
  let a = 0;
  let b = 0;
  let scale = Infinity;
  for (let pass = 0; pass < 8; pass++) {
    let w = 0;
    let st = 0;
    let sy = 0;
    let stt = 0;
    let sty = 0;
    for (let i = 0; i < t.length; i++) {
      const y = pts[3 * i + 2]!;
      const e = scale === Infinity ? 0 : (y - a - b * t[i]!) / scale;
      const wi = Math.abs(e) >= 1 ? 0 : (1 - e * e) ** 2;
      w += wi;
      st += wi * t[i]!;
      sy += wi * y;
      stt += wi * t[i]! * t[i]!;
      sty += wi * t[i]! * y;
    }
    const det = w * stt - st * st;
    if (w < 3 || det < 1e-6) break;
    b = (w * sty - st * sy) / det;
    a = (sy - b * st) / w;
    scale = pass < 2 ? 2 : pass < 4 ? 1 : 0.5;
  }
  return [a, b];
}

function edgeDirections(p: RawPart): [number, number][] {
  const found: { dx: number; dz: number; length: number }[] = [];
  const r = p.ring;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const dx = r[i]! - r[j]!;
    const dz = r[i + 1]! - r[j + 1]!;
    const length = Math.hypot(dx, dz);
    if (length < 1) continue;
    const [ux, uz] = [dx / length, dz / length];
    const twin = found.find((d) => Math.abs(d.dx * uz - d.dz * ux) < 0.09);
    if (twin) twin.length += length;
    else found.push({ dx: ux, dz: uz, length });
  }
  const main = found.sort((a, b) => b.length - a.length).slice(0, 4);
  return main.flatMap((d): [number, number][] => [
    [d.dx, d.dz],
    [-d.dz, d.dx],
  ]);
}

function extent(p: RawPart, nx: number, nz: number): [min: number, max: number] {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < p.ring.length; i += 2) {
    const s = p.ring[i]! * nx + p.ring[i + 1]! * nz;
    min = Math.min(min, s);
    max = Math.max(max, s);
  }
  return [min, max];
}

/** Ridge position as a fraction of the half width, from the centre. */
const PITCHES = [
  ["shed", 0],
  ["gable", 0],
  ["gable", -0.2],
  ["gable", 0.2],
  ["gable", -0.4],
  ["gable", 0.4],
] as const;

function fitPitch(p: RawPart, pts: number[]): Pitch | null {
  let best: Pitch | null = null;
  const t = new Float64Array(pts.length / 3);
  for (const [ux, uz] of edgeDirections(p)) {
    const nx = -uz;
    const nz = ux;
    const [min, max] = extent(p, nx, nz);
    const mid = (min + max) / 2;
    const half = (max - min) / 2;
    if (half < 1) continue;
    for (const [kind, shift] of PITCHES) {
      if (kind === "gable" && half < 1.75) continue;
      for (let i = 0; i < t.length; i++) {
        const s = pts[3 * i]! * nx + pts[3 * i + 1]! * nz - mid - shift * half;
        t[i] = kind === "shed" ? s : Math.abs(s);
      }
      const [a, b] = robustLine(t, pts);
      if (kind === "gable" && b > 0) continue;
      const slope = Math.abs(b);
      const { error, inliers } = fitError((i) => a + b * t[i / 3]!, pts);
      // A ridge is a stronger claim than a tilted plane, and an off-centre ridge than a centred one.
      if (best && error >= best.error - (kind === "gable" && best.kind === "shed" ? 0.02 : shift ? 0.01 : 0)) continue;
      const down = b < 0 ? 1 : -1;
      best = {
        kind,
        // The format centres every ridge, so a shifted one lands on the mean of its two eaves.
        low: a - slope * half,
        high: kind === "shed" ? a + slope * half : a,
        axis: kind === "shed" ? headingOf(nx * down, nz * down) : headingOf(ux, uz),
        slope,
        error,
        inliers,
      };
    }
  }
  return best;
}

/** Median height of the strip right behind the open edges: the parapet, when there is one. */
function parapet(grid: RoofGrid, p: RawPart, parts: Grid<RawPart>, deck: number): number {
  const ys: number[] = [];
  const r = p.ring;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const dx = r[i]! - r[j]!;
    const dz = r[i + 1]! - r[j + 1]!;
    const length = Math.hypot(dx, dz);
    // Material lies on the left of travel, seen with north up.
    const nx = -dz / length;
    const nz = dx / length;
    for (let d = 0.5; d < length - 0.25; d += 0.5) {
      const x = r[j]! + (dx * d) / length;
      const z = r[j + 1]! + (dz * d) / length;
      const [ox, oz] = [x + nx * 0.6, z + nz * 0.6];
      let open = true;
      for (const q of parts.query({ x0: ox, x1: ox, z0: oz, z1: oz })) if (inPolygon(q, ox, oz)) open = false;
      const y = roofAt(grid, x - nx * 0.2, z - nz * 0.2) - ORIGIN.alt;
      if (open && y > deck - 0.4 && y < deck + 1.6) ys.push(y);
    }
  }
  if (ys.length < 3) return deck;
  const top = percentile(
    ys.sort((a, b) => a - b),
    0.6,
  );
  return top > deck + 0.25 ? top : deck;
}

/** Buildings finished after the first LiDAR flights may have been measured as a plot, a site or their predecessor. */
const FLIGHT = 2021;

/** Whether a height fits the floor count. */
const consistent = (floors: number, height: number) =>
  height > 2.2 * floors && height < (GROUND_FLOOR + UPPER_FLOOR * (floors - 1)) * 1.15 + 3;

/**
 * Contradicting the cadastre needs a dense, level measurement of a building that already stood. That is common:
 * light wells roofed over at the top count as one floor, church naves too, and attics add floors without height.
 */
function trusted(p: RawPart, height: number, ys: number[], nodes: number): boolean {
  if (height < 2.1) return false;
  if (consistent(p.floors, height)) return true;
  return p.year < FLIGHT && ys.length >= 6 && ys.length >= nodes * 0.6 && height < 60;
}

/** Halls, workshops and churches keep their single tall floor; homes and offices get the storeys their height holds. */
function storeys(p: RawPart, height: number, landmark: boolean): number {
  if (landmark || consistent(p.floors, height) || (p.use !== "residential" && p.use !== "office")) return p.floors;
  return Math.max(1, 1 + Math.round((height - GROUND_FLOOR) / UPPER_FLOOR));
}

export function shapePart(
  p: RawPart,
  y0: number,
  grid: RoofGrid | null,
  parts: Grid<RawPart>,
  landmark: boolean,
): Shape {
  const nominal = y0 + GROUND_FLOOR + UPPER_FLOOR * (p.floors - 1);
  const flat = (y1: number, measured: boolean): Shape => ({
    y0,
    y1,
    measured,
    floors: measured ? storeys(p, y1 - y0, landmark) : p.floors,
    roof: { kind: "flat", ridgeY: y1, axis: 0 },
  });
  if (!grid) return flat(nominal, false);

  let pts: number[] = [];
  let nodes = 0;
  for (const inset of [0.7, 0.4, 0.15]) {
    ({ pts, nodes } = samples(grid, p, inset));
    if (pts.length >= 3 * 8) break;
  }
  if (pts.length < 3 * 2) return flat(nominal, false);

  const ys = pts.filter((_, i) => i % 3 === 2).sort((a, b) => a - b);
  const deck = percentile(ys, 0.5);
  if (!trusted(p, deck - y0, ys, nodes)) return flat(nominal, false);

  if (pts.length >= 3 * 16) {
    const pitch = fitPitch(p, pts);
    const level = fitError(() => deck, pts).error;
    if (
      pitch &&
      pitch.slope > 0.1 &&
      pitch.slope < 1.2 &&
      pitch.high - pitch.low > 0.5 &&
      pitch.inliers > 0.55 &&
      pitch.error < level * 0.65 &&
      pitch.low > y0 + 2.1
    )
      return {
        y0,
        y1: pitch.low,
        measured: true,
        floors: storeys(p, pitch.low - y0, landmark),
        roof: { kind: pitch.kind, ridgeY: pitch.high, axis: pitch.axis },
      };
  }
  return flat(Math.max(y0 + 2.1, parapet(grid, p, parts, deck)), true);
}

/** Roof surface height at a point, for any roof kind. */
export function roofHeight(p: RawPart, s: Shape, x: number, z: number): number {
  const { kind, ridgeY, axis } = s.roof;
  if (kind === "flat") return s.y1;
  const fx = -Math.sin(axis);
  const fz = -Math.cos(axis);
  const [nx, nz] = kind === "shed" ? [fx, fz] : [-fz, fx];
  const [min, max] = extent(p, nx, nz);
  const v = x * nx + z * nz;
  const f = kind === "shed" ? (max - v) / (max - min) : 1 - Math.abs(2 * v - min - max) / (max - min);
  return s.y1 + (ridgeY - s.y1) * Math.min(1, Math.max(0, f));
}
