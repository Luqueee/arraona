import { HALF, type StreetsFile, type Surface, type SurfaceKind } from "@arraona/shared";
import { inPolygon, ringDistance, signedArea } from "../buildings/geom";
import { CELL, GRID } from "./sources/btm";
import { carriagewayOf } from "./features/decks";
import { deviations } from "./features/kerbs";
import { fillRings } from "./sources/raster";
import { polygonsOf, type Region } from "./region";
import { index } from "./roads";
import { BAND } from "./seams";

/** Straight mid-block kerbs: distance of the road edge from its best line, in metres, per 0.5 m of kerb. */
export function kerbDeviations(file: Pick<StreetsFile, "surfaces" | "ways">, drivable: RegExp): number[] {
  const segments: [number, number, number, number][] = [];
  const grid = new Map<number, number[]>();
  const key = (x: number, z: number) => Math.floor((x + HALF + 100) / 10) * 1000 + Math.floor((z + HALF + 100) / 10);
  for (const s of file.surfaces) {
    if (s.kind !== "road") continue;
    for (const r of [s.ring, ...s.holes])
      for (let i = 0; i < r.length; i += 2) {
        const e: [number, number, number, number] = [r[i]!, r[i + 1]!, r[(i + 2) % r.length]!, r[(i + 3) % r.length]!];
        const id = segments.push(e) - 1;
        const cells = new Set<number>();
        const n = Math.ceil(Math.hypot(e[2] - e[0], e[3] - e[1]) / 4) + 1;
        for (let k = 0; k <= n; k++) cells.add(key(e[0] + ((e[2] - e[0]) * k) / n, e[1] + ((e[3] - e[1]) * k) / n));
        for (const c of cells) grid.set(c, [...(grid.get(c) ?? []), id]);
      }
  }
  const hit = (x: number, z: number, dx: number, dz: number): number => {
    let best = Infinity;
    const near = new Set<number>();
    for (let gx = -1; gx <= 1; gx++)
      for (let gz = -1; gz <= 1; gz++) for (const id of grid.get(key(x + gx * 10, z + gz * 10)) ?? []) near.add(id);
    for (const id of near) {
      const [ax, az, bx, bz] = segments[id]!;
      const ex = bx - ax;
      const ez = bz - az;
      const det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-9) continue;
      const t = ((ax - x) * ez - (az - z) * ex) / det;
      const u = ((ax - x) * dz - (az - z) * dx) / det;
      if (t > 0 && u >= 0 && u <= 1) best = Math.min(best, t);
    }
    return best;
  };
  const out: number[] = [];
  for (const w of file.ways) {
    if (!drivable.test(w.highway)) continue;
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      const [ax, az, bx, bz] = w.path.slice(i, i + 4) as [number, number, number, number];
      const length = Math.hypot(bx - ax, bz - az);
      // Twelve metres at each end belong to the junctions.
      if (length < 44) continue;
      const dx = (bx - ax) / length;
      const dz = (bz - az) / length;
      for (const side of [-1, 1]) {
        const points: { x: number; z: number }[] = [];
        for (let s = 12; s <= length - 12; s += 0.5) {
          const x = ax + dx * s;
          const z = az + dz * s;
          const d = hit(x, z, -dz * side, dx * side);
          if (d < 9) points.push({ x: x - dz * side * d, z: z + dx * side * d });
        }
        if (points.length < 30) continue;
        // Lay-bys and build-outs are real departures, not wobble.
        out.push(...deviations(points).filter((d) => d < 0.6));
      }
    }
  }
  return out.sort((a, b) => a - b);
}

export interface Conflict {
  name: string;
  x: number;
  z: number;
}

/** Spots between junctions where a lane at full width would mount a kerb or meet a parked car. */
export function laneConflicts(
  file: Pick<StreetsFile, "surfaces" | "ways" | "parking" | "decks">,
  drivable: RegExp,
): Conflict[] {
  const free = new Uint8Array(GRID * GRID);
  for (const s of file.surfaces) if (s.kind === "road") fillRings([s.ring, ...s.holes], (i) => (free[i] = 1));
  const carriageways = (file.decks ?? []).filter((d) => !d.foot).map(carriagewayOf);
  for (const ring of carriageways) fillRings([ring], (i) => (free[i] = 1));
  for (const p of file.parking) {
    const [fx, fz] = [-Math.sin(p.heading), -Math.cos(p.heading)];
    const [l, w] = [2.03, 0.89];
    const corner = (a: number, b: number) => [p.x + fx * a - fz * b, p.z + fz * a + fx * b];
    fillRings([[...corner(l, w), ...corner(-l, w), ...corner(-l, -w), ...corner(l, -w)]], (i) => (free[i] = 0));
  }
  const ways = file.ways.filter((w) => drivable.test(w.highway));
  const uses = new Map<string, number>();
  const widest = new Map<string, number>();
  for (const w of ways)
    for (let i = 0; i < w.path.length; i += 2) {
      const key = `${w.path[i]},${w.path[i + 1]}`;
      uses.set(key, (uses.get(key) ?? 0) + 1);
      widest.set(key, Math.max(widest.get(key) ?? 0, w.width));
    }
  const joints = [...uses].flatMap(([key, n]) => {
    const [x, z] = key.split(",").map(Number) as [number, number];
    return n > 1 ? [{ x, z, r: widest.get(key)! / 2 + 9 }] : [];
  });
  const out: Conflict[] = [];
  for (const w of ways) {
    const half = Math.min(w.width, w.lanes * 3.2) / 2 - 0.1;
    let last = -Infinity;
    let total = 0;
    for (let i = 0; i + 3 < w.path.length; i += 2)
      total += Math.hypot(w.path[i + 2]! - w.path[i]!, w.path[i + 3]! - w.path[i + 1]!);
    let travelled = 0;
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      const [ax, az, bx, bz] = w.path.slice(i, i + 4) as [number, number, number, number];
      const length = Math.hypot(bx - ax, bz - az);
      for (let s = 0; s < length; s += 1) {
        const [tx, tz] = [(bx - ax) / length, (bz - az) / length];
        const [x, z] = [ax + tx * s, az + tz * s];
        // At a border the lane eases into what the neighbouring cell has drawn.
        if (Math.abs(x) > HALF - 4 || Math.abs(z) > HALF - 4) continue;
        // A street that ends in a square ends across its lanes too.
        if (travelled + s < 4 || total - travelled - s < 4) continue;
        if (joints.some((j) => Math.hypot(j.x - x, j.z - z) < j.r)) continue;
        const clear = [-half, half].every((d) => {
          const [px, pz] = [x - tz * d, z + tx * d];
          return Math.abs(px) > HALF || Math.abs(pz) > HALF || free[index(px, pz)] === 1;
        });
        // One entry per obstacle, not per metre.
        if (!clear && travelled + s - last > 8) out.push({ name: w.name, x: Math.round(x), z: Math.round(z) });
        if (!clear) last = travelled + s;
      }
      travelled += length;
    }
  }
  return out;
}

const TOTAL = (2 * HALF) ** 2;

export function validate(
  file: StreetsFile,
  buildings: Region,
  drivable: RegExp,
): { errors: string[]; summary: string } {
  const errors: string[] = [];
  const { surfaces } = file;

  const areas = surfaces.map((s) => {
    if (signedArea(s.ring) <= 0) errors.push(`${s.kind}: exterior ring is not counter-clockwise`);
    if (s.holes.some((h) => signedArea(h) >= 0)) errors.push(`${s.kind}: hole is not clockwise`);
    const a = signedArea(s.ring) + s.holes.reduce((t, h) => t + signedArea(h), 0);
    if (a < 0.05) errors.push(`${s.kind}: sliver of ${a.toFixed(4)} m² at ${s.ring[0]}, ${s.ring[1]}`);
    return a;
  });
  // Counted on the 10 cm grid: a vector union of surfaces that share every border is far slower and no more telling.
  const count = new Uint8Array(GRID * GRID);
  const BUILT = 100;
  const ROAD = 50;
  const tally = { overlap: 0, clash: 0, built: 0, covered: 0 };
  for (const p of polygonsOf(buildings)) fillRings([p.ring, ...p.holes], (i) => (count[i] = BUILT));
  for (const s of surfaces) fillRings([s.ring, ...s.holes], (i) => count[i]!++);
  for (const v of count) {
    if (!v) continue;
    tally.covered++;
    if (v >= BUILT) tally.built++;
    if (v > BUILT) tally.clash++;
    if (v % BUILT > 1) tally.overlap += (v % BUILT) - 1;
  }
  const cell = CELL ** 2;
  const overlap = tally.overlap * cell;
  const built = tally.built * cell;
  const clash = tally.clash * cell;
  const cover = (tally.covered * cell) / TOTAL;
  // One centimetre of rounding along every border adds up to a few square metres.
  if (overlap > 20) errors.push(`surfaces overlap by ${overlap.toFixed(1)} m²`);
  // Footprints are drawn in 3 cm so that no crack opens at the foot of a wall.
  if (clash > 100) errors.push(`surfaces overlap buildings by ${clash.toFixed(1)} m²`);
  if (Math.abs(1 - cover) > 0.005) errors.push(`coverage is ${(cover * 100).toFixed(2)} %`);

  const roads = surfaces.filter((s) => s.kind === "road");
  count.fill(0);
  for (const s of roads) fillRings([s.ring, ...s.holes], (i) => (count[i] = ROAD));
  for (const d of file.decks ?? []) if (!d.foot) fillRings([carriagewayOf(d)], (i) => (count[i] = ROAD));
  const onRoad = (x: number, z: number) => {
    const i = index(x, z);
    if (i >= 0 && count[i] === ROAD) return true;
    // The cell centre may fall across the kerb or the border of the square.
    return roads.some((s) => inPolygon(s, x, z) || ringDistance(s.ring, x, z) < 0.05);
  };
  let checked = 0;
  let off = 0;
  for (const w of file.ways) {
    if (!drivable.test(w.highway)) continue;
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      const [ax, az, bx, bz] = w.path.slice(i, i + 4) as [number, number, number, number];
      const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n;
        const z = az + ((bz - az) * k) / n;
        checked++;
        if (onRoad(x, z)) continue;
        off++;
        if (off <= 10) errors.push(`way ${w.id} ${w.name} leaves the road at ${x.toFixed(1)}, ${z.toFixed(1)}`);
      }
    }
  }
  // Those of a neighbour that reach into the cell are checked there.
  for (const c of file.crossings)
    if (Math.max(Math.abs(c.x), Math.abs(c.z)) < HALF && !onRoad(c.x, c.z))
      errors.push(`crossing off the road at ${c.x}, ${c.z}`);
  for (const p of file.parking)
    if (Math.abs(p.x) > HALF || Math.abs(p.z) > HALF) errors.push("parking outside the square");

  const wobble = kerbDeviations(file, drivable);
  const p95 = wobble[Math.floor(wobble.length * 0.95)] ?? 0;
  if (p95 > 0.05) errors.push(`straight kerbs wander ${(p95 * 100).toFixed(1)} cm from their line (95th percentile)`);

  const conflicts = laneConflicts(file, drivable);
  if (conflicts.length)
    errors.push(`${conflicts.length} lane conflicts: ${conflicts.map((c) => `${c.name} (${c.x}, ${c.z})`).join("; ")}`);
  const painted = file.markings.filter((m) => {
    if (m.kind === "stop" || m.kind === "bay") return false;
    // Its middle: the ends may touch the outline where a street is closed.
    const k = Math.floor((m.path.length - 2) / 4) * 2;
    const [x, z] = [(m.path[k]! + m.path[k + 2]!) / 2, (m.path[k + 1]! + m.path[k + 3]!) / 2];
    // The road's outline also runs along the border of the square and of the band beside it, where there is no kerb.
    if (Math.max(Math.abs(x), Math.abs(z)) > HALF - BAND - 1) return false;
    return roads.some((s) => [s.ring, ...s.holes].some((r) => ringDistance(r, x, z) < 0.5));
  });
  if (painted.length)
    errors.push(
      `${painted.length} lines painted on a kerb, at ${painted
        .map((m) => `(${m.path.join(", ")})`)
        .slice(0, 4)
        .join("; ")}`,
    );

  const kinds = new Map<SurfaceKind, { n: number; a: number }>();
  surfaces.forEach((s: Surface, i) => {
    const k = kinds.get(s.kind) ?? { n: 0, a: 0 };
    k.n++;
    k.a += areas[i]!;
    kinds.set(s.kind, k);
  });
  const vertices = surfaces.reduce((n, s) => n + s.ring.length / 2 + s.holes.reduce((m, h) => m + h.length / 2, 0), 0);
  const marks = (k: string) => file.markings.filter((m) => m.kind === k).length;
  const summary = [
    ...[...kinds].map(([k, v]) => `${k}: ${v.n} surfaces, ${v.a.toFixed(0)} m²`),
    `buildings ${built.toFixed(0)} m², coverage ${(cover * 100).toFixed(3)} %, overlap ${overlap.toFixed(2)} m², on buildings ${clash.toFixed(2)} m²`,
    `${vertices} vertices, ${file.ways.length} ways (${checked} points checked, ${off} off the road)`,
    `straight kerbs: median ${(100 * (wobble[wobble.length >> 1] ?? 0)).toFixed(1)} cm, 95th percentile ${(100 * p95).toFixed(1)} cm off their line over ${(wobble.length / 2000).toFixed(1)} km`,
    `${file.crossings.length} crossings, ${file.signals.length} signals, ${file.parking.length} parking bays`,
    `markings: ${marks("solid")} solid, ${marks("dashed")} dashed, ${marks("stop")} stop, ${marks("bay")} bay`,
  ].join("\n");
  return { errors, summary };
}
