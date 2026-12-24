import { type Deck, HALF, KERB, type StreetWay } from "@arraona/shared";
import type { Sink } from "./buildings/walls";
import { LAYER, RAIL, makeFrame, pack } from "./buildings/writers";
import type { DecalPart } from "./ground/decals";
import type { Lanes } from "./ground/lanes";
import type { Layer } from "./ground/layer";
import type { Part } from "./ground/geometry/surfaces";

/** Walls along both edges, metres. */
const PARAPET = 0.25;
/** The road goes on for more than this under the ends of the bridge, metres. */
const OVERLAP = 0.25;
/** Kerbstones between the carriageway and a walkway. */
const STONE = 0.15;
const CONCRETE = pack(0xa9a59b, LAYER.concrete);
/** The railings of a footbridge stand on a low edge, metres. */
const CURB = 0.12;
/** A lower parapet than this is solid on a footbridge too: water slides are built like that. */
const RAILED = 0.5;
const STEEL = 0x4c5154;
/** Paint stays this far above the asphalt. */
const LIFT = 0.006;
const LINE = 0.12;
const DASH = [2, 5.5] as const;

type Point = [x: number, y: number, z: number];

/** A cross-section: the centre line and the unit vector to its left, stretched so that bends keep their width. */
interface Row {
  x: number;
  y: number;
  z: number;
  lx: number;
  lz: number;
  /** Metres from the beginning. */
  along: number;
}

function rowsOf({ path }: Deck): Row[] {
  const count = path.length / 3;
  const rows: Row[] = [];
  let along = 0;
  for (let i = 0; i < count; i++) {
    const [x, y, z] = [path[i * 3]!, path[i * 3 + 1]!, path[i * 3 + 2]!];
    const direction = (from: number) => {
      const dx = path[from * 3 + 3]! - path[from * 3]!;
      const dz = path[from * 3 + 5]! - path[from * 3 + 2]!;
      const length = Math.hypot(dx, dz);
      return [dx / length, dz / length, length] as const;
    };
    const [ax, az] = direction(Math.max(0, i - 1));
    const [bx, bz] = direction(Math.min(count - 2, i));
    if (i > 0) along += direction(i - 1)[2];
    // Left of the way one goes: north for whoever heads east.
    const square = (ax + bx) ** 2 + (az + bz) ** 2;
    rows.push({ x, y, z, lx: ((az + bz) * 2) / square, lz: (-(ax + bx) * 2) / square, along });
  }
  return rows;
}

const at = (row: Row, left: number, up: number): Point => [row.x + row.lx * left, row.y + up, row.z + row.lz * left];

/** Outer edges of the walkways, left and right, as metres to the left of the centre line. */
const edgesOf = ({ width, walks }: Deck) => [width / 2 + walks[0], -width / 2 - walks[1]] as const;

/** Four corners, counter-clockwise from the side one can see. */
type Quad = [Point, Point, Point, Point];

/** Everything that is not road or walkway: slab, parapets of some height and pillars. */
function structure(deck: Deck, parapet: number, groundHeight: (x: number, z: number) => number): Quad[] {
  const rows = rowsOf(deck);
  const [left, right] = edgesOf(deck);
  const quads: Quad[] = [];
  const top = (deck.walks[0] > 0 || deck.walks[1] > 0 ? KERB : 0) + parapet;
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i]!;
    const b = rows[i + 1]!;
    // The left side seen from outside runs from b to a, the right side from a to b.
    const l = left + PARAPET;
    const r = right - PARAPET;
    quads.push([at(b, l, -deck.thickness), at(a, l, -deck.thickness), at(a, l, top), at(b, l, top)]);
    quads.push([at(a, r, -deck.thickness), at(b, r, -deck.thickness), at(b, r, top), at(a, r, top)]);
    quads.push([at(a, left, 0), at(b, left, 0), at(b, left, top), at(a, left, top)]);
    quads.push([at(b, right, 0), at(a, right, 0), at(a, right, top), at(b, right, top)]);
    quads.push([at(a, left, top), at(b, left, top), at(b, l, top), at(a, l, top)]);
    quads.push([at(b, right, top), at(a, right, top), at(a, r, top), at(b, r, top)]);
    quads.push([
      at(a, l, -deck.thickness),
      at(b, l, -deck.thickness),
      at(b, r, -deck.thickness),
      at(a, r, -deck.thickness),
    ]);
  }
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  for (const [inner, outer] of [
    [left, left + PARAPET],
    [right - PARAPET, right],
  ] as const) {
    const [low, high] = [Math.min(inner, outer), Math.max(inner, outer)];
    quads.push([
      at(first, high, -deck.thickness),
      at(first, low, -deck.thickness),
      at(first, low, top),
      at(first, high, top),
    ]);
    quads.push([
      at(last, low, -deck.thickness),
      at(last, high, -deck.thickness),
      at(last, high, top),
      at(last, low, top),
    ]);
  }
  for (const { x, z, along, across } of deck.piers) {
    const { row, y } = nearest(rows, x, z);
    const length = Math.hypot(row.lx, row.lz);
    // Half sizes to the left of the path and along it.
    const [ux, uz] = [((row.lx / length) * across) / 2, ((row.lz / length) * across) / 2];
    const [wx, wz] = [((-row.lz / length) * along) / 2, ((row.lx / length) * along) / 2];
    const foot =
      Math.min(
        ...[
          [1, 1],
          [1, -1],
          [-1, 1],
          [-1, -1],
        ].map(([p, q]) => groundHeight(x + ux * p! + wx * q!, z + uz * p! + wz * q!)),
      ) - 0.5;
    const head = y - deck.thickness;
    const ring = [
      [1, 1],
      [1, -1],
      [-1, -1],
      [-1, 1],
    ].map(([p, q]): [number, number] => [x + ux * p! + wx * q!, z + uz * p! + wz * q!]);
    ring.forEach(([px, pz], k) => {
      const [qx, qz] = ring[(k + 1) % 4]!;
      const quad: Quad = [
        [px, foot, pz],
        [qx, foot, qz],
        [qx, head, qz],
        [px, head, pz],
      ];
      // Away from the middle of the pillar.
      const outward = (qz - pz) * -(px + qx - 2 * x) + (qx - px) * (pz + qz - 2 * z);
      quads.push(outward > 0 ? quad : [quad[1], quad[0], quad[3], quad[2]]);
    });
  }
  return quads;
}

/** Closest point of the centre line: how far to its left and past the ends, its height, and the row before it. */
function nearest(rows: readonly Row[], x: number, z: number) {
  let best = Infinity;
  let left = 0;
  let y = 0;
  let row = rows[0]!;
  let beyond = 0;
  let along = 0;
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = rows[i]!;
    const b = rows[i + 1]!;
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const length = Math.hypot(dx, dz);
    const t = ((x - a.x) * dx + (z - a.z) * dz) / (length * length);
    const k = Math.min(1, Math.max(0, t));
    const distance = Math.hypot(x - a.x - dx * k, z - a.z - dz * k);
    if (distance >= best) continue;
    best = distance;
    left = ((x - a.x) * dz - (z - a.z) * dx) / length;
    y = a.y + (b.y - a.y) * k;
    row = a;
    beyond = Math.abs(t - k) * length;
    along = a.along + length * k;
  }
  return { left, y, row, beyond, along };
}

/** Slab, parapets and pillars. */
export function addDeck({ solid, rail }: Sink, deck: Deck, groundHeight: (x: number, z: number) => number) {
  const railed = deck.foot && deck.parapet > RAILED;
  if (railed) {
    const rows = rowsOf(deck);
    const [left, right] = edgesOf(deck);
    for (let i = 0; i + 1 < rows.length; i++) {
      for (const edge of [left + PARAPET / 2, right - PARAPET / 2]) {
        const a = at(rows[i]!, edge, CURB);
        const b = at(rows[i + 1]!, edge, CURB);
        const frame = makeFrame(a[0], a[2], b[0], b[2]);
        rail.panel(frame, 0, 0, frame.length, 0, a[1], deck.parapet - CURB, RAIL.bars, STEEL, b[1] - a[1]);
      }
    }
  }
  for (const [a, b, c, d] of structure(deck, railed ? CURB : deck.parapet, groundHeight)) {
    const ux = b[0] - a[0],
      uy = b[1] - a[1],
      uz = b[2] - a[2];
    const wx = d[0] - a[0],
      wy = d[1] - a[1],
      wz = d[2] - a[2];
    const nx = uy * wz - uz * wy,
      ny = uz * wx - ux * wz,
      nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1;
    // Metres along the first side and across it.
    const side = Math.hypot(ux, uy, uz) || 1;
    const uv = (p: Point) => {
      const px = p[0] - a[0],
        py = p[1] - a[1],
        pz = p[2] - a[2];
      const u = (px * ux + py * uy + pz * uz) / side;
      return [u, Math.sqrt(Math.max(0, px * px + py * py + pz * pz - u * u))];
    };
    solid.triangle([...a, ...b, ...c], nx / l, ny / l, nz / l, [...uv(a), ...uv(b), ...uv(c)], CONCRETE);
    solid.triangle([...a, ...c, ...d], nx / l, ny / l, nz / l, [...uv(a), ...uv(c), ...uv(d)], CONCRETE);
  }
}

/** Road, walkways, kerbs and paint. (east, north) is the middle of the cell. */
export function deckParts(
  deck: Deck,
  way: Pick<StreetWay, "lanes" | "oneway"> | undefined,
  lanes: Lanes,
  east: number,
  north: number,
): { layer: Layer; part: Part | DecalPart }[] {
  const rows = rowsOf(deck);
  const half = deck.width / 2;
  const parts: { layer: Layer; part: Part | DecalPart }[] = [];

  /** A band between two lines along the deck: metres to the left of the centre and above the asphalt. */
  const band = (
    list: readonly Row[],
    from: [left: number, up: number],
    to: [left: number, up: number],
    uv: (p: Point, row: Row, end: 0 | 1) => [number, number],
  ) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const rise = to[1] - from[1];
    const run = Math.hypot(rise, to[0] - from[0]);
    list.forEach((row, i) => {
      const length = Math.hypot(row.lx, row.lz);
      for (const [end, [left, up]] of [
        [0, from],
        [1, to],
      ] as const) {
        const p = at(row, left, up);
        positions.push(...p);
        // Seen from the right of from -> to: up for a band that goes to the left.
        const side = -rise / run;
        normals.push(
          (row.lx / length) * side * 32767,
          (Math.abs(to[0] - from[0]) / run) * 32767,
          (row.lz / length) * side * 32767,
          0,
        );
        uvs.push(...uv(p, row, end));
      }
      if (i === 0) return;
      const k = i * 2;
      indices.push(k - 2, k, k + 1, k - 2, k + 1, k - 1);
    });
    return {
      positions: new Float32Array(positions),
      normals: new Int16Array(normals),
      uvs: new Float32Array(uvs),
      indices: new Uint32Array(indices),
    };
  };
  const onMap = (p: Point): [number, number] => [p[0] + east, north - p[2]];

  const road = band(rows, [-half, 0], [half, 0], onMap);
  if (deck.foot) return [{ layer: "concrete", part: road }];
  const laneData = new Float32Array((road.positions.length / 3) * 2);
  for (let i = 0; i < laneData.length / 2; i++) {
    lanes.locate(road.positions[i * 3]!, -road.positions[i * 3 + 2]!);
    laneData[i * 2] = lanes.u;
    laneData[i * 2 + 1] = lanes.weight;
  }
  parts.push({ layer: "asphalt", part: { ...road, lanes: laneData } });

  deck.walks.forEach((walk, side) => {
    if (walk <= 0) return;
    const sign = side === 0 ? 1 : -1;
    const strip = (a: number, ya: number, b: number, yb: number, uv: Parameters<typeof band>[3]) =>
      sign > 0
        ? band(rows, [a, ya], [b, yb], uv)
        : band(rows, [-b, yb], [-a, ya], (p, row, end) => uv(p, row, end ? 0 : 1));
    parts.push({ layer: "concrete", part: strip(half + STONE, KERB, half + walk, KERB, onMap) });
    parts.push({
      layer: "kerb",
      part: strip(half, KERB, half + STONE, KERB, (_, row, end) => [row.along, end ? 0 : STONE]),
    });
    parts.push({
      layer: "kerb",
      part: strip(half, 0, half, KERB, (_, row, end) => [row.along, end ? STONE + 0.02 : STONE + 0.02 + KERB]),
    });
  });

  /** Paint `left` metres from the centre, from one point along to another. */
  const paint = (left: number, from: number, to: number) => {
    const list: Row[] = [];
    const cut = (along: number): Row => {
      let i = 0;
      while (i + 2 < rows.length && rows[i + 1]!.along < along) i++;
      const a = rows[i]!;
      const b = rows[i + 1]!;
      const t = (along - a.along) / (b.along - a.along);
      const mix = (p: number, q: number) => p + (q - p) * t;
      return { x: mix(a.x, b.x), y: mix(a.y, b.y), z: mix(a.z, b.z), lx: mix(a.lx, b.lx), lz: mix(a.lz, b.lz), along };
    };
    list.push(cut(from));
    for (const row of rows) if (row.along > from && row.along < to) list.push(row);
    list.push(cut(to));
    const part = band(list, [left - LINE / 2, LIFT], [left + LINE / 2, LIFT], (_, row, end) => [
      row.along,
      end ? LINE / 2 : -LINE / 2,
    ]);
    const data = new Float32Array((part.positions.length / 3) * 4);
    for (let i = 0; i < data.length; i += 4) data[i] = LINE / 2;
    parts.push({ layer: "marking", part: { ...part, data } });
  };
  const length = rows[rows.length - 1]!.along;
  if (half > 3) for (const sign of [1, -1]) paint(sign * (half - 0.25), 0, length);
  const count = way?.lanes ?? 1;
  for (let k = 1; k < count; k++) {
    const left = half - (deck.width * k) / count;
    // Between the two directions the line is closed.
    if (!way?.oneway && k * 2 === count && count > 2) paint(left, 0, length);
    else for (let s = 0; s < length; s += DASH[0] + DASH[1]) paint(left, s, Math.min(length, s + DASH[0]));
  }
  return parts;
}

/** What a wheel, a foot or a falling person touches. */
export function deckCollision(
  deck: Deck,
  groundHeight: (x: number, z: number) => number,
): { positions: number[]; indices: number[] } {
  const positions: number[] = [];
  const indices: number[] = [];
  const add = ([a, b, c, d]: Quad) => {
    const k = positions.length / 3;
    positions.push(...a, ...b, ...c, ...d);
    indices.push(k, k + 1, k + 2, k, k + 2, k + 3);
  };
  for (const quad of structure(deck, deck.parapet, groundHeight)) add(quad);
  const rows = rowsOf(deck);
  const [left, right] = edgesOf(deck);
  const half = deck.width / 2;
  /** The kerb is a slope here too, as on the ground: a wheel meets no wall. */
  const profile: [number, number][] = [[right, right < -half ? KERB : 0]];
  if (right < -half) profile.push([-half - 0.07, KERB]);
  profile.push([-half, 0], [half, 0]);
  if (left > half) profile.push([half + 0.07, KERB], [left, KERB]);
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let k = 0; k + 1 < profile.length; k++) {
      const [p, q] = [profile[k]!, profile[k + 1]!];
      if (p[0] === q[0]) continue;
      add([at(rows[i]!, ...p), at(rows[i + 1]!, ...p), at(rows[i + 1]!, ...q), at(rows[i]!, ...q)]);
    }
  }
  return { positions, indices };
}

/** For questions about heights while the game runs. */
export class DeckHeights {
  private readonly rows: Row[];
  private readonly left: number;
  private readonly right: number;
  private readonly half: number;
  private readonly box: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];

  /** (x, z): middle of the cell, to answer in map coordinates. */
  constructor(deck: Deck, x: number, z: number) {
    this.rows = rowsOf(deck).map((row) => ({ ...row, x: row.x + x, z: row.z + z }));
    [this.left, this.right] = edgesOf(deck);
    this.half = deck.width / 2;
    const reach = this.left - this.right;
    for (const row of this.rows) {
      this.box[0] = Math.min(this.box[0], row.x - reach);
      this.box[1] = Math.min(this.box[1], row.z - reach);
      this.box[2] = Math.max(this.box[2], row.x + reach);
      this.box[3] = Math.max(this.box[3], row.z + reach);
    }
  }

  private far(x: number, z: number): boolean {
    const [x0, z0, x1, z1] = this.box;
    return x < x0 || x > x1 || z < z0 || z > z1;
  }

  /** Height of the road or the walkway at a point of the map, or -Infinity beside the bridge. */
  at(x: number, z: number): number {
    if (this.far(x, z)) return -Infinity;
    const { left, y, beyond } = nearest(this.rows, x, z);
    if (beyond > 0.01 || left > this.left || left < this.right) return -Infinity;
    return Math.abs(left) > this.half ? y + KERB : y;
  }

  /** Height of the asphalt above whatever lies under the bridge, or Infinity beside it. */
  over(x: number, z: number): number {
    if (this.far(x, z)) return Infinity;
    const { left, y, along } = nearest(this.rows, x, z);
    const inside = along > OVERLAP && along < this.rows[this.rows.length - 1]!.along - OVERLAP;
    return inside && left < this.left + PARAPET && left > this.right - PARAPET ? y : Infinity;
  }
}
