import type { Ring } from "../../../app/game/contracts";
import { keepIndices, median } from "./roads";

const STEP = 0.25;
/** Wobble that a straight kerb may show on the map. */
const WOBBLE = 0.22;
/** Shorter pieces are corners, steps or symbols touching the kerb, never a kerb line of their own. */
const RUN = 4;
/** Longest interruption after which a kerb still continues on the same line. */
const BUMP = 4.5;
const MAX_RADIUS = 14;
/** A wide corner reads as a few straight pieces up to this long. */
const CHORD = 8;

/** A straight kerb: a point on it, its unit direction along the ring, and the dense vertices it spans. */
interface Run {
  x: number;
  z: number;
  dx: number;
  dz: number;
  from: number;
  to: number;
}

/** Rebuilds a traced outline as long straight runs joined by tangent arcs. */
export function regularize(ring: Ring): Ring {
  const pts = densify(ring);
  const n = pts.length / 2;
  const fallback = () => pick(pts, keepIndices(pts, 0.1));
  if (n * STEP < 4 * RUN) return fallback();

  const corners = keepIndices(pts, WOBBLE);
  let runs: Run[] = [];
  corners.forEach((from, k) => {
    const next = corners[(k + 1) % corners.length]!;
    const to = next > from ? next : next + n;
    if ((to - from) * STEP >= RUN) runs.push(fit(pts, from, to));
  });
  runs = dissolveChords(pts, merge(pts, runs, n));
  if (runs.length < 3) return fallback();

  const out: Ring = [];
  runs.forEach((u, k) => {
    const v = runs[(k + 1) % runs.length]!;
    const start = u.to;
    const end = v.from >= start ? v.from : v.from + n;
    out.push(...join(pts, u, v, start, end));
  });
  return out.filter((_, i) => {
    const a = i - (i % 2);
    const b = (a + 2) % out.length;
    return Math.hypot(out[b]! - out[a]!, out[b + 1]! - out[a + 1]!) > 0.02;
  });
}

function densify(ring: Ring): Ring {
  const out: Ring = [];
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    const dx = ring[j]! - ring[i]!;
    const dz = ring[j + 1]! - ring[i + 1]!;
    const k = Math.max(1, Math.round(Math.hypot(dx, dz) / STEP));
    for (let s = 0; s < k; s++) out.push(ring[i]! + (dx * s) / k, ring[i + 1]! + (dz * s) / k);
  }
  return out;
}

const pick = (pts: Ring, indices: number[]): Ring => indices.flatMap((i) => [pts[2 * i]!, pts[2 * i + 1]!]);

/** Total least squares over the inliers; symbols and drains fall out after the first rounds. */
function fit(pts: Ring, from: number, to: number): Run {
  const n = pts.length / 2;
  const trim = Math.min(4, Math.floor((to - from) / 5));
  let use: number[] = [];
  for (let i = from + trim; i <= to - trim; i++) use.push(2 * (i % n));
  const all = use;
  let line = { x: 0, z: 0, dx: 1, dz: 0 };
  for (let round = 0; round < 6; round++) {
    let x = 0;
    let z = 0;
    for (const i of use) {
      x += pts[i]!;
      z += pts[i + 1]!;
    }
    x /= use.length;
    z /= use.length;
    let xx = 0;
    let xz = 0;
    let zz = 0;
    for (const i of use) {
      const a = pts[i]! - x;
      const b = pts[i + 1]! - z;
      xx += a * a;
      xz += a * b;
      zz += b * b;
    }
    const angle = Math.atan2(2 * xz, xx - zz) / 2;
    line = { x, z, dx: Math.cos(angle), dz: Math.sin(angle) };
    const off = (i: number) => Math.abs((pts[i]! - line.x) * line.dz - (pts[i + 1]! - line.z) * line.dx);
    const limit = Math.max(0.05, 2 * median(all.map(off)));
    const kept = all.filter((i) => off(i) <= limit);
    if (kept.length < all.length / 3) break;
    use = kept;
  }
  const a = 2 * (from % n);
  const b = 2 * (to % n);
  if ((pts[b]! - pts[a]!) * line.dx + (pts[b + 1]! - pts[a + 1]!) * line.dz < 0) {
    line.dx = -line.dx;
    line.dz = -line.dz;
  }
  return { ...line, from, to };
}

const turn = (u: Run, v: Run): number => Math.atan2(u.dx * v.dz - u.dz * v.dx, u.dx * v.dx + u.dz * v.dz);
const offLine = (u: Run, x: number, z: number): number => Math.abs((x - u.x) * u.dz - (z - u.z) * u.dx);

/** Joins runs that lie on one line with only a short bump between them. */
function merge(pts: Ring, runs: Run[], n: number): Run[] {
  const list = runs.slice();
  for (let k = 0, quiet = 0; list.length > 3 && quiet < list.length;) {
    k %= list.length;
    const j = (k + 1) % list.length;
    const u = list[k]!;
    const v = list[j]!;
    const start = v.from >= u.to ? v.from : v.from + n;
    if (
      (start - u.to) * STEP <= BUMP &&
      Math.abs(turn(u, v)) < 0.035 &&
      offLine(u, v.x, v.z) < 0.25 &&
      offLine(v, u.x, u.z) < 0.25
    ) {
      const to = start + (v.to - v.from);
      list[k] = fit(pts, u.from, to);
      list.splice(j, 1);
      if (j < k) k--;
      quiet = 0;
    } else {
      k++;
      quiet++;
    }
  }
  return list;
}

/** Drops short pieces that keep turning the same way when one arc between their neighbours follows the kerb as well. */
function dissolveChords(pts: Ring, runs: Run[]): Run[] {
  const n = pts.length / 2;
  const list = runs.slice();
  for (let k = 0; k < list.length; k++)
    for (const count of [3, 2, 1]) {
      if (list.length - count < 3) continue;
      const chain = Array.from({ length: count + 2 }, (_, i) => list[(k + i) % list.length]!);
      if (chain.slice(1, -1).some((r) => (r.to - r.from) * STEP > CHORD)) continue;
      const turns = chain.slice(1).map((r, i) => turn(chain[i]!, r));
      const side = Math.sign(turns[0]!);
      if (turns.some((a) => a * side < 0.06) || Math.abs(turns.reduce((a, b) => a + b)) > 2.6) continue;
      const u = chain[0]!;
      const v = chain[count + 1]!;
      if (!corner(pts, u, v, u.to, v.from >= u.to ? v.from : v.from + n)) continue;
      const gone = new Set(chain.slice(1, -1));
      const kept = list.filter((r) => !gone.has(r));
      list.splice(0, list.length, ...kept);
      k = -1;
      break;
    }
  return list;
}

/** The two kerbs prolonged until they meet, rounded as the traced corner is; null when that does not follow it. */
function corner(pts: Ring, u: Run, v: Run, start: number, end: number): Ring | null {
  const n = pts.length / 2;
  const phi = turn(u, v);
  const det = u.dx * v.dz - u.dz * v.dx;
  if (Math.abs(det) <= 1e-3) return null;
  const back = ((v.x - u.x) * v.dz - (v.z - u.z) * v.dx) / det;
  const x = u.x + u.dx * back;
  const z = u.z + u.dz * back;
  const ahead = (v.x - x) * v.dx + (v.z - z) * v.dz;
  if (back <= 0 || ahead <= 0) return null;
  if (Math.abs(phi) < 0.06) {
    const mid = 2 * ((start + Math.floor((end - start) / 2)) % n);
    return Math.hypot(x - pts[mid]!, z - pts[mid + 1]!) < 3 ? [x, z] : null;
  }
  const section: Ring = [];
  for (let i = start; i <= end; i++) section.push(pts[2 * (i % n)]!, pts[2 * (i % n) + 1]!);
  return fillet(section, u, v, x, z, phi, Math.min(back, ahead));
}

/** Vertices that lead from the end of one run to the start of the next. */
function join(pts: Ring, u: Run, v: Run, start: number, end: number): Ring {
  const n = pts.length / 2;
  const on = (r: Run, i: number): [number, number] => {
    const at = 2 * (i % n);
    const t = (pts[at]! - r.x) * r.dx + (pts[at + 1]! - r.z) * r.dz;
    return [r.x + r.dx * t, r.z + r.dz * t];
  };
  const arc = corner(pts, u, v, start, end);
  if (arc) return arc;
  const section: Ring = [];
  for (let i = start; i <= end; i++) section.push(pts[2 * (i % n)]!, pts[2 * (i % n) + 1]!);
  return [...on(u, start), ...openSimplify(section, 0.12), ...on(v, end)];
}

/** Tangent arc at the crossing point of two kerbs whose radius best follows the traced corner. */
function fillet(section: Ring, u: Run, v: Run, x: number, z: number, phi: number, room: number): Ring | null {
  const half = Math.abs(phi) / 2;
  const side = Math.sign(phi);
  let best = { error: Infinity, r: 0 };
  for (let r = 0; r <= MAX_RADIUS; r += 0.25) {
    const t = r * Math.tan(half);
    if (t > room) break;
    const cx = x - u.dx * t - u.dz * side * r;
    const cz = z - u.dz * t + u.dx * side * r;
    let sum = 0;
    for (let i = 0; i < section.length; i += 2) {
      const px = section[i]!;
      const pz = section[i + 1]!;
      const alongU = (px - x) * u.dx + (pz - z) * u.dz;
      const alongV = (px - x) * v.dx + (pz - z) * v.dz;
      const d =
        alongU <= -t
          ? offLine(u, px, pz)
          : alongV >= t
            ? offLine(v, px, pz)
            : Math.abs(Math.hypot(px - cx, pz - cz) - r);
      sum += d * d;
    }
    const error = Math.sqrt(sum / (section.length / 2));
    if (error < best.error) best = { error, r };
  }
  if (best.error > 0.35) return null;
  const { r } = best;
  if (r < 0.3) return [x, z];
  const t = r * Math.tan(half);
  const cx = x - u.dx * t - u.dz * side * r;
  const cz = z - u.dz * t + u.dx * side * r;
  const steps = Math.max(2, Math.ceil((2 * half) / (2 * Math.acos(1 - Math.min(0.5, 0.02 / r)))));
  const a0 = Math.atan2(z - u.dz * t - cz, x - u.dx * t - cx);
  const out: Ring = [];
  for (let k = 0; k <= steps; k++) {
    const a = a0 + (phi * k) / steps;
    out.push(cx + r * Math.cos(a), cz + r * Math.sin(a));
  }
  return out;
}

function openSimplify(line: Ring, tolerance: number): Ring {
  if (line.length <= 4) return [];
  return pick(line, keepIndices(line, tolerance).slice(1, -1));
}

/** How far a straight stretch of kerb wanders from the line it should follow: one entry per vertex-free 0.5 m. */
export function deviations(points: { x: number; z: number }[]): number[] {
  const flat = points.flatMap((p) => [p.x, p.z]);
  // The fit treats its input as a ring; never closing it only needs the last index kept in range.
  const line = fit(flat, 0, points.length - 1);
  return points.map((p) => offLine(line, p.x, p.z));
}
