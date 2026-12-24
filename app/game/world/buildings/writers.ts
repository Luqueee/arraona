import type { Attribute, Chunked } from "../chunked";

/** Texture array layers, in the order `textures.ts` loads them. The rest are drawn by the shaders. */
export const LAYER = {
  plaster: 0,
  roughPlaster: 1,
  brick: 2,
  oldBrick: 3,
  stone: 4,
  concrete: 5,
  tile: 6,
  paving: 7,
  metal: 8,
  tintedGlass: 248,
  millenium: 249,
  curtain: 250,
  fabric: 251,
  aircon: 252,
  iron: 253,
  sign: 254,
  plain: 255,
} as const;

/** 0xRRGGBB plus an 8-bit payload, laid out so the bytes read back as r, g, b, payload. */
export const pack = (rgb: number, payload = 0) =>
  (((rgb >> 16) & 255) | (rgb & 0xff00) | ((rgb & 255) << 16) | ((payload & 255) << 24)) >>> 0;

const packNormal = (x: number, y: number, z: number) =>
  ((Math.round(x * 127) & 255) | ((Math.round(y * 127) & 255) << 8) | ((Math.round(z * 127) & 255) << 16)) >>> 0;

const u16 = (v: number) => (v < 0 ? 0 : v > 65535 ? 65535 : Math.round(v));
const mm = (metres: number) => u16(metres * 1000);
/** Heights that may be negative travel as centimetres above -300 m. */
const cm = (metres: number) => u16((metres + 300) * 100);

/** A wall seen from outside: `t` runs left to right, `n` points out, both unit length on the ground plane. */
export interface Frame {
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  length: number;
}

export function makeFrame(ax: number, az: number, bx: number, bz: number): Frame {
  const length = Math.hypot(bx - ax, bz - az) || 1e-6;
  const tx = (bx - ax) / length;
  const tz = (bz - az) / length;
  return { x: ax, z: az, tx, tz, nx: -tz, nz: tx, length };
}

function grow<T extends Float32Array | Uint16Array | Uint32Array>(source: T, size: number): T {
  const next = new (source.constructor as new (n: number) => T)(size);
  next.set(source as never);
  return next;
}

abstract class Writer {
  vertices = 0;
  protected position = new Float32Array(3 * 1024);
  protected normal = new Uint32Array(1024);
  protected uv = new Float32Array(2 * 1024);
  protected indices = new Uint32Array(3 * 1024);
  indexCount = 0;
  protected capacity = 1024;

  protected resize(capacity: number) {
    this.position = grow(this.position, capacity * 3);
    this.normal = grow(this.normal, capacity);
    this.uv = grow(this.uv, capacity * 2);
  }

  protected reserve(vertices: number, indices: number) {
    if (this.vertices + vertices > this.capacity) {
      this.capacity = Math.max(this.capacity * 2, this.vertices + vertices);
      this.resize(this.capacity);
    }
    if (this.indexCount + indices > this.indices.length) {
      this.indices = grow(this.indices, Math.max(this.indices.length * 2, this.indexCount + indices));
    }
  }

  protected put(x: number, y: number, z: number, normal: number, u: number, v: number) {
    const i = this.vertices++;
    this.position[i * 3] = x;
    this.position[i * 3 + 1] = y;
    this.position[i * 3 + 2] = z;
    this.normal[i] = normal;
    this.uv[i * 2] = u;
    this.uv[i * 2 + 1] = v;
    return i;
  }

  /** Two triangles over the last four vertices, given counter-clockwise. */
  protected face4() {
    const b = this.vertices - 4;
    const n = this.indexCount;
    this.indices[n] = b;
    this.indices[n + 1] = b + 1;
    this.indices[n + 2] = b + 2;
    this.indices[n + 3] = b;
    this.indices[n + 4] = b + 2;
    this.indices[n + 5] = b + 3;
    this.indexCount += 6;
  }

  protected face3() {
    const b = this.vertices - 3;
    const n = this.indexCount;
    this.indices[n] = b;
    this.indices[n + 1] = b + 1;
    this.indices[n + 2] = b + 2;
    this.indexCount += 3;
  }

  get triangles() {
    return this.indexCount / 3;
  }

  /** Grows `box` (lowest corner, highest corner) by the vertices from `first` on. */
  extend(box: number[], first: number) {
    for (let i = first * 3; i < this.vertices * 3; i += 3) {
      for (let axis = 0; axis < 3; axis++) {
        const v = this.position[i + axis]!;
        if (v < box[axis]!) box[axis] = v;
        if (v > box[axis + 3]!) box[axis + 3] = v;
      }
    }
  }

  protected attributes(): Attribute[] {
    const n = this.vertices;
    return [
      { name: "position", array: this.position.slice(0, n * 3), size: 3, normalized: false },
      { name: "normal", array: new Int8Array(this.normal.slice(0, n).buffer), size: 4, normalized: true },
      { name: "uv", array: this.uv.slice(0, n * 2), size: 2, normalized: false },
    ];
  }

  /** Everything written so far. The pieces are the caller's: it knows where they begin. */
  build(ranges = new Uint32Array(), boxes = new Float32Array()): Chunked | null {
    if (this.indexCount === 0) return null;
    return { attributes: this.attributes(), index: this.indices.slice(0, this.indexCount), ranges, boxes };
  }
}

const bytes = (name: string, source: Uint32Array, n: number): Attribute => ({
  name,
  array: new Uint8Array(source.slice(0, n).buffer),
  size: 4,
  normalized: true,
});
const shorts = (name: string, source: Uint16Array, n: number): Attribute => ({
  name,
  array: source.slice(0, n * 4),
  size: 4,
  normalized: false,
});

/** What the facade shader draws inside each cell of a panel. */
export const OPENING = {
  none: 0,
  casement: 1,
  balconyDoor: 2,
  sliding: 3,
  shop: 4,
  blind: 5,
  door: 6,
  garage: 7,
  glazing: 8,
  church: 9,
  belfry: 10,
  factory: 11,
  glassDoor: 12,
} as const;
export type Opening = (typeof OPENING)[keyof typeof OPENING];

export const SHUTTER = { none: 0, roller: 1, leaves: 2, cord: 3 } as const;

/** Facade parameters shared by every vertex of a quad. Lengths in metres, heights measured from the panel's v = 0. */
export interface Panel {
  cellW: number;
  cellH: number;
  openW: number;
  openH: number;
  sill: number;
  reveal: number;
  arch: number;
  type: Opening;
  ground: number;
  top: number;
  plinth: number;
  seed: number;
  /** Payload: texture layer. */
  wall: number;
  /** Payload: width of the stone surround in units of 2 mm. */
  trim: number;
  /** Payload: share of cells whose shutter or blind is down. */
  frame: number;
  /** Payload: SHUTTER. */
  shutter: number;
}

export class FacadeWriter extends Writer {
  private cell = new Uint16Array(4 * 1024);
  private open = new Uint16Array(4 * 1024);
  private misc = new Uint16Array(4 * 1024);
  private wall = new Uint32Array(1024);
  private trim = new Uint32Array(1024);
  private frame = new Uint32Array(1024);
  private shutter = new Uint32Array(1024);

  protected override resize(capacity: number) {
    super.resize(capacity);
    this.cell = grow(this.cell, capacity * 4);
    this.open = grow(this.open, capacity * 4);
    this.misc = grow(this.misc, capacity * 4);
    this.wall = grow(this.wall, capacity);
    this.trim = grow(this.trim, capacity);
    this.frame = grow(this.frame, capacity);
    this.shutter = grow(this.shutter, capacity);
  }

  private stamp(p: Panel, first: number, count: number) {
    const cellW = mm(p.cellW),
      cellH = mm(p.cellH),
      openW = mm(p.openW),
      openH = mm(p.openH);
    const sill = mm(p.sill),
      reveal = mm(p.reveal),
      arch = mm(p.arch);
    const ground = cm(p.ground),
      top = cm(p.top),
      plinth = cm(p.plinth),
      seed = p.seed & 0xffff;
    for (let i = first; i < first + count; i++) {
      const k = i * 4;
      this.cell[k] = cellW;
      this.cell[k + 1] = cellH;
      this.cell[k + 2] = openW;
      this.cell[k + 3] = openH;
      this.open[k] = sill;
      this.open[k + 1] = reveal;
      this.open[k + 2] = arch;
      this.open[k + 3] = p.type;
      this.misc[k] = ground;
      this.misc[k + 1] = top;
      this.misc[k + 2] = plinth;
      this.misc[k + 3] = seed;
      this.wall[i] = p.wall;
      this.trim[i] = p.trim;
      this.frame[i] = p.frame;
      this.shutter[i] = p.shutter;
    }
  }

  /** Wall between `u0` and `u1`, from `bottom` to a top that may slope from `topA` to `topB`. v = 0 at `base`. */
  quad(f: Frame, u0: number, u1: number, bottom: number, topA: number, topB: number, base: number, p: Panel, out = 0) {
    this.reserve(4, 6);
    const n = packNormal(f.nx, 0, f.nz);
    const ox = f.x + f.nx * out;
    const oz = f.z + f.nz * out;
    const ax = ox + f.tx * u0;
    const az = oz + f.tz * u0;
    const bx = ox + f.tx * u1;
    const bz = oz + f.tz * u1;
    const first = this.vertices;
    this.put(ax, bottom, az, n, 0, bottom - base);
    this.put(bx, bottom, bz, n, u1 - u0, bottom - base);
    this.put(bx, topB, bz, n, u1 - u0, topB - base);
    this.put(ax, topA, az, n, 0, topA - base);
    this.stamp(p, first, 4);
    this.face4();
  }

  protected override attributes() {
    const n = this.vertices;
    return [
      ...super.attributes(),
      shorts("aCell", this.cell, n),
      shorts("aOpen", this.open, n),
      shorts("aMisc", this.misc, n),
      bytes("aWall", this.wall, n),
      bytes("aTrim", this.trim, n),
      bytes("aFrame", this.frame, n),
      bytes("aShutter", this.shutter, n),
    ];
  }
}

/** Faces of a box in a wall frame. */
export const FACE = { front: 1, top: 2, bottom: 4, left: 8, right: 16, back: 32 } as const;
export const ATTACHED = FACE.front | FACE.top | FACE.bottom | FACE.left | FACE.right;
export const STANDING = FACE.front | FACE.top | FACE.left | FACE.right | FACE.back;

export class SolidWriter extends Writer {
  private color = new Uint32Array(1024);

  protected override resize(capacity: number) {
    super.resize(capacity);
    this.color = grow(this.color, capacity);
  }

  private vertex(x: number, y: number, z: number, normal: number, u: number, v: number, color: number) {
    this.color[this.put(x, y, z, normal, u, v)] = color;
  }

  /**
   * Quad in a wall frame. Corners are (along, height, out) triples, counter-clockwise from the visible side.
   * `uvs` holds four (u, v) pairs.
   */
  quad(f: Frame, c: readonly number[], uvs: readonly number[], color: number) {
    this.reserve(4, 6);
    const e1u = c[3]! - c[0]!;
    const e1y = c[4]! - c[1]!;
    const e1d = c[5]! - c[2]!;
    const e2u = c[9]! - c[0]!;
    const e2y = c[10]! - c[1]!;
    const e2d = c[11]! - c[2]!;
    // (t, up, n) is right-handed, so the cross product carries over component by component.
    let nu = e1y * e2d - e1d * e2y;
    let ny = e1d * e2u - e1u * e2d;
    let nd = e1u * e2y - e1y * e2u;
    const l = Math.hypot(nu, ny, nd) || 1;
    nu /= l;
    ny /= l;
    nd /= l;
    const n = packNormal(f.tx * nu + f.nx * nd, ny, f.tz * nu + f.nz * nd);
    for (let i = 0; i < 4; i++) {
      const u = c[i * 3]!;
      const d = c[i * 3 + 2]!;
      this.vertex(
        f.x + f.tx * u + f.nx * d,
        c[i * 3 + 1]!,
        f.z + f.tz * u + f.nz * d,
        n,
        uvs[i * 2]!,
        uvs[i * 2 + 1]!,
        color,
      );
    }
    this.face4();
  }

  private side(f: Frame, n: number, c: number, a: readonly number[], u0: number, v0: number, u1: number, v1: number) {
    for (let i = 0; i < 4; i++) {
      const u = a[i * 3]!;
      const d = a[i * 3 + 2]!;
      const right = i === 1 || i === 2;
      this.vertex(
        f.x + f.tx * u + f.nx * d,
        a[i * 3 + 1]!,
        f.z + f.tz * u + f.nz * d,
        n,
        right ? u1 : u0,
        i > 1 ? v1 : v0,
        c,
      );
    }
    this.face4();
  }

  /** Box between two extents along the wall, in height and outwards. UVs in metres. */
  box(
    f: Frame,
    u0: number,
    u1: number,
    y0: number,
    y1: number,
    d0: number,
    d1: number,
    color: number,
    faces: number = ATTACHED,
  ) {
    this.reserve(24, 36);
    const s = this.corners;
    if (faces & FACE.front) {
      s[0] = u0;
      s[1] = y0;
      s[2] = d1;
      s[3] = u1;
      s[4] = y0;
      s[5] = d1;
      s[6] = u1;
      s[7] = y1;
      s[8] = d1;
      s[9] = u0;
      s[10] = y1;
      s[11] = d1;
      this.side(f, packNormal(f.nx, 0, f.nz), color, s, u0, y0, u1, y1);
    }
    if (faces & FACE.back) {
      s[0] = u1;
      s[1] = y0;
      s[2] = d0;
      s[3] = u0;
      s[4] = y0;
      s[5] = d0;
      s[6] = u0;
      s[7] = y1;
      s[8] = d0;
      s[9] = u1;
      s[10] = y1;
      s[11] = d0;
      this.side(f, packNormal(-f.nx, 0, -f.nz), color, s, u0, y0, u1, y1);
    }
    if (faces & FACE.top) {
      s[0] = u0;
      s[1] = y1;
      s[2] = d1;
      s[3] = u1;
      s[4] = y1;
      s[5] = d1;
      s[6] = u1;
      s[7] = y1;
      s[8] = d0;
      s[9] = u0;
      s[10] = y1;
      s[11] = d0;
      this.side(f, packNormal(0, 1, 0), color, s, u0, d1, u1, d0);
    }
    if (faces & FACE.bottom) {
      s[0] = u0;
      s[1] = y0;
      s[2] = d0;
      s[3] = u1;
      s[4] = y0;
      s[5] = d0;
      s[6] = u1;
      s[7] = y0;
      s[8] = d1;
      s[9] = u0;
      s[10] = y0;
      s[11] = d1;
      this.side(f, packNormal(0, -1, 0), color, s, u0, d0, u1, d1);
    }
    if (faces & FACE.left) {
      s[0] = u0;
      s[1] = y0;
      s[2] = d0;
      s[3] = u0;
      s[4] = y0;
      s[5] = d1;
      s[6] = u0;
      s[7] = y1;
      s[8] = d1;
      s[9] = u0;
      s[10] = y1;
      s[11] = d0;
      this.side(f, packNormal(-f.tx, 0, -f.tz), color, s, d0, y0, d1, y1);
    }
    if (faces & FACE.right) {
      s[0] = u1;
      s[1] = y0;
      s[2] = d1;
      s[3] = u1;
      s[4] = y0;
      s[5] = d0;
      s[6] = u1;
      s[7] = y1;
      s[8] = d0;
      s[9] = u1;
      s[10] = y1;
      s[11] = d1;
      this.side(f, packNormal(f.tx, 0, f.tz), color, s, d1, y0, d0, y1);
    }
  }
  private readonly corners = new Array<number>(12).fill(0);

  /**
   * Profile of (out, height) points, listed bottom to top, swept along a wall of length `L`.
   * `a` and `b` are 1 where the moulding turns an outer corner, 0 where it stops flush.
   */
  moulding(f: Frame, L: number, a: number, b: number, profile: readonly number[], color: number) {
    const s = this.corners;
    for (let i = 0; i + 3 < profile.length; i += 2) {
      const d0 = profile[i]!;
      const y0 = profile[i + 1]!;
      const d1 = profile[i + 2]!;
      const y1 = profile[i + 3]!;
      s[0] = -a * d0;
      s[1] = y0;
      s[2] = d0;
      s[3] = L + b * d0;
      s[4] = y0;
      s[5] = d0;
      s[6] = L + b * d1;
      s[7] = y1;
      s[8] = d1;
      s[9] = -a * d1;
      s[10] = y1;
      s[11] = d1;
      const run = Math.hypot(d1 - d0, y1 - y0);
      this.quad(f, s, [0, 0, L, 0, L, run, 0, run], color);
      // Flush ends are closed back to the wall.
      if (y1 - y0 < 1e-3) continue;
      if (!a) this.quad(f, [0, y0, 0, 0, y0, d0, 0, y1, d1, 0, y1, 0], [0, 0, d0, 0, d1, run, 0, run], color);
      if (!b) this.quad(f, [L, y0, d0, L, y0, 0, L, y1, 0, L, y1, d1], [0, 0, d0, 0, d1, run, 0, run], color);
    }
  }

  /** Upright half cylinder standing `d` in front of a wall, shaded smooth. */
  pipe(f: Frame, u: number, d: number, radius: number, y0: number, y1: number, color: number) {
    this.reserve(10, 24);
    const first = this.vertices;
    for (let i = 0; i <= 4; i++) {
      const a = (i / 4 - 0.5) * Math.PI;
      const s = Math.sin(a);
      const c = Math.cos(a);
      const n = packNormal(f.tx * s + f.nx * c, 0, f.tz * s + f.nz * c);
      const x = f.x + f.tx * (u + s * radius) + f.nx * (d + c * radius);
      const z = f.z + f.tz * (u + s * radius) + f.nz * (d + c * radius);
      this.vertex(x, y0, z, n, 0, y0, color);
      this.vertex(x, y1, z, n, 0, y1, color);
    }
    for (let i = 0; i < 4; i++) {
      const b = first + i * 2;
      const n = this.indexCount;
      this.indices[n] = b;
      this.indices[n + 1] = b + 2;
      this.indices[n + 2] = b + 3;
      this.indices[n + 3] = b;
      this.indices[n + 4] = b + 3;
      this.indices[n + 5] = b + 1;
      this.indexCount += 6;
    }
  }

  /** World-space triangle; normal given because roof triangles share a plane. */
  triangle(p: readonly number[], nx: number, ny: number, nz: number, uvs: readonly number[], color: number) {
    this.reserve(3, 3);
    const n = packNormal(nx, ny, nz);
    for (let i = 0; i < 3; i++)
      this.vertex(p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, n, uvs[i * 2]!, uvs[i * 2 + 1]!, color);
    this.face3();
  }

  protected override attributes() {
    return [...super.attributes(), bytes("aColor", this.color, this.vertices)];
  }
}

export const RAIL = { bars: 0, ornate: 1, horizontal: 2, glass: 3, aerial: 4, balusters: 5 } as const;
export type Rail = (typeof RAIL)[keyof typeof RAIL];

/** Flat quads whose ironwork is drawn by the rail shader. */
export class RailWriter extends Writer {
  private rail = new Uint16Array(4 * 1024);
  private color = new Uint32Array(1024);

  protected override resize(capacity: number) {
    super.resize(capacity);
    this.rail = grow(this.rail, capacity * 4);
    this.color = grow(this.color, capacity);
  }

  /** Upright panel from (u0, d0) to (u1, d1) in a wall frame, whose foot rises by `rise` on the way. */
  panel(
    f: Frame,
    u0: number,
    d0: number,
    u1: number,
    d1: number,
    y: number,
    height: number,
    style: Rail,
    color: number,
    rise = 0,
  ) {
    this.reserve(4, 6);
    const ax = f.x + f.tx * u0 + f.nx * d0;
    const az = f.z + f.tz * u0 + f.nz * d0;
    const bx = f.x + f.tx * u1 + f.nx * d1;
    const bz = f.z + f.tz * u1 + f.nz * d1;
    const w = Math.hypot(bx - ax, bz - az);
    if (w < 0.05) return;
    const n = packNormal(-(bz - az) / w, 0, (bx - ax) / w);
    const first = this.vertices;
    this.put(ax, y, az, n, 0, 0);
    this.put(bx, y + rise, bz, n, w, 0);
    // Headroom, so the filtered edge of the handrail is not cut off by the quad.
    const top = height + 0.08;
    this.put(bx, y + rise + top, bz, n, w, top);
    this.put(ax, y + top, az, n, 0, top);
    for (let i = first; i < first + 4; i++) {
      this.rail[i * 4] = mm(w);
      this.rail[i * 4 + 1] = mm(height);
      this.rail[i * 4 + 2] = style;
      this.rail[i * 4 + 3] = 0;
      this.color[i] = color;
    }
    this.face4();
  }

  protected override attributes() {
    return [
      ...super.attributes(),
      shorts("aRail", this.rail, this.vertices),
      bytes("aColor", this.color, this.vertices),
    ];
  }
}
