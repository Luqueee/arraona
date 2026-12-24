import type { BuildingPart } from "../../contracts";
import shopFronts from "./shop-fronts.json";
import type { Kind, Style } from "./style";
import {
  ATTACHED,
  FACE,
  LAYER,
  OPENING,
  RAIL,
  SHUTTER,
  pack,
  type FacadeWriter,
  type Frame,
  type Opening,
  type Panel,
  type RailWriter,
  type SolidWriter,
} from "./writers";

/** Geometry of one chunk under construction. */
export interface Sink {
  facade: FacadeWriter;
  solid: SolidWriter;
  rail: RailWriter;
  /** Small parts that dissolve with distance: sills, dentils, pipes, cables, air conditioners. */
  detail: SolidWriter;
}

/** Storey layout shared by all the parts of a cadastral building, so floors line up along the facade. */
export interface Building {
  style: Style;
  base: number;
  groundHeight: number;
  floorHeight: number;
}

/** A wall ready to be dressed. */
export interface Wall {
  frame: Frame;
  /** The wall is hidden below this height. */
  lo: number;
  /** Terrain at the wall foot. */
  ground: number;
  groundMin: number;
  /** Roof level; openings stay below, a parapet may rise above. */
  eaves: number;
  /** Top outline as (distance along the wall, height) pairs, parapet included. */
  profile: number[];
  seed: number;
  /** Whether the next / previous wall turns away, leaving an outer corner. */
  cornerStart: boolean;
  cornerEnd: boolean;
}

interface Row {
  y: number;
  height: number;
}

const SIGN_BACKGROUND = [
  0x5a3a22, 0x23312a, 0xe8e2d4, 0x2f6b35, 0xc9b037, 0x1d1d1f, 0xf2f4f3, 0x201b22, 0x7b2a22, 0xe9e9e4, 0xf6f8f6,
  0x8d1f1c, 0x3c1a20, 0xdcd5c5, 0x101418, 0x16302f, 0xe6ece0, 0xf4efe9, 0x1f5f8b, 0xead9a4, 0x214a3b, 0x4a2c1a,
  0x2a2a28, 0xb2301f, 0xd9eef0, 0x2b1711, 0xf3d36b, 0xefeeec, 0xe36b1e, 0x1e3f8c, 0x0f2433, 0x5b2a86, 0x0f7c93,
  0xe4e6e8, 0x24406b, 0xf4f8fa, 0xe7f0ea, 0xe9e0d6, 0x1a1a1a, 0xeee6d2, 0x22513f, 0xd8402c, 0xf0ead8, 0xe8f2f4,
  0x5d7043, 0xc5281f, 0x2c2c2e, 0xf0eee6, 0xffffff, 0x6e4b2a, 0xf1efe9, 0x38506a, 0x23356b, 0x1f1f1d, 0xf5f3ee,
  0xdfe9ea, 0xeef2f5, 0x2e9bc0, 0xefdcd8, 0x1a2230, 0x27331d, 0x8a3b1d, 0xf3e3e3, 0x3f5a44,
];
const AWNING = [0x7c2a22, 0x2f4d3a, 0x2c3f5c, 0xb9a57e, 0x8a6a2f, 0xcfc8b6, 0x4a4a48];
const BLIND = [0x8f9190, 0x7d807f, 0xa7a59d, 0x5f6a66, 0x6b5a4c, 0x9b9484];
const SHOP_FRAME = [0x2a2c2d, 0x9ea1a2, 0x4a3324, 0x1f3329, 0x5e1f1b, 0xd9d8d2, 0x34495c];
const AIRCON = pack(0xd6d5cd, LAYER.plain);
const AIRCON_FRONT = pack(0xd6d5cd, LAYER.aircon);
const CABLE = pack(0x33312e, LAYER.plain);

const withPayload = (color: number, payload: number) => ((color & 0xffffff) | (payload << 24)) >>> 0;

/** Panel reused for every quad; the writer copies it. */
const panel: Panel = {
  cellW: 1,
  cellH: 1,
  openW: 0,
  openH: 0,
  sill: 0,
  reveal: 0.2,
  arch: 0,
  type: OPENING.none,
  ground: 0,
  top: 0,
  plinth: -200,
  seed: 0,
  wall: 0,
  trim: 0,
  frame: 0,
  shutter: 0,
};

interface Hole {
  type: Opening;
  /** Openings side by side and stacked within the panel. */
  nx: number;
  ny: number;
  width: number;
  height: number;
  /** Height of the opening above the bottom of its cell. */
  sill: number;
  reveal: number;
  arch: number;
  trim: number;
  frame: number;
  shutter: number;
}

export class WallBuilder {
  constructor(
    private readonly sink: Sink,
    private readonly building: Building,
    private readonly part: BuildingPart,
    private readonly random: () => number,
  ) {}

  private wall!: Wall;
  private wallColor = 0;
  private plinthTop = -200;

  private begin(wall: Wall, color: number, plinth: number) {
    this.wall = wall;
    this.wallColor = color;
    this.plinthTop = plinth > 0 ? wall.ground + plinth : -250;
  }

  private emit(u0: number, u1: number, y0: number, y1: number, hole?: Hole) {
    const { frame, seed, ground, eaves } = this.wall;
    if (u1 - u0 < 0.01 || y1 - y0 < 0.01) return;
    panel.cellW = hole ? (u1 - u0) / hole.nx : 60;
    panel.cellH = hole ? (y1 - y0) / hole.ny : 60;
    panel.type = hole?.type ?? OPENING.none;
    panel.openW = hole?.width ?? 0;
    panel.openH = hole?.height ?? 0;
    panel.sill = hole?.sill ?? 0;
    panel.reveal = hole?.reveal ?? 0;
    panel.arch = hole?.arch ?? 0;
    panel.trim = hole?.trim ?? this.building.style.trim;
    panel.frame = hole?.frame ?? 0;
    panel.shutter = hole?.shutter ?? 0;
    panel.wall = this.wallColor;
    panel.ground = ground - y0;
    panel.top = eaves - y0;
    panel.plinth = this.plinthTop - y0;
    panel.seed = (seed + Math.round(u0 * 37) + Math.round((y0 + 100) * 11)) & 0xffff;
    this.markPlinth();
    this.sink.facade.quad(frame, u0, u1, y0, y1, y1, y0, panel);
  }

  /** The shader reads the seed's lowest bit as "ashlar base". */
  private markPlinth() {
    const { kind } = this.building.style;
    const ashlar = kind !== "block" && kind !== "recent" && kind !== "office" && !this.modernIndustrial();
    panel.seed = (panel.seed & 0xfffe) | (ashlar ? 1 : 0);
  }

  /** Plain wall from `y0` up to the roof outline. */
  private emitTop(y0: number) {
    const { frame, profile, seed, ground, eaves } = this.wall;
    panel.type = OPENING.none;
    panel.cellW = panel.cellH = 60;
    panel.openW = panel.openH = panel.sill = panel.reveal = panel.arch = 0;
    panel.trim = this.building.style.trim;
    panel.frame = panel.shutter = 0;
    panel.wall = this.wallColor;
    panel.ground = ground - y0;
    panel.top = Math.max(eaves, profile[1]!) - y0;
    panel.plinth = this.plinthTop - y0;
    panel.seed = seed & 0xffff;
    this.markPlinth();
    for (let i = 0; i + 3 < profile.length; i += 2) {
      const a = Math.max(y0, profile[i + 1]!);
      const b = Math.max(y0, profile[i + 3]!);
      if (a - y0 < 0.01 && b - y0 < 0.01) continue;
      this.sink.facade.quad(frame, profile[i]!, profile[i + 2]!, y0, a, b, y0, panel);
    }
  }

  private modernIndustrial() {
    return this.part.use === "industrial" && this.part.year >= 1975;
  }

  /** Lightweight shed facade: closed loading doors and high glazing are visual only. */
  private industrialWall(wall: Wall) {
    const { style } = this.building;
    this.begin(wall, style.wall, style.plinth);
    const { frame, eaves, ground, lo } = wall;
    const L = frame.length;
    const exposed = lo < ground + 0.6;
    const bottom = exposed ? wall.groundMin - 0.4 : lo;
    const height = eaves - ground;
    const gate = exposed && L >= 6 && height >= 3.6 && wall.seed % 3 !== 0;
    const windows = L >= 9 && height >= 5.5 && wall.seed % 3 !== 1;
    const upper = windows ? Math.min(eaves - 0.4, ground + 4.3) : eaves;

    if (gate) {
      this.emit(0, L, bottom, upper, {
        type: OPENING.garage,
        nx: 1,
        ny: 1,
        width: Math.min(4.4, L - 1.4),
        height: Math.min(3.8, upper - ground - 0.35),
        sill: ground + 0.03 - bottom,
        reveal: 0.16,
        arch: 0,
        trim: style.trim,
        frame: pack(0x747b7b, 255),
        shutter: 0,
      });
    } else {
      this.emit(0, L, bottom, upper);
    }
    if (windows) {
      const n = Math.max(1, Math.floor(L / 4.5));
      this.emit(0, L, upper, eaves, {
        type: OPENING.factory,
        nx: n,
        ny: 1,
        width: Math.min(2.8, L / n - 0.8),
        height: Math.min(1.05, eaves - upper - 0.35),
        sill: 0.12,
        reveal: 0.12,
        arch: 0,
        trim: style.trim,
        frame: pack(0x596263, 0),
        shutter: 0,
      });
    }
    this.emitTop(eaves);
  }

  private floorY(k: number) {
    const { base, groundHeight, floorHeight } = this.building;
    return k === 0 ? base : base + groundHeight + (k - 1) * floorHeight;
  }

  /** Storeys fully visible between `from` and the eaves, starting with the first whose floor clears `from`. */
  private rows(from: number, clear: number): Row[] {
    const rows: Row[] = [];
    for (let k = 1; k < 24; k++) {
      const y = this.floorY(k);
      if (y < from - 0.05) continue;
      if (y + clear > this.wall.eaves) break;
      rows.push({ y, height: Math.min(this.building.floorHeight, this.wall.eaves - y) });
    }
    return rows;
  }

  party(wall: Wall) {
    this.begin(wall, this.building.style.party, 0);
    // Keep the full foundation allowance on exposed seams, including steep ground.
    this.emitTop(Math.max(wall.lo, wall.groundMin - 1));
  }

  court(wall: Wall) {
    if (this.modernIndustrial()) {
      this.industrialWall(wall);
      return;
    }
    const { style } = this.building;
    this.begin(wall, style.court, 0);
    const { frame, eaves, ground } = wall;
    const L = frame.length;
    const exposed = wall.lo < ground + 0.4;
    const bottom = exposed ? wall.groundMin - 0.3 : wall.lo;
    if (L < 1.7 || eaves - Math.max(bottom, ground) < 2.4 || this.random() < 0.12) {
      this.emitTop(bottom);
      return;
    }
    const n = Math.max(1, Math.round(L / 3.3));
    const cell = L / n;
    const width = Math.min(cell - 0.6, this.random() < 0.3 ? 1.7 : 1.15);
    const hole: Hole = {
      type: OPENING.sliding,
      nx: n,
      ny: 1,
      width,
      height: 1.25,
      sill: 0.95,
      reveal: 0.16,
      arch: 0,
      trim: withPayload(style.trim, 0),
      frame: style.courtFrame,
      shutter: style.courtShutter,
    };
    let y = bottom;
    if (exposed) {
      const top = Math.min(eaves, Math.max(this.floorY(1), ground + 2.5));
      const door = this.random() < 0.6;
      hole.sill = ground + (door ? 0.06 : 1) - bottom;
      hole.height = Math.min(door ? 2.1 : 1.2, top - ground - 0.35);
      this.emit(0, L, bottom, top, hole);
      y = top;
    }
    const rows = this.rows(y, 2.35);
    const first = rows[0];
    const last = rows[rows.length - 1];
    if (first && last) {
      this.emit(0, L, y, first.y);
      const balconies = style.kind !== "office" && style.kind !== "factory" && L > 3.2 && this.random() < 0.4;
      hole.sill = balconies ? 0.05 : 0.95;
      hole.height = balconies ? 2.15 : 1.25;
      const equal = Math.abs(last.height - first.height) < 0.05;
      hole.ny = equal ? rows.length : rows.length - 1;
      const top = first.y + hole.ny * first.height;
      if (hole.ny > 0) this.emit(0, L, first.y, top, hole);
      if (!equal) {
        hole.ny = 1;
        hole.height = Math.min(hole.height, last.height - hole.sill - 0.15);
        this.emit(0, L, last.y, last.y + last.height, hole);
      }
      y = last.y + last.height;
      for (const row of rows) {
        if (balconies) this.balcony(frame, 0.3, L - 0.3, row.y, 0.85, false);
        else this.sills(frame, n, cell, width, row.y + 0.95);
        if (this.random() < 0.3)
          this.aircon(frame, cell * (Math.floor(this.random() * n) + 0.5) + width / 2 + 0.1, row.y + 0.5, L);
      }
    }
    this.emitTop(y);
  }

  street(wall: Wall) {
    if (this.modernIndustrial()) {
      this.industrialWall(wall);
      return;
    }
    const { style } = this.building;
    this.begin(wall, style.wall, style.plinth);
    const { frame, eaves, ground, lo } = wall;
    const L = frame.length;
    const exposed = lo < ground + 0.6;
    const bottom = exposed ? wall.groundMin - 0.4 : lo;
    if (eaves - Math.max(bottom, ground) < 2.3 || L < 1.3) {
      this.emitTop(bottom);
      this.cornice(wall);
      return;
    }
    if (style.kind === "church" || style.kind === "tower") {
      this.stoneWall(wall, bottom, style.kind);
      return;
    }

    let y = bottom;
    if (exposed) {
      let k = 1;
      while (this.floorY(k) - ground < 2.7) k++;
      const top = Math.min(this.floorY(k), eaves);
      this.groundFloor(wall, bottom, top);
      y = top;
    }
    const rows = this.rows(y, 2.45);
    if (rows[0]) this.emit(0, L, y, rows[0].y);
    if (rows.length > 0) {
      if (style.kind === "block") this.blockStoreys(wall, rows);
      else if (style.kind === "recent") this.recentStoreys(wall, rows);
      else if (style.kind === "office") this.officeStoreys(wall, rows);
      else if (style.kind === "factory") this.factoryStoreys(wall, rows);
      else this.terraceStoreys(wall, rows);
      const last = rows[rows.length - 1]!;
      y = last.y + last.height;
    }
    this.emitTop(y);
    this.cornice(wall);
    this.pipesAndCables(wall);
  }

  // ---------- upper storeys ----------

  private terraceStoreys(wall: Wall, rows: Row[]) {
    const { style } = this.building;
    const { frame } = wall;
    const L = frame.length;
    const n = Math.max(1, Math.round((L - 0.3) / style.bay));
    const cell = L / n;
    const width = Math.max(0.7, Math.min(style.openW, cell - 0.7));
    const leavesFit = cell - width > width + 0.12;
    const shutterKind = style.shutter >>> 24;
    const shutter =
      shutterKind === SHUTTER.leaves && !leavesFit ? withPayload(style.shutter, SHUTTER.cord) : style.shutter;
    const trimPayload = Math.min(style.trim >>> 24, Math.max(0, Math.floor(((cell - width) / 2 - 0.05) * 500)));
    const attic = rows.length >= 3 && style.seed % 5 < 2;
    rows.forEach((row, r) => {
      const small = attic && r === rows.length - 1;
      const door = !small && (style.balcony !== "none" || r === 0) && cell - width >= 0.7;
      const sill = door ? 0.05 : 0.95;
      const height = Math.min(small ? 1.15 : door ? (r === 0 ? 2.55 : 2.35) : 1.45, row.height - sill - 0.38);
      const arch = Math.min(style.arch, width / 2);
      this.emit(0, L, row.y, row.y + row.height, {
        type: door ? OPENING.balconyDoor : OPENING.casement,
        nx: n,
        ny: 1,
        width,
        height,
        sill,
        reveal: style.reveal,
        arch,
        trim: withPayload(style.trim, trimPayload),
        frame: style.frame,
        shutter,
      });
      if (door) {
        const depth = r === 0 ? style.slab : r === 1 ? style.slab * 0.8 : style.seed % 2 ? 0.12 : style.slab * 0.6;
        const margin = Math.min(0.32, (cell - width) / 2 - 0.05);
        if (r === 0 && style.balcony === "long" && n > 1 && n < 5) {
          this.balcony(frame, cell / 2 - width / 2 - margin, L - cell / 2 + width / 2 + margin, row.y, depth, true);
        } else {
          for (let i = 0; i < n; i++) {
            const c = cell * (i + 0.5);
            this.balcony(frame, c - width / 2 - margin, c + width / 2 + margin, row.y, depth, true);
          }
        }
      } else this.sills(frame, n, cell, width, row.y + sill);
      if (this.random() < 0.07 && cell - width > 1.1) {
        this.aircon(frame, cell * (Math.floor(this.random() * n) + 1) - 0.5, row.y + 2.1, L);
      }
    });
    // String course under the main floor.
    const first = rows[0]!;
    if (style.trim >>> 24 > 0)
      this.sink.solid.box(
        frame,
        0,
        L,
        first.y - 0.24,
        first.y - 0.1,
        0,
        0.05,
        style.stone,
        FACE.front | FACE.top | FACE.bottom,
      );
  }

  private blockStoreys(wall: Wall, rows: Row[]) {
    const { style } = this.building;
    const { frame } = wall;
    const L = frame.length;
    const first = rows[0]!;
    const regular = rows.filter((row) => row.height > this.building.floorHeight - 0.05);
    const ny = Math.max(1, regular.length);
    const height = regular.length ? this.building.floorHeight : first.height;
    const top = first.y + ny * height;
    const windowHole = (width: number): Hole => ({
      type: OPENING.sliding,
      nx: 1,
      ny,
      width,
      height: 1.2,
      sill: 1,
      reveal: style.reveal,
      arch: 0,
      trim: style.trim,
      frame: style.frame,
      shutter: style.shutter,
    });
    const doorHole = (width: number): Hole => ({
      ...windowHole(width),
      height: Math.min(2.15, height - 0.4),
      sill: 0.05,
    });

    if (L < 3.4) {
      this.emit(0, L, first.y, top, windowHole(Math.min(1.5, L - 0.6)));
    } else {
      const units = Math.max(1, Math.round(L / 6.8));
      const unit = L / units;
      const balconyW = Math.min(unit * 0.56, 4.2);
      const mirrored = style.seed % 3 !== 0;
      const side = unit - balconyW;
      const twoWindows = side > 3.6;
      for (let i = 0; i < units; i++) {
        const u = i * unit;
        const flip = mirrored && i % 2 === 1;
        const lead = twoWindows ? side / 2 : flip ? side : 0;
        const segments: [number, number, boolean][] = [];
        if (lead > 0) segments.push([u, u + lead, false]);
        segments.push([u + lead, u + lead + balconyW, true]);
        if (lead + balconyW < unit - 0.01) segments.push([u + lead + balconyW, u + unit, false]);
        for (const [a, b, balcony] of segments) {
          const w = b - a;
          if (balcony) this.emit(a, b, first.y, top, doorHole(Math.min(w - 0.5, 2.6)));
          else if (w < 1.5) this.emit(a, b, first.y, top);
          else this.emit(a, b, first.y, top, windowHole(Math.min(w - 0.7, 1.5)));
        }
        const a = u + lead + 0.1;
        for (let k = 0; k < ny; k++) {
          const y = first.y + k * height;
          if (style.balcony === "each" || units === 1) this.balcony(frame, a, a + balconyW - 0.2, y, style.slab, true);
          if (this.random() < 0.22) this.aircon(frame, a + 0.6 + this.random(), y + 0.12, L, 0.12);
          else if (this.random() < 0.1 && side > 1.5) this.aircon(frame, flip ? u + 0.6 : u + unit - 0.6, y + 0.35, L);
        }
      }
      if (style.balcony === "long" && units > 1) {
        for (let k = 0; k < ny; k++) this.balcony(frame, 0.15, L - 0.15, first.y + k * height, style.slab, true);
      }
    }
    // Exposed slab edges between brick infill.
    if (style.seed % 2 === 0) {
      for (let k = 0; k <= ny; k++) {
        this.sink.solid.box(
          frame,
          0,
          L,
          first.y + k * height - 0.28,
          first.y + k * height,
          0,
          0.03,
          style.stone,
          FACE.front | FACE.top | FACE.bottom,
        );
      }
    }
    const rest = rows[rows.length - 1]!;
    if (rest.y + rest.height > top + 0.05) this.emit(0, L, top, rest.y + rest.height);
  }

  private recentStoreys(wall: Wall, rows: Row[]) {
    const { style } = this.building;
    const { frame } = wall;
    const L = frame.length;
    const n = Math.max(1, Math.round(L / style.bay));
    const cell = L / n;
    const width = Math.max(0.7, Math.min(style.openW, cell - 0.5));
    const tall = style.balcony !== "none" || style.seed % 3 === 0;
    const first = rows[0]!;
    for (const row of rows) {
      const sill = tall ? 0.04 : 0.9;
      this.emit(0, L, row.y, row.y + row.height, {
        type: OPENING.glazing,
        nx: n,
        ny: 1,
        width,
        height: Math.min(row.height - sill - 0.42, 2.45),
        sill,
        reveal: style.reveal,
        arch: 0,
        trim: style.trim,
        frame: style.frame,
        shutter: style.shutter,
      });
      if (style.balcony === "long" && L > 3) this.balcony(frame, 0.12, L - 0.12, row.y, style.slab, true);
      else if (tall) {
        for (let i = 0; i < n; i++) {
          const c = cell * (i + 0.5);
          const out = style.balcony === "each" && (i + style.seed) % 2 === 0;
          this.balcony(
            frame,
            c - width / 2 - (out ? 0.25 : 0),
            c + width / 2 + (out ? 0.25 : 0),
            row.y,
            out ? style.slab : 0.05,
            true,
          );
        }
      }
    }
    if (style.seed % 4 === 0) {
      this.sink.solid.box(
        frame,
        0,
        L,
        first.y - 0.3,
        first.y - 0.02,
        0,
        0.12,
        style.stone,
        FACE.front | FACE.top | FACE.bottom,
      );
    }
  }

  private officeStoreys(wall: Wall, rows: Row[]) {
    const { style } = this.building;
    const L = wall.frame.length;
    const n = Math.max(1, Math.round(L / style.bay));
    const width = Math.min(style.openW, L / n - 0.5);
    for (const row of rows) {
      if (width < 0.6) {
        this.emit(0, L, row.y, row.y + row.height);
        continue;
      }
      this.emit(0, L, row.y, row.y + row.height, {
        type: OPENING.glazing,
        nx: n,
        ny: 1,
        width,
        height: Math.min(1.95, row.height - 1.15),
        sill: 0.8,
        reveal: style.reveal,
        arch: 0,
        trim: style.trim,
        frame: style.frame,
        shutter: style.shutter,
      });
    }
  }

  private factoryStoreys(wall: Wall, rows: Row[]) {
    const { style } = this.building;
    const L = wall.frame.length;
    const n = Math.max(1, Math.round(L / style.bay));
    const width = Math.min(style.openW, L / n - 0.8);
    for (const row of rows) {
      const height = Math.min(row.height - 1.35, 2.6);
      if (width < 0.6) {
        this.emit(0, L, row.y, row.y + row.height);
        continue;
      }
      this.emit(0, L, row.y, row.y + row.height, {
        type: OPENING.factory,
        nx: n,
        ny: 1,
        width,
        height,
        sill: 0.9,
        reveal: 0.3,
        arch: Math.min(style.arch, height * 0.5),
        trim: style.trim,
        frame: style.frame,
        shutter: 0,
      });
      this.sills(wall.frame, n, L / n, width, row.y + 0.9);
    }
  }

  private stoneWall(wall: Wall, bottom: number, kind: Kind) {
    const { style } = this.building;
    const { frame, eaves, ground } = wall;
    const L = frame.length;
    const free = Math.max(bottom, ground);
    const height = eaves - free;
    const hole: Hole = {
      type: OPENING.church,
      nx: 1,
      ny: 1,
      width: 1.2,
      height: 3,
      sill: 1,
      reveal: 0.55,
      arch: 0.6,
      trim: style.trim,
      frame: style.frame,
      shutter: 0,
    };
    let y = bottom;
    if (kind === "tower" && L > 2.4 && height > 9) {
      hole.type = OPENING.belfry;
      hole.width = Math.min(1.7, L * 0.42);
      hole.arch = hole.width / 2;
      hole.height = Math.min(3.6, height * 0.3);
      hole.sill = 0.9;
      const start = eaves - hole.height - 2.2;
      this.emit(0, L, bottom, start);
      this.emit(0, L, start, eaves - 0.5, hole);
      y = eaves - 0.5;
      for (let c = free + 5; c < start + 0.2; c += 5)
        this.sink.solid.box(frame, -0.1, L + 0.1, c, c + 0.28, 0, 0.14, style.stone);
      this.sink.solid.box(frame, -0.12, L + 0.12, start, start + 0.3, 0, 0.2, style.stone);
    } else if (L > 3 && height > 4.2) {
      const n = Math.max(1, Math.round(L / 5));
      const cell = L / n;
      hole.nx = n;
      hole.width = Math.min(1.3, cell * 0.32);
      hole.arch = hole.width / 2;
      const sill = height > 8 ? height * 0.36 : 1.7;
      hole.height = Math.min(5.5, height - sill - 1.1);
      hole.sill = free + sill - bottom;
      const doorway = L > 5.5 && wall.lo < ground + 0.6 && this.random() < 0.5;
      if (doorway) {
        const w = Math.min(4.6, cell);
        const a = (L - w) / 2;
        const top = Math.min(eaves - 0.4, ground + 4.6);
        this.emit(0, a, bottom, eaves);
        this.emit(a, a + w, bottom, top, {
          ...hole,
          type: OPENING.door,
          nx: 1,
          width: 2.3,
          height: Math.min(3.6, top - ground - 0.5),
          sill: ground + 0.05 - bottom,
          arch: 1.15,
          trim: withPayload(style.trim, 200),
          reveal: 0.7,
        });
        this.emit(a, a + w, top, eaves);
        this.emit(a + w, L, bottom, eaves);
      } else this.emit(0, L, bottom, eaves, hole);
      y = eaves;
      if (height > 7) {
        for (let i = 0; i <= n; i++) {
          const c = Math.min(L - 0.45, Math.max(0.45, i * cell));
          this.sink.solid.box(frame, c - 0.4, c + 0.4, ground - 0.4, free + height * 0.62, 0, 0.7, style.stone);
          this.sink.solid.box(
            frame,
            c - 0.33,
            c + 0.33,
            free + height * 0.62,
            free + height * 0.84,
            0,
            0.4,
            style.stone,
          );
        }
      }
    }
    this.emitTop(y);
    this.cornice(wall);
  }

  // ---------- ground floor ----------

  private groundFloor(wall: Wall, bottom: number, top: number) {
    const { style } = this.building;
    const L = wall.frame.length;
    const clear = top - wall.ground;
    if (clear < 2.3) {
      this.emit(0, L, bottom, top);
      return;
    }
    const compact = style.kind === "block" || style.kind === "recent" || style.kind === "office";
    const cells = compact ? 0 : Math.max(1, Math.round((L - 0.3) / style.bay));
    const doorW = compact ? Math.min(2.6, L) : L / Math.max(1, cells);
    const doorFirst = this.random() < 0.5;
    const rest = L - doorW;
    // Named buildings keep a dignified ground floor: no shops, blinds or garages.
    const formal = this.part.landmark !== undefined || style.kind === "civic";
    const fronts = (shopFronts as Record<string, number[][]>)[this.part.id];
    if (fronts && !formal) {
      const f = wall.frame;
      const bays = Math.ceil(L / 4.8);
      const mapped = new Map<number, number>();
      for (const [x, z, sign] of fronts) {
        const dx = x! - f.x,
          dz = z! - f.z;
        const u = dx * f.tx + dz * f.tz;
        if (u < 0 || u >= L || Math.abs(dx * f.nx + dz * f.nz) > 0.05) continue;
        mapped.set(Math.floor((u * bays) / L), sign!);
      }
      if (mapped.size) {
        for (let i = 0; i < bays; i++) {
          const sign = mapped.get(i);
          const kind = sign !== undefined ? "shop" : i === (mapped.has(0) ? bays - 1 : 0) ? "door" : "window";
          this.module(wall, (i * L) / bays, ((i + 1) * L) / bays, bottom, top, kind, sign);
        }
        return;
      }
    }
    const shop = !formal && this.random() < style.shopShare;

    if (style.kind === "factory") {
      const gate = L > 5 && this.random() < 0.6 ? Math.min(4.4, L) : 0;
      if (gate) this.module(wall, 0, gate, bottom, top, formal ? "door" : "garage");
      const n = Math.max(1, Math.round((L - gate) / style.bay));
      const width = Math.min(style.openW, (L - gate) / n - 0.8);
      const height = Math.min(2.6, clear - 1.5);
      if (width > 0.6 && height > 1) {
        this.emit(gate, L, bottom, top, {
          type: OPENING.factory,
          nx: n,
          ny: 1,
          width,
          height,
          sill: wall.ground + 1.1 - bottom,
          reveal: 0.3,
          arch: Math.min(style.arch, height * 0.5),
          trim: style.trim,
          frame: style.frame,
          shutter: 0,
        });
      } else this.emit(gate, L, bottom, top);
      return;
    }

    if (rest < 1.4) {
      const single = shop && L > 2.2 ? "shop" : !formal && L > 2.9 && this.random() < 0.3 ? "garage" : "door";
      this.module(wall, 0, L, bottom, top, single);
      return;
    }
    const doorAt = doorFirst ? 0 : rest;
    this.module(wall, doorAt, doorAt + doorW, bottom, top, "door");
    const from = doorFirst ? doorW : 0;
    const kind = shop ? "shop" : !formal && rest > 2.7 && this.random() < (compact ? 0.4 : 0.25) ? "garage" : "window";
    if (kind === "window" && !compact) {
      const n = cells - 1;
      for (let i = 0; i < n; i++)
        this.module(wall, from + (rest / n) * i, from + (rest / n) * (i + 1), bottom, top, "window");
      return;
    }
    const n = Math.max(1, Math.ceil(rest / 4.8));
    for (let i = 0; i < n; i++) {
      const mixed = kind === "shop" && n > 1 && this.random() < 0.2 ? "garage" : kind;
      this.module(wall, from + (rest / n) * i, from + (rest / n) * (i + 1), bottom, top, mixed);
    }
  }

  private module(
    wall: Wall,
    u0: number,
    u1: number,
    bottom: number,
    top: number,
    kind: "shop" | "garage" | "door" | "window",
    sign?: number,
  ) {
    const { style } = this.building;
    const { frame, ground } = wall;
    const w = u1 - u0;
    const c = (u0 + u1) / 2;
    const clear = top - ground;
    const compact = style.kind === "block" || style.kind === "recent" || style.kind === "office";
    const arch = compact ? 0 : style.arch;
    const hole: Hole = {
      type: OPENING.door,
      nx: 1,
      ny: 1,
      width: 1.1,
      height: 2.3,
      sill: ground + 0.03 - bottom,
      reveal: style.reveal + 0.06,
      arch: 0,
      trim: style.trim,
      frame: style.frame,
      shutter: 0,
    };
    if (kind === "door") {
      hole.type = compact ? OPENING.glassDoor : OPENING.door;
      hole.width = Math.min(w - 0.4, compact ? 1.7 : 1.05 + 0.3 * this.random());
      hole.height = Math.min(clear - 0.45, compact ? 2.5 : 2.75);
      hole.arch = Math.min(arch, hole.width / 2);
      if (!compact) hole.frame = withPayload((style.frame & 0xff) > 0x90 ? pack(0x4b3324) : style.frame, 0);
      if (compact) hole.reveal = 0.55;
    } else if (kind === "window") {
      if (w < 1.6) {
        this.emit(u0, u1, bottom, top);
        return;
      }
      hole.type = compact ? OPENING.sliding : OPENING.casement;
      hole.width = Math.min(style.openW, w - 0.6);
      hole.height = Math.min(1.9, clear - 1.3);
      hole.sill = ground + 0.85 - bottom;
      hole.shutter = withPayload(
        style.shutter,
        style.shutter >>> 24 === SHUTTER.leaves ? SHUTTER.none : style.shutter >>> 24,
      );
      this.sink.rail.panel(
        frame,
        c - hole.width / 2 - 0.03,
        0.05,
        c + hole.width / 2 + 0.03,
        0.05,
        ground + 0.82,
        hole.height + 0.04,
        RAIL.bars,
        style.iron,
      );
      this.sills(frame, 1, w, hole.width, ground + 0.85, u0);
    } else if (kind === "garage") {
      hole.type = this.random() < 0.55 ? OPENING.garage : OPENING.blind;
      hole.width = Math.min(3.1, w - 0.5);
      hole.height = Math.min(2.6, clear - 0.4);
      hole.frame = pack(BLIND[Math.floor(this.random() * BLIND.length)]!, 255);
      hole.trim = withPayload(style.trim, Math.min(style.trim >>> 24, 70));
    } else {
      hole.type = OPENING.shop;
      hole.width = w - (compact ? 0.35 : 0.6);
      hole.height = Math.min(clear - 0.75, 2.95);
      hole.reveal = 0.22;
      hole.arch = 0;
      hole.trim = withPayload(style.trim, !compact && this.random() < 0.5 ? 60 : 0);
      const closed = sign === undefined && this.random() < 0.2;
      const palette = closed ? BLIND : SHOP_FRAME;
      hole.frame = pack(palette[Math.floor(this.random() * palette.length)]!, closed ? 255 : 0);
      if (sign !== undefined || this.random() < 0.86)
        this.sign(frame, c, hole.width, ground + hole.height + 0.1, Math.min(0.62, clear - hole.height - 0.18), sign);
      if (!closed && this.random() < 0.3)
        this.awning(frame, c - hole.width / 2, c + hole.width / 2, ground + hole.height + 0.04);
    }
    this.emit(u0, u1, bottom, top, hole);
  }

  // ---------- relief ----------

  private sign(f: Frame, c: number, width: number, y: number, height: number, mapped?: number) {
    if (height < 0.3 || width < 1.4) return;
    const { solid } = this.sink;
    const index = mapped ?? Math.floor(this.random() * SIGN_BACKGROUND.length);
    if (index === 10) {
      const cross = pack(0x009d54, LAYER.plain);
      const x = c - width / 2;
      solid.box(f, x - 0.05, x + 0.05, y + 0.22, y + 0.32, 0, 0.74, cross);
      solid.box(f, x - 0.05, x + 0.05, y, y + 0.54, 0.38, 0.52, cross);
    }
    const text = Math.min(width, height * 4);
    const h = Math.min(height, text / 4);
    const body = pack(SIGN_BACKGROUND[index]!, LAYER.plain);
    solid.box(f, c - width / 2, c + width / 2, y, y + h, 0, 0.09, body, ATTACHED);
    const u = (index % 4) / 4;
    const v = 1 - Math.floor(index / 4) / 16;
    const a = c - text / 2;
    const b = c + text / 2;
    solid.quad(
      f,
      [a, y, 0.096, b, y, 0.096, b, y + h, 0.096, a, y + h, 0.096],
      [u + 0.001, v - 0.0615, u + 0.249, v - 0.0615, u + 0.249, v - 0.001, u + 0.001, v - 0.001],
      pack(0xffffff, LAYER.sign),
    );
  }

  private awning(f: Frame, u0: number, u1: number, y: number) {
    const color = pack(
      AWNING[Math.floor(this.random() * AWNING.length)]!,
      this.random() < 0.45 ? LAYER.fabric : LAYER.plain,
    );
    const out = 0.8 + this.random() * 0.5;
    const low = y - out * 0.42;
    const uv = [u0, 0, u1, 0, u1, 1, u0, 1];
    const { solid } = this.sink;
    solid.quad(f, [u0, low, out, u1, low, out, u1, y, 0.05, u0, y, 0.05], uv, color);
    solid.quad(f, [u0, y - 0.01, 0.05, u1, y - 0.01, 0.05, u1, low - 0.01, out, u0, low - 0.01, out], uv, color);
    solid.quad(f, [u0, low - 0.2, out, u1, low - 0.2, out, u1, low, out, u0, low, out], uv, color);
    solid.quad(
      f,
      [u1, low - 0.2, out - 0.01, u0, low - 0.2, out - 0.01, u0, low, out - 0.01, u1, low, out - 0.01],
      uv,
      color,
    );
  }

  private balcony(f: Frame, u0: number, u1: number, y: number, depth: number, street: boolean) {
    const { style } = this.building;
    const { solid, rail } = this.sink;
    if (u1 - u0 < 0.4) return;
    if (depth < 0.2) {
      rail.panel(f, u0 + 0.05, 0.06, u1 - 0.05, 0.06, y + 0.02, 1, style.rail, style.iron);
      return;
    }
    const compact = style.kind === "block" || style.kind === "recent";
    const slab = street ? style.stone : pack(0xb9b4a9, LAYER.roughPlaster);
    if (compact || !street) solid.box(f, u0, u1, y - 0.2, y, 0, depth, slab);
    else {
      // Thin moulded slab: a lip over a set-back course.
      solid.box(f, u0, u1, y - 0.09, y, 0, depth, slab);
      solid.box(
        f,
        u0 + 0.07,
        u1 - 0.07,
        y - 0.17,
        y - 0.09,
        0,
        depth - 0.07,
        slab,
        FACE.front | FACE.bottom | FACE.left | FACE.right,
      );
    }
    if (street && style.solidFront) {
      const front = style.seed % 3 === 0 ? style.stone : style.wall;
      solid.box(f, u0, u1, y, y + 0.95, depth - 0.1, depth, front, ATTACHED | FACE.back);
      solid.box(f, u0, u0 + 0.1, y, y + 0.95, 0, depth - 0.1, front, FACE.left | FACE.right | FACE.top);
      solid.box(f, u1 - 0.1, u1, y, y + 0.95, 0, depth - 0.1, front, FACE.left | FACE.right | FACE.top);
      return;
    }
    const kind = street ? style.rail : RAIL.bars;
    const d = depth - 0.05;
    rail.panel(f, u0 + 0.05, d, u1 - 0.05, d, y, 1.02, kind, style.iron);
    rail.panel(f, u0 + 0.05, 0, u0 + 0.05, d, y, 1.02, kind, style.iron);
    rail.panel(f, u1 - 0.05, d, u1 - 0.05, 0, y, 1.02, kind, style.iron);
  }

  private sills(f: Frame, n: number, cell: number, width: number, y: number, from = 0) {
    for (let i = 0; i < n; i++) {
      const c = from + cell * (i + 0.5);
      this.sink.detail.box(
        f,
        c - width / 2 - 0.07,
        c + width / 2 + 0.07,
        y - 0.06,
        y,
        0,
        0.07,
        this.building.style.stone,
      );
    }
  }

  private aircon(f: Frame, c: number, y: number, length: number, out = 0.06) {
    const { kind } = this.building.style;
    if (this.part.landmark !== undefined || kind === "civic" || kind === "modernist") return;
    if (c < 0.5 || c > length - 0.5 || y + 0.6 > this.wall.eaves - 0.55) return;
    this.sink.detail.box(
      f,
      c - 0.4,
      c + 0.4,
      y,
      y + 0.56,
      out,
      out + 0.3,
      AIRCON,
      FACE.top | FACE.bottom | FACE.left | FACE.right,
    );
    const d = out + 0.3;
    this.sink.detail.quad(
      f,
      [c - 0.4, y, d, c + 0.4, y, d, c + 0.4, y + 0.56, d, c - 0.4, y + 0.56, d],
      [-0.4, -0.28, 0.4, -0.28, 0.4, 0.28, -0.4, 0.28],
      AIRCON_FRONT,
    );
  }

  private pipesAndCables(wall: Wall) {
    const { style } = this.building;
    const { frame, ground, eaves } = wall;
    const L = frame.length;
    if (L < 3.5 || style.kind === "recent" || style.kind === "office" || this.part.landmark !== undefined) return;
    if (this.random() < 0.55) {
      const u = this.random() < 0.5 ? 0.1 : L - 0.19;
      const color = pack(this.random() < 0.6 ? 0x8b8f90 : 0x7a4f3a, LAYER.plain);
      this.sink.detail.pipe(frame, u + 0.05, 0.065, 0.048, ground, eaves - 0.2, color);
    }
    if (style.kind !== "block" && this.random() < 0.7) {
      const y = this.floorY(1) - 0.36 - this.random() * 0.1;
      if (y < eaves && y > ground + 2.6) {
        this.sink.detail.box(frame, 0, L, y, y + 0.022, 0.005, 0.03, CABLE, FACE.front | FACE.top | FACE.bottom);
        this.sink.detail.box(frame, 0, L, y - 0.05, y - 0.036, 0.005, 0.02, CABLE, FACE.front | FACE.top | FACE.bottom);
      }
    }
  }

  private cornice(wall: Wall) {
    const { style } = this.building;
    const { frame, eaves, ground } = wall;
    if (eaves - Math.max(wall.lo, ground) < 2.9) return;
    const c = style.cornice;
    const { solid } = this.sink;
    const a = wall.cornerStart ? 1 : 0;
    const b = wall.cornerEnd ? 1 : 0;
    const L = frame.length;
    if (style.kind === "block" || style.kind === "recent" || style.kind === "office") {
      solid.box(frame, -a * c, L + b * c, eaves - 0.22, eaves, 0, c, style.stone);
    } else {
      // Architrave, cavetto and a deep top slab.
      const y = eaves - 0.5;
      solid.moulding(
        frame,
        L,
        a,
        b,
        [0, y, 0.05, y, 0.05, y + 0.14, c * 0.34, y + 0.24, c * 0.86, y + 0.36, c, y + 0.38, c, eaves, 0, eaves],
        style.stone,
      );
      if (style.seed % 5 < 3 && L > 1.5) {
        const n = Math.round(L / 0.3);
        for (let i = 0; i < n; i++) {
          const u = ((i + 0.5) * L) / n;
          this.sink.detail.box(
            frame,
            u - 0.055,
            u + 0.055,
            y + 0.17,
            y + 0.3,
            0,
            c * 0.62,
            style.stone,
            FACE.front | FACE.bottom | FACE.left | FACE.right,
          );
        }
      }
    }
    const top = wall.profile[1]!;
    if (wall.profile.length === 4 && Math.abs(top - wall.profile[3]!) < 0.01 && top - eaves > 0.2) {
      solid.box(frame, -a * 0.04, L + b * 0.04, top - 0.05, top + 0.01, -0.22, 0.05, style.stone, ATTACHED | FACE.back);
    }
  }
}
