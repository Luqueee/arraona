import { sampleTerrain, type StreetWay, type Surface, TERRAIN_N as N, type Terrain } from "@arraona/shared";
import { REACH, WIDE } from "./cell";
import { GRID } from "./streets/sources/btm";
import { DRIVABLE } from "./streets/network";
import { fillRings } from "./streets/sources/raster";
import { index } from "./streets/roads";

interface Flaw {
  /** 1 for pits, -1 for mounds. */
  sign: number;
  /** Half width of the widest one that counts, metres. */
  radius: number;
  depth: number;
  /** Difference between two neighbouring samples that tells it from a slope. */
  step: number;
}
/** Open ramps into underground car parks: trenches that end at a wall. */
const PIT: Flaw = { sign: 1, radius: 8, depth: 1.2, step: 1 };
/** Heaps against walls, where the LiDAR ground was filled in from something that is not ground. */
const MOUND: Flaw = { sign: -1, radius: 5, depth: 0.9, step: 0.6 };
/** The flaw is what differs this much, plus the ground around it that differs from its rims at all. */
const CORE = 0.5;
const SKIRT = 5;
const RIM = 0.02;
/** Ramps and heaps lie beside buildings, metres. Gullies, dikes and river beds are real ground. */
const BESIDE = 12;
/** No ramp is larger than this, square metres. */
const LARGEST = 2000;
/** Anything this small is a shaft or a fault of the survey, wherever it is. */
const TINY = 40;

/** Streets that really run between walls, lower than the ground beside them, and are too steep to tell by themselves. */
const CUTTINGS = new Set([
  131422246, // Carrer de Terradets
  131406167, // Carrer de Joan Boscà descends between retaining walls
  1586425139, // Carrer d'Altimira
  902143203, // the yard beside Carrer dels Obradors
  89190603, // Carrer d'Alcoi, and the street it meets
  89190633,
]);
/** A street without a steeper stretch than this in the survey runs on real ground, not across a ramp or its wall. */
const EVEN = 0.2;
/** Such a street makes a pit a cutting if this much of it runs there, metres, and nothing beside it lies this much lower. */
const ALONG = 6;
const DEEPER = 0.8;
const LISTED = 1;
const STREET = 2;
/** A street that falls off a wall here: a ramp has eaten into it. */
const BROKEN = 3;

/**
 * What closePits has to know about the nodes of a cell: open ground, and streets that may run in a cutting. `reach` is
 * how far from its middle the surfaces go.
 */
export function nodesOf(
  surfaces: Surface[],
  ways: StreetWay[],
  terrain: Terrain,
  reach = WIDE,
): { ground: Uint8Array; cuttings: Uint8Array } {
  const covered = new Uint8Array(GRID * GRID);
  for (const s of surfaces) fillRings([s.ring, ...s.holes], (i) => (covered[i] = 1));
  // Zero under buildings only: past the edge of the drawing nothing is known to stand.
  const ground = new Uint8Array(N * N).fill(1);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const [x, z] = [c - REACH, r - REACH];
      if (Math.max(Math.abs(x), Math.abs(z)) < reach) ground[r * N + c] = covered[index(x, z)]!;
    }
  const cuttings = new Uint8Array(N * N);
  for (const w of ways) {
    if (!CUTTINGS.has(w.id)) {
      if (DRIVABLE.test(w.highway)) markEven(w, terrain, cuttings);
      continue;
    }
    for (let i = 0; i + 3 < w.path.length; i += 2) {
      const [ax, az, bx, bz] = w.path.slice(i, i + 4) as [number, number, number, number];
      const length = Math.hypot(bx - ax, bz - az) || 1;
      for (let s = 0; s <= length; s += 0.5)
        for (let r = -w.width / 2; r <= w.width / 2; r += 0.5) {
          const c = Math.round(ax + ((bx - ax) * s - (bz - az) * r) / length) + REACH;
          const row = Math.round(az + ((bz - az) * s + (bx - ax) * r) / length) + REACH;
          if (Math.min(c, row) >= 0 && Math.max(c, row) < N) cuttings[row * N + c] = LISTED;
        }
    }
  }
  return { ground, cuttings };
}

/** Marks the middle of a street: STREET where the survey shows it even for four metres to each side, else BROKEN. */
function markEven({ path }: StreetWay, terrain: Terrain, cuttings: Uint8Array): void {
  const dots: { x: number; z: number; y: number }[] = [];
  for (let i = 0; i + 3 < path.length; i += 2) {
    const [ax, az, bx, bz] = path.slice(i, i + 4) as [number, number, number, number];
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, bz - az)));
    for (let k = 0; k < n; k++) {
      const [x, z] = [ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n];
      dots.push({ x, z, y: sampleTerrain(terrain, x, z) });
    }
  }
  dots.forEach(({ x, z }, i) => {
    let even = true;
    for (let k = Math.max(0, i - 4); k < Math.min(dots.length - 2, i + 3); k++)
      if (Math.abs(dots[k + 2]!.y - dots[k]!.y) > 2 * EVEN) even = false;
    const [c, r] = [Math.round(x) + REACH, Math.round(z) + REACH];
    if (Math.min(c, r) < 0 || Math.max(c, r) >= N || cuttings[r * N + c] === LISTED) return;
    if (!even) cuttings[r * N + c] = BROKEN;
    else if (!cuttings[r * N + c]) cuttings[r * N + c] = STREET;
  });
}

/** Nodes within BESIDE of a building. */
function besideBuildings(ground: Uint8Array): Uint8Array {
  const spread = (src: Uint8Array, stride: number, across: number): Uint8Array => {
    const out = new Uint8Array(src.length);
    for (let line = 0; line < N; line++)
      for (let i = 0; i < N; i++) {
        if (!src[line * across + i * stride]) continue;
        for (let k = Math.max(0, i - BESIDE); k <= Math.min(N - 1, i + BESIDE); k++)
          out[line * across + k * stride] = 1;
      }
    return out;
  };
  return spread(
    spread(
      ground.map((g) => (g ? 0 : 1)),
      1,
      N,
    ),
    N,
    1,
  );
}

/** closePits until nothing is found any more: ground that has been levelled may show a ramp that a cutting hid. */
export function levelGround(raw: Terrain, surfaces: Surface[], ways: StreetWay[]): { terrain: Terrain; pits: Pit[] } {
  let terrain = raw;
  const all: Pit[] = [];
  for (let round = 0; round < 5; round++) {
    const { ground, cuttings } = nodesOf(surfaces, ways, terrain);
    const { terrain: next, pits } = closePits(terrain, ground, cuttings);
    if (!pits.length) break;
    all.push(...pits);
    terrain = next;
  }
  return { terrain, pits: all };
}

export interface Pit {
  /** Centre of the closed area, in the cell's own coordinates. */
  x: number;
  z: number;
  /** Corrected ground in square metres and how deep it was, negative for mounds. */
  area: number;
  depth: number;
}

/** Running maximum of `sign * src` over 2 * radius + 1 samples, one line at a time. */
function extreme(src: Float32Array, stride: number, across: number, radius: number, sign: number): Float32Array {
  const out = new Float32Array(src.length);
  const queue = new Int32Array(N);
  for (let line = 0; line < N; line++) {
    const base = line * across;
    let head = 0;
    let tail = 0;
    for (let i = 0; i < N + radius; i++) {
      if (i < N) {
        const v = sign * src[base + i * stride]!;
        while (tail > head && sign * src[base + queue[tail - 1]! * stride]! <= v) tail--;
        queue[tail++] = i;
      }
      const at = i - radius;
      if (at < 0) continue;
      if (queue[head]! < at - radius) head++;
      out[base + at * stride] = src[base + queue[head]! * stride]!;
    }
  }
  return out;
}

/**
 * Returns a copy of the terrain with every pit and mound replaced by a membrane stretched between its rims. ground is
 * zero under buildings, and cuttings is set along the streets that may really run that deep between walls.
 */
export function closePits(
  terrain: Terrain,
  ground: Uint8Array,
  cuttings: Uint8Array,
): { terrain: Terrain; pits: Pit[] } {
  const pits: Pit[] = [];
  const beside = besideBuildings(ground);
  let out = level(level(terrain, ground, cuttings, beside, PIT, pits), ground, cuttings, beside, MOUND, pits);
  // What was a rim before may be the wall of a smaller pit now. Filled to the level of their rims, none is left.
  for (let pass = 0, before = -1; pass < 20 && before !== pits.length; pass++) {
    before = pits.length;
    out = level(out, ground, cuttings, beside, PIT, pits, false);
  }
  return { terrain: out, pits };
}

function level(
  terrain: Terrain,
  ground: Uint8Array,
  cuttings: Uint8Array,
  beside: Uint8Array,
  flaw: Flaw,
  found: Pit[],
  stretched = true,
): Terrain {
  const { sign, radius } = flaw;
  let closed: Float32Array = extreme(terrain, 1, N, radius, sign);
  closed = extreme(closed, N, 1, radius, sign);
  closed = extreme(closed, 1, N, radius, -sign);
  closed = extreme(closed, N, 1, radius, -sign);
  const result = terrain.slice();
  const member = new Uint8Array(N * N);
  const cells: number[] = [];
  for (let seed = 0; seed < closed.length; seed++) {
    if (member[seed] || sign * (closed[seed]! - terrain[seed]!) < flaw.depth) continue;
    cells.length = 0;
    cells.push(seed);
    member[seed] = 1;
    let depth = 0;
    let step = 0;
    let open = 0;
    let sx = 0;
    let sz = 0;
    /** Adds the neighbours of cells[from..] that are at least `least` deep; with `chase`, their neighbours too. */
    const grow = (from: number, least: number, chase: boolean) => {
      const end = cells.length;
      for (let k = from; k < (chase ? cells.length : end); k++) {
        const c = cells[k]!;
        const column = c % N;
        const row = (c - column) / N;
        for (let side = 0; side < 4; side++) {
          const nc = column + (side === 0 ? 1 : side === 1 ? -1 : 0);
          const nr = row + (side === 2 ? 1 : side === 3 ? -1 : 0);
          if (nc < 0 || nr < 0 || nc >= N || nr >= N) continue;
          const q = nr * N + nc;
          step = Math.max(step, Math.abs(terrain[q]! - terrain[c]!));
          if (member[q] || sign * (closed[q]! - terrain[q]!) < least) continue;
          member[q] = 1;
          cells.push(q);
        }
      }
      return end;
    };
    grow(0, CORE, true);
    for (const c of cells) {
      const column = c % N;
      const row = (c - column) / N;
      sx += column;
      sz += row;
      depth = Math.max(depth, sign * (closed[c]! - terrain[c]!));
      if (ground[c]) open++;
    }
    if (step < flaw.step || open < 4 || cells.length > LARGEST) continue;
    if (cells.length > TINY && !cells.some((c) => beside[c])) continue;
    if (cells.some((c) => cuttings[c] === LISTED)) continue;
    // The bottom of a cutting is its street. A ramp goes down beside it.
    let along = 0;
    let street = Infinity;
    let bottom = Infinity;
    for (const c of cells) {
      if (cuttings[c] === STREET) {
        along++;
        street = Math.min(street, terrain[c]!);
      }
      if (ground[c]) bottom = Math.min(bottom, terrain[c]!);
    }
    const broken = cells.some((c) => cuttings[c] === BROKEN);
    // A street does not climb over a heap of rubble: where it runs evenly, the height is its own.
    if (sign < 0 && along >= ALONG && !broken) continue;
    if (sign > 0 && along >= ALONG && bottom > street - DEEPER && !broken) continue;
    const core = cells.length;
    for (let ring = 0, from = 0; ring < SKIRT; ring++) from = grow(from, RIM, false);
    found.push({ x: Math.round(sx / core) - REACH, z: Math.round(sz / core) - REACH, area: open, depth: sign * depth });
    // Beside a ramp the street keeps its height: the membrane is stretched between it and the rims.
    const held = stretched && along >= ALONG && !broken;
    const fixed = (c: number) => cuttings[c] === LISTED || (held && cuttings[c] === STREET);
    for (const c of cells) result[c] = fixed(c) ? terrain[c]! : closed[c]!;
    for (let pass = 0; stretched && pass < 60; pass++) {
      for (const c of cells) {
        if (fixed(c)) continue;
        const column = c % N;
        const west = column > 0 ? c - 1 : c;
        const east = column < N - 1 ? c + 1 : c;
        const north = c >= N ? c - N : c;
        const south = c < N * (N - 1) ? c + N : c;
        const mean = (result[west]! + result[east]! + result[north]! + result[south]!) / 4;
        result[c] = result[c]! + 1.6 * (mean - result[c]!);
      }
    }
  }
  return result;
}
