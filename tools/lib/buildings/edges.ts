import { type BuildingEdge, type EdgeKind, HALF, type Ring } from "../../../app/game/contracts";
import type { RawPart } from "./catastro";
import { bounds, type Grid, inPolygon, type Polygon, wallDistance } from "./geom";
import { roofHeight, type Shape } from "./roof";

/** A neighbour hides a wall only when no more than this is open between them. */
const TOUCH = 0.008;
/** Shorter pieces are survey noise and join the piece beside them, unless that would leave a slit. */
const MIN_PIECE = 0.3;
/** Slits this narrow stay closed to the eye. */
const SHORTEST = 0.011;
/** How far a terrace may lie below the top of its parapet. */
const PARAPET = 1.2;
/** Differences in height that nobody can see through. */
const LEVEL = 0.02;
/** Where rays leave a wall, clear of a neighbour that nearly touches it. */
const CLEAR = 0.35;
/** Neighbours whose roofs differ less than this hide the wall equally. */
const SAME_COVER = 0.3;
/** A wall needs this much visible height to carry openings; below it is a parapet or a roof step. */
const OPENING = 1.9;
/** Gaps between different buildings narrower than this are joints, never lit by windows. */
const JOINT = 1.2;
const RAY = 60;

const RES = 0.25;
/** Far enough for a ray from the end of a hall that leaves the cell. */
const REACH = HALF + 220;
const SIZE = (2 * REACH) / RES;

/** Even-odd scanline fill at pixel centres. */
function fill(p: Polygon, paint: (index: number) => void) {
  const b = bounds(p.ring);
  const r0 = Math.max(0, Math.ceil((b.z0 + REACH) / RES - 0.5));
  const r1 = Math.min(SIZE - 1, Math.floor((b.z1 + REACH) / RES - 0.5));
  for (let row = r0; row <= r1; row++) {
    const z = (row + 0.5) * RES - REACH;
    const xs: number[] = [];
    for (const r of [p.ring, ...p.holes])
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const zi = r[i + 1]!;
        const zj = r[j + 1]!;
        if (zi > z !== zj > z) xs.push(((r[j]! - r[i]!) * (z - zi)) / (zj - zi) + r[i]!);
      }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c1 = Math.min(SIZE - 1, Math.ceil((xs[k + 1]! + REACH) / RES - 0.5) - 1);
      for (let c = Math.max(0, Math.ceil((xs[k]! + REACH) / RES - 0.5)); c <= c1; c++) paint(row * SIZE + c);
    }
  }
}

export interface Site {
  parts: RawPart[];
  shapes: Shape[];
  grid: Grid<number>;
  /** 0 where the public can walk. */
  parcel: Uint8Array;
  /** Part index + 1. */
  owner: Uint16Array;
}

/** Cadastral parcels as a mask: whatever stays 0 is public space. */
export function maskParcels(parcels: Polygon[]): Uint8Array {
  const mask = new Uint8Array(SIZE * SIZE);
  for (const p of parcels) fill(p, (i) => (mask[i] = 1));
  return mask;
}

/** Clears the mask over open areas and along street centre lines. */
export function openPublicSpace(mask: Uint8Array, space: { areas: Ring[]; streets: Ring[] }): Uint8Array {
  const out = mask.slice();
  for (const ring of space.areas) fill({ ring, holes: [] }, (i) => (out[i] = 0));
  const radius = Math.round(2 / RES);
  for (const path of space.streets)
    for (let i = 2; i < path.length; i += 2) {
      const dx = path[i]! - path[i - 2]!;
      const dz = path[i + 1]! - path[i - 1]!;
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dz)));
      for (let k = 0; k <= steps; k++) {
        const col = Math.floor((path[i - 2]! + (dx * k) / steps + REACH) / RES);
        const row = Math.floor((path[i - 1]! + (dz * k) / steps + REACH) / RES);
        if (row < radius || row >= SIZE - radius) continue;
        const from = Math.min(SIZE, Math.max(0, col - radius));
        const to = Math.min(SIZE, Math.max(0, col + radius));
        for (let r = row - radius; r < row + radius; r++) out.fill(0, r * SIZE + from, r * SIZE + to);
      }
    }
  return out;
}

/** Value of a mask at a local point; outside the mask reads as parcel. */
export function maskAt(mask: Uint8Array, x: number, z: number): number {
  const col = Math.floor((x + REACH) / RES);
  const row = Math.floor((z + REACH) / RES);
  return col < 0 || row < 0 || col >= SIZE || row >= SIZE ? 1 : mask[row * SIZE + col]!;
}

export function buildSite(parts: RawPart[], shapes: Shape[], grid: Grid<number>, parcel: Uint8Array): Site {
  const owner = new Uint16Array(SIZE * SIZE);
  parts.forEach((p, k) => fill(p, (i) => (owner[i] = k + 1)));
  return { parts, shapes, grid, parcel, owner };
}

/** Where a horizontal ray leaving the wall at height `eye` ends up. */
function look(site: Site, x: number, z: number, nx: number, nz: number, eye: number): { street: boolean; gap: number } {
  let open = 0;
  for (let d = CLEAR; d < RAY; d += RES) {
    const col = Math.floor((x + nx * d + REACH) / RES);
    const row = Math.floor((z + nz * d + REACH) / RES);
    if (col < 0 || row < 0 || col >= SIZE || row >= SIZE) break;
    const i = row * SIZE + col;
    const o = site.owner[i]!;
    if (o && site.shapes[o - 1]!.y1 > eye) return { street: false, gap: d };
    // Hairline gaps between parcels are not streets.
    open = site.parcel[i] ? 0 : open + RES;
    if (open >= 1.25) return { street: true, gap: d };
  }
  return { street: false, gap: RAY };
}

interface Piece {
  from: number;
  to: number;
  /** Highest neighbour roof over the piece, or -Infinity when open. */
  cover: number;
  /** The neighbour that hides the wall. */
  by: number;
  /** How far the wall goes on below `cover`: past the parapet of a neighbour that overlaps this part. */
  sunk: number;
}

/** Cuts wall A-B wherever the neighbour behind it changes. */
function pieces(site: Site, self: number, ax: number, az: number, bx: number, bz: number): Piece[] {
  const length = Math.hypot(bx - ax, bz - az);
  const ux = (bx - ax) / length;
  const uz = (bz - az) / length;
  // Interior on the left with north up, so outside is (-uz, ux) in x/z.
  const nx = -uz;
  const nz = ux;
  const near = [
    ...site.grid.query({
      x0: Math.min(ax, bx) - 0.5,
      x1: Math.max(ax, bx) + 0.5,
      z0: Math.min(az, bz) - 0.5,
      z1: Math.max(az, bz) + 0.5,
    }),
  ].filter((k) => k !== self);

  const cuts = [0, length];
  for (const k of near) {
    const q = site.parts[k]!;
    for (const r of [q.ring, ...q.holes])
      for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
        const ci = (r[i]! - ax) * nx + (r[i + 1]! - az) * nz;
        const cj = (r[j]! - ax) * nx + (r[j + 1]! - az) * nz;
        if (ci > TOUCH === cj > TOUCH) continue;
        const ti = (r[i]! - ax) * ux + (r[i + 1]! - az) * uz;
        const tj = (r[j]! - ax) * ux + (r[j + 1]! - az) * uz;
        const t = ti + ((tj - ti) * (TOUCH - ci)) / (cj - ci);
        if (t > 0 && t < length) cuts.push(t);
      }
  }
  cuts.sort((m, n) => m - n);

  const out: Piece[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const from = cuts[i]!;
    const to = cuts[i + 1]!;
    if (to - from < 1e-6) continue;
    let cover = -Infinity;
    let by = -1;
    let sunk = 0;
    const m = (from + to) / 2;
    const px = ax + ux * m + nx * TOUCH;
    const pz = az + uz * m + nz * TOUCH;
    for (const k of near) {
      if (!inPolygon(site.parts[k]!, px, pz)) continue;
      if (!site.parts[k]!.standing) {
        // In no file, so it hides nothing.
        if (by < 0) by = k;
        continue;
      }
      // The lowest point of the neighbour's roof along the piece: anything above may be visible.
      let y = Infinity;
      for (const t of [from, m, to])
        y = Math.min(y, roofHeight(site.parts[k]!, site.shapes[k]!, ax + ux * t, az + uz * t));
      if (y > cover) {
        cover = y;
        by = k;
        // A terrace may end in a railing, which hides nothing: above this part's eaves, or past a contact too
        // short for the terrace to give it an edge of its own.
        const railed =
          (site.shapes[self]!.roof.kind !== "flat" && y > site.shapes[self]!.y1 + 1) || to - from < MIN_PIECE;
        sunk = railed || wallDistance(site.parts[k]!, px, pz) > 3 * TOUCH ? PARAPET : 0;
      }
    }
    out.push({ from, to, cover, by, sunk });
  }

  const top = site.shapes[self]!.roof.ridgeY;
  // Slivers first, then neighbours that make no visible difference.
  for (let i = 0; i < out.length && out.length > 1;) {
    const c = out[i]!;
    const width = c.to - c.from;
    const prev = out[i - 1];
    const next = out[i + 1];
    const host = prev && (!next || prev.to - prev.from >= next.to - next.from) ? prev : next!;
    if (width >= MIN_PIECE || (width >= SHORTEST && c.cover < Math.min(host.cover, top) - LEVEL)) {
      i++;
      continue;
    }
    if (width >= SHORTEST) {
      host.cover = Math.min(host.cover, c.cover);
      host.sunk = Math.max(host.sunk, c.sunk);
    }
    if (host === prev) host.to = c.to;
    else host.from = c.from;
    out.splice(i, 1);
    i = Math.max(0, i - 1);
  }
  const sameRef = (k: number) => k >= 0 && site.parts[k]!.ref === site.parts[self]!.ref;
  for (let i = 1; i < out.length;) {
    const a = out[i - 1]!;
    const b = out[i]!;
    const bothHidden = Math.min(a.cover, b.cover) >= top - SAME_COVER;
    const alike =
      a.by < 0 || b.by < 0
        ? a.by === b.by
        : bothHidden || (Math.abs(a.cover - b.cover) < SAME_COVER && sameRef(a.by) === sameRef(b.by));
    if (!alike) {
      i++;
      continue;
    }
    a.to = b.to;
    a.sunk = Math.max(a.sunk, b.sunk);
    if (b.cover < a.cover) {
      a.cover = b.cover;
      a.by = b.by;
    }
    out.splice(i, 1);
  }
  return out;
}

export function classify(site: Site, self: number): { ring: Ring; edges: BuildingEdge[] } {
  const p = site.parts[self]!;
  const s = site.shapes[self]!;
  const ring: Ring = [];
  const edges: BuildingEdge[] = [];
  const n = p.ring.length / 2;
  for (let i = 0; i < n; i++) {
    const ax = p.ring[2 * i]!;
    const az = p.ring[2 * i + 1]!;
    const bx = p.ring[2 * ((i + 1) % n)]!;
    const bz = p.ring[2 * ((i + 1) % n) + 1]!;
    const length = Math.hypot(bx - ax, bz - az);
    const ux = (bx - ax) / length;
    const uz = (bz - az) / length;
    for (const piece of pieces(site, self, ax, az, bx, bz)) {
      const t0 = piece.from;
      const t1 = piece.to;
      const wallTop = Math.max(
        roofHeight(p, s, ax + ux * t0, az + uz * t0),
        roofHeight(p, s, ax + (ux * (t0 + t1)) / 2, az + (uz * (t0 + t1)) / 2),
        roofHeight(p, s, ax + ux * t1, az + uz * t1),
      );
      const neighbour = piece.by >= 0 ? site.parts[piece.by]! : null;
      const lo = Math.min(wallTop, Math.max(s.y0, piece.cover - piece.sunk));

      let k: EdgeKind = "party";
      const shown = wallTop - (neighbour ? piece.cover : s.y0);
      if (!neighbour || (neighbour.standing && neighbour.ref === p.ref && shown > OPENING)) {
        // At ground level every building blocks the view; from a set-back floor only the taller ones do.
        const eye = neighbour ? Math.max(piece.cover, s.y0) + 1.5 : -Infinity;
        const count = Math.max(1, Math.round((t1 - t0) / 3));
        let street = 0;
        let joint = 0;
        for (let c = 0; c < count; c++) {
          const t = t0 + ((t1 - t0) * (c + 0.5)) / count;
          const seen = look(site, ax + ux * t, az + uz * t, -uz, ux, eye);
          if (seen.street) street++;
          else if (seen.gap < JOINT) joint++;
        }
        k = street * 2 >= count ? "street" : joint * 2 > count && !neighbour ? "party" : "court";
      }
      ring.push(ax + ux * t0, az + uz * t0);
      edges.push({ k, lo });
    }
  }
  return { ring, edges };
}
