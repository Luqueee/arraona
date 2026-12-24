import type { Ring } from "../../../app/game/contracts";
import type { RawPart } from "./catastro";
import { bounds, Grid, inPolygon, type Polygon, selfIntersects, signedArea } from "./geom";

/** Boundaries closer than this are the same wall drawn twice by the surveyors. */
const REACH = 0.25;
/** Boundaries closer than this already coincide. */
const TOUCHING = 0.004;
/** Vertices closer than this become one. */
const SAME = 0.03;

const mm = (v: number) => Math.round(v * 1000) / 1000;

interface Hit {
  x: number;
  z: number;
  d: number;
}

/** Closest point of a polygon's boundary, moved to a corner when one is right beside it. */
function closest(p: Polygon, x: number, z: number): Hit {
  const best: Hit = { x, z, d: Infinity };
  for (const r of [p.ring, ...p.holes])
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const dx = r[i]! - r[j]!;
      const dz = r[i + 1]! - r[j + 1]!;
      const l2 = dx * dx + dz * dz;
      const t = Math.min(1, Math.max(0, ((x - r[j]!) * dx + (z - r[j + 1]!) * dz) / l2));
      const px = r[j]! + dx * t;
      const pz = r[j + 1]! + dz * t;
      const d = Math.hypot(px - x, pz - z);
      if (d >= best.d) continue;
      const l = Math.sqrt(l2);
      const corner = t * l < SAME ? j : (1 - t) * l < SAME ? i : -1;
      best.x = corner < 0 ? px : r[corner]!;
      best.z = corner < 0 ? pz : r[corner + 1]!;
      best.d = d;
    }
  return best;
}

/** Drops repeated points and the zero-width spikes that snapping leaves. */
function tidy(r: Ring): Ring {
  let out = r;
  for (let changed = true; changed && out.length >= 6;) {
    changed = false;
    const n = out.length / 2;
    for (let i = 0; i < n; i++) {
      const a = 2 * ((i + n - 1) % n);
      const b = 2 * i;
      const c = 2 * ((i + 1) % n);
      const ux = out[b]! - out[a]!;
      const uz = out[b + 1]! - out[a + 1]!;
      const vx = out[c]! - out[b]!;
      const vz = out[c + 1]! - out[b + 1]!;
      const u = Math.hypot(ux, uz);
      const v = Math.hypot(vx, vz);
      if (u >= SAME * 0.8 && (ux * vx + uz * vz > -0.9999 * u * v || v === 0)) continue;
      out = [...out.slice(0, b), ...out.slice(b + 2)];
      changed = true;
      break;
    }
  }
  return out;
}

/**
 * Makes neighbouring footprints share their boundary. The cadastre draws each part on its own, so the two sides of a
 * wall can lie centimetres apart, which leaves a slit through the building. Larger parts stay, smaller ones follow.
 */
export function weld(parts: RawPart[]): { parts: RawPart[]; moved: number; kept: number } {
  const order = parts.map((_, i) => i).sort((a, b) => signedArea(parts[b]!.ring) - signedArea(parts[a]!.ring));
  const out = parts.slice();
  const done = new Grid<number>();
  let moved = 0;
  let kept = 0;
  for (const i of order) {
    const p = parts[i]!;
    const b = bounds(p.ring);
    const near = [...done.query({ x0: b.x0 - 0.5, x1: b.x1 + 0.5, z0: b.z0 - 0.5, z1: b.z1 + 0.5 })].map(
      (k) => out[k]!,
    );
    const snapped: Ring = [];
    let changed = false;
    for (let v = 0; v < p.ring.length; v += 2) {
      const x = p.ring[v]!;
      const z = p.ring[v + 1]!;
      let best: Hit | null = null;
      let settled = false;
      for (const q of near) {
        const hit = closest(q, x, z);
        if (hit.d <= TOUCHING) settled = true;
        if (hit.d > REACH || (best && best.d <= hit.d)) continue;
        const mx = (x + hit.x) / 2;
        const mz = (z + hit.z) / 2;
        // Only empty space or an overlap may close: the part itself can be this thin.
        if (!inPolygon(q, mx, mz) && inPolygon(p, mx, mz)) continue;
        best = hit;
      }
      if (best && !settled) {
        snapped.push(mm(best.x), mm(best.z));
        changed = true;
      } else snapped.push(x, z);
    }

    // Corners of the neighbours that fall beside one of the walls.
    const ring: Ring = [];
    for (let v = 0; v < snapped.length; v += 2) {
      const w = (v + 2) % snapped.length;
      const ax = snapped[v]!;
      const az = snapped[v + 1]!;
      const dx = snapped[w]! - ax;
      const dz = snapped[w + 1]! - az;
      const length = Math.hypot(dx, dz);
      ring.push(ax, az);
      if (length < 2 * SAME) continue;
      const extra: { t: number; x: number; z: number }[] = [];
      for (const q of near)
        for (const r of [q.ring, ...q.holes])
          for (let k = 0; k < r.length; k += 2) {
            const x = r[k]!;
            const z = r[k + 1]!;
            const t = ((x - ax) * dx + (z - az) * dz) / length;
            if (t < SAME || t > length - SAME) continue;
            const off = ((x - ax) * -dz + (z - az) * dx) / length;
            if (Math.abs(off) <= TOUCHING || Math.abs(off) > REACH) continue;
            const mx = x + (dz / length) * off * 0.5;
            const mz = z - (dx / length) * off * 0.5;
            if (inPolygon(q, mx, mz) !== inPolygon(p, mx, mz)) continue;
            extra.push({ t, x, z });
          }
      extra.sort((m, n) => m.t - n.t);
      let last = 0;
      for (const e of extra) {
        if (e.t - last < SAME) continue;
        ring.push(e.x, e.z);
        last = e.t;
        changed = true;
      }
    }

    if (changed) {
      const clean = tidy(ring);
      const before = signedArea(p.ring);
      const after = clean.length >= 6 ? signedArea(clean) : 0;
      let perimeter = 0;
      for (let v = 0, w = p.ring.length - 2; v < p.ring.length; w = v, v += 2)
        perimeter += Math.hypot(p.ring[v]! - p.ring[w]!, p.ring[v + 1]! - p.ring[w + 1]!);
      const sound =
        after > 0.5 &&
        Math.abs(after - before) < Math.min(before * 0.4, perimeter * REACH) &&
        !selfIntersects(clean) &&
        p.holes.every((h) => inPolygon({ ring: clean, holes: [] }, h[0]!, h[1]!));
      if (sound) {
        out[i] = { ...p, ring: clean };
        moved++;
      } else kept++;
    }
    done.add(bounds(out[i]!.ring), i);
  }
  return { parts: out, moved, kept };
}
