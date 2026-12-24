import type { BuildingPart, BuildingUse } from "@arraona/shared";
import { LAYER, SHUTTER, RAIL, pack, type Rail } from "./writers";

/** xfnv1a followed by mulberry32: one independent, repeatable stream per string. */
export function randomFrom(text: string): () => number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Kind =
  | "terrace"
  | "modernist"
  | "block"
  | "recent"
  | "office"
  | "factory"
  | "civic"
  | "church"
  | "tower"
  | "townhall";

export interface Style {
  kind: Kind;
  /** Packed colours, payload = texture layer. */
  wall: number;
  court: number;
  party: number;
  /** Payload = surround width in 2 mm. */
  trim: number;
  /** Trim colour for real geometry, payload = texture layer. */
  stone: number;
  frame: number;
  shutter: number;
  courtFrame: number;
  courtShutter: number;
  iron: number;
  rail: Rail;
  /** Target distance between openings. */
  bay: number;
  openW: number;
  reveal: number;
  arch: number;
  /** Which bays of a block get balconies. */
  balcony: "each" | "long" | "none";
  solidFront: boolean;
  slab: number;
  groundHeight: number;
  floorHeight: number;
  plinth: number;
  cornice: number;
  parapet: number;
  shopShare: number;
  seed: number;
}

type Weighted = readonly (readonly [number, number])[];

const PLASTER: Weighted = [
  [0xe6d9bd, 5],
  [0xe9e2d0, 5],
  [0xdcc79c, 4],
  [0xd6b27a, 3],
  [0xe3cb94, 3],
  [0xd3cec2, 4],
  [0xd9b9a3, 2],
  [0xd2a58e, 1.6],
  [0xc98f68, 1.2],
  [0xe8dfd6, 3],
  [0xbfc2b2, 1],
  [0xc3cbcc, 0.8],
  [0xd0b795, 3],
  [0xb98a62, 0.8],
];
const RENDER: Weighted = [
  [0xe3ded2, 5],
  [0xd8cdb6, 4],
  [0xcdbfa4, 3],
  [0xc9c6bf, 3],
  [0xddd0bf, 2],
  [0xc4a98a, 1],
];
const BRICK: Weighted = [
  [0xa8674a, 4],
  [0xb87b58, 4],
  [0x9a5a41, 3],
  [0xc29068, 2.5],
  [0x8a5442, 1.5],
  [0xc9a380, 1.5],
];
const MODERN: Weighted = [
  [0xe6e4de, 5],
  [0xd2ccc0, 3],
  [0xb4b1aa, 2.5],
  [0x8b8984, 1.2],
  [0xcdbda4, 3],
  [0x6d6a66, 0.8],
];
const STONE: Weighted = [
  [0xc9bba0, 4],
  [0xd6cab2, 4],
  [0xb9b2a4, 3],
  [0xe2dccd, 3],
];
const WOOD: Weighted = [
  [0x5b3c26, 4],
  [0x6f4d31, 3],
  [0x3f2c20, 2],
  [0xe5e0d4, 4],
  [0x3d4a3d, 1.5],
  [0x7a746a, 1],
];
const LOUVRE: Weighted = [
  [0x2f4a37, 4],
  [0x3f5a45, 2],
  [0x5c3d28, 4],
  [0x7c5a3c, 2],
  [0xd9d4c6, 2.5],
  [0x566470, 1.2],
  [0x8f8a7e, 1],
];
const ROLLER: Weighted = [
  [0xe4e1d8, 5],
  [0xcfc7b4, 3],
  [0x9a7f5f, 2],
  [0x6b4a33, 1.6],
  [0x8f918f, 1.5],
];
const ALUMINIUM: Weighted = [
  [0xe8e8e6, 4],
  [0xa9abac, 3],
  [0x4a3a2e, 2.5],
  [0x2d2f31, 1.5],
];
const DARK: Weighted = [
  [0x2b2d2f, 4],
  [0x47494b, 3],
  [0x8d9092, 2],
  [0xe4e4e2, 1],
];
const CLAY_WALL: Weighted = [
  [0xb0744f, 3],
  [0xa7694a, 2],
  [0xc2a184, 2],
];
const PARTY_RENDER: Weighted = [
  [0xc9bfae, 4],
  [0xb8b0a2, 4],
  [0xd3c8b4, 3],
  [0xa59d90, 2],
  [0xc4a78c, 1.5],
];

export function pick(options: Weighted, r: number): number {
  let total = 0;
  for (const [, w] of options) total += w;
  let x = r * total;
  for (const [value, w] of options) {
    x -= w;
    if (x <= 0) return value;
  }
  return options[0]![0];
}

function kindOf(part: BuildingPart, floors: number, r: number): Kind {
  const mark = part.landmark ?? "";
  if (/campanar/i.test(mark)) return "tower";
  if (/esgl[eé]sia/i.test(mark)) return "church";
  if (/ajuntament/i.test(mark)) return "townhall";
  if (/mercat/i.test(mark)) return "factory";
  if (mark && part.use !== "industrial") return "civic";
  if (part.use === "industrial") return mark && part.year >= 1965 && floors > 2 ? "block" : "factory";
  if (part.use === "office" && part.year >= 1950) return "office";
  // A low post-war house is not an apartment block just because of its date.
  if (part.use === "residential" && floors <= 2 && part.year < 1988) return "terrace";
  if (part.year >= 1988) return "recent";
  if (part.year >= 1950) return "block";
  if (part.use === "public" || part.use === "office") return r < 0.5 ? "civic" : "terrace";
  return part.year >= 1885 && part.year <= 1930 && r < 0.13 ? "modernist" : "terrace";
}

const SHOPS: Record<BuildingUse, number> = {
  residential: 0.16,
  retail: 1,
  office: 0.18,
  public: 0.04,
  industrial: 0,
  agriculture: 0,
  other: 0.16,
};

/** Everything one cadastral building shares, whatever part or wall is being drawn. */
export function styleFor(part: BuildingPart, floors: number): Style {
  const r = randomFrom(part.ref);
  const kind = kindOf(part, floors, r());
  const old = kind === "terrace" || kind === "modernist" || kind === "civic" || kind === "townhall";
  const stone = pick(STONE, r());
  const wood = pick(WOOD, r());
  const louvre = pick(LOUVRE, r());
  const roller = pick(ROLLER, r());
  const aluminium = pick(ALUMINIUM, r());
  const plaster = pick(PLASTER, r());
  const surface = r();
  const partyBrick = r() < 0.4;
  const partyColor = partyBrick ? pick(CLAY_WALL, r()) : pick(PARTY_RENDER, r());
  const shutterKind = r();
  const balconyMix = r();
  const railMix = r();
  const surround = r();

  const style: Style = {
    kind,
    wall: pack(plaster, surface < 0.55 ? LAYER.plaster : LAYER.roughPlaster),
    court: pack(pick(RENDER, r()), LAYER.roughPlaster),
    party: pack(partyColor, partyBrick ? LAYER.oldBrick : LAYER.roughPlaster),
    trim: pack(stone, surround < 0.72 ? 60 + Math.round(surround * 50) : 0),
    stone: pack(stone, LAYER.plaster),
    frame: pack(wood, 60),
    shutter: pack(
      louvre,
      shutterKind < 0.5
        ? SHUTTER.leaves
        : shutterKind < 0.72
          ? SHUTTER.cord
          : shutterKind < 0.9
            ? SHUTTER.roller
            : SHUTTER.none,
    ),
    courtFrame: pack(aluminium, 70),
    courtShutter: pack(roller, SHUTTER.roller),
    iron: pack(railMix < 0.75 ? 0x1c1d1e : 0x24352b, 0),
    rail: railMix < 0.5 ? RAIL.bars : RAIL.ornate,
    bay: 2.5 + r() * 0.6,
    openW: 1.0 + r() * 0.16,
    reveal: 0.24 + r() * 0.08,
    arch: 0,
    balcony: balconyMix < 0.72 ? "each" : "long",
    solidFront: false,
    slab: 0.5 + r() * 0.25,
    groundHeight: 3.7 + r() * 0.4,
    floorHeight: 3.3,
    plinth: 0.5 + r() * 0.6,
    cornice: 0.28 + r() * 0.22,
    parapet: 0.7 + r() * 0.3,
    shopShare: SHOPS[part.use],
    seed: Math.floor(r() * 65535),
  };
  if (shutterKind >= 0.72) style.shutter = pack(shutterKind < 0.9 ? roller : louvre, style.shutter >>> 24);

  // Catastro supplies the dominant use, not a shop inventory or facade material.
  // Commercial frontages and finishes below are plausible, deterministic estimates.
  if (kind === "terrace" && part.year >= 1950) {
    style.wall = pack(pick(RENDER, r()), LAYER.roughPlaster);
    style.trim = pack(stone, 0);
    style.frame = pack(aluminium, 65);
    style.shutter = pack(roller, SHUTTER.roller);
    style.rail = RAIL.bars;
    style.cornice = 0.12;
    style.parapet = 0.65;
    style.balcony = balconyMix < 0.55 ? "none" : "each";
    style.slab = 0.55;
  } else if (kind === "modernist") {
    style.trim = pack(pick(STONE, r()), 110);
    style.arch = 0.25 + r() * 0.3;
    style.cornice = 0.55;
    style.rail = RAIL.ornate;
    style.parapet = 1.15;
    if (r() < 0.35) style.wall = pack(pick(BRICK, r()), LAYER.brick);
  } else if (kind === "civic" || kind === "townhall") {
    style.trim = pack(0xcfc2a6, 105);
    style.stone = pack(0xcfc2a6, LAYER.stone);
    style.cornice = 0.6;
    style.rail = RAIL.ornate;
    style.parapet = 1;
    style.plinth = 1.1;
    style.shopShare = part.use === "retail" ? 0.6 : 0;
    style.shutter = pack(wood, SHUTTER.none);
    if (kind === "townhall") style.wall = pack(0xe3d6b8, LAYER.plaster);
  } else if (kind === "church" || kind === "tower") {
    style.wall = pack(0xc4b08c, LAYER.stone);
    style.court = style.wall;
    style.party = style.wall;
    style.trim = pack(0xcdbd9c, 90);
    style.stone = pack(0xcdbd9c, LAYER.stone);
    style.shutter = pack(0, SHUTTER.none);
    style.frame = pack(0x4a3020, 0);
    style.cornice = 0.45;
    style.parapet = 0.5;
    style.plinth = 1.2;
    style.shopShare = 0;
    style.balcony = "none";
  } else if (kind === "block") {
    const brick = surface < 0.52;
    style.wall = brick ? pack(pick(BRICK, r()), LAYER.brick) : pack(pick(RENDER, r()), LAYER.roughPlaster);
    style.trim = pack(0xcfcac0, 0);
    style.stone = pack(brick ? 0xd2cdc3 : 0xc4bfb4, LAYER.roughPlaster);
    style.frame = pack(aluminium, 65);
    style.shutter = pack(roller, SHUTTER.roller);
    style.rail = railMix < 0.55 ? RAIL.bars : RAIL.horizontal;
    style.iron = pack(railMix < 0.4 ? 0x2a2b2c : railMix < 0.7 ? 0xb9b7b0 : 0x5a4030, 0);
    style.solidFront = r() < 0.42;
    style.bay = 3;
    style.openW = 1.35;
    style.reveal = 0.16;
    style.slab = 0.95 + r() * 0.4;
    style.groundHeight = 3.9;
    style.plinth = 0.4;
    style.cornice = 0.14;
    style.parapet = 0.9;
  } else if (kind === "recent") {
    const cladding = surface < 0.35;
    const brick = surface > 0.8;
    style.wall = brick
      ? pack(pick(BRICK, r()), LAYER.brick)
      : pack(pick(MODERN, r()), cladding ? LAYER.concrete : LAYER.plaster);
    style.trim = pack(0x8f8d88, 0);
    style.stone = pack(0xbdbab3, LAYER.plaster);
    style.frame = pack(pick(DARK, r()), 45);
    style.shutter = pack(pick(DARK, r()), SHUTTER.roller);
    style.rail = railMix < 0.5 ? RAIL.glass : railMix < 0.75 ? RAIL.bars : RAIL.horizontal;
    style.iron = pack(railMix < 0.5 ? 0x9fb0b4 : 0x3a3c3e, 0);
    style.balcony = balconyMix < 0.45 ? "each" : balconyMix < 0.7 ? "long" : "none";
    style.bay = 2.9 + r() * 0.7;
    style.openW = 1.6 + r() * 0.5;
    style.reveal = 0.2;
    style.slab = 0.8 + r() * 0.4;
    style.groundHeight = 3.7;
    style.plinth = 0.3;
    style.cornice = 0.05;
    style.parapet = 0.95;
  } else if (kind === "office") {
    const brick = part.year < 1988 && surface < 0.5;
    style.wall = brick ? pack(pick(BRICK, r()), LAYER.brick) : pack(pick(MODERN, r()), LAYER.concrete);
    style.trim = pack(0xa6a6a2, 0);
    style.stone = pack(brick ? 0xb9b5ad : 0xb5b7b5, LAYER.concrete);
    style.frame = pack(pick(DARK, r()), 45);
    style.shutter = pack(0, SHUTTER.none);
    style.courtShutter = style.shutter;
    style.balcony = "none";
    style.bay = part.year < 1988 ? 2.8 : 3.2;
    style.openW = part.year < 1988 ? 1.65 : 2.25;
    style.reveal = 0.16;
    style.groundHeight = 4;
    style.plinth = 0.3;
    style.cornice = 0.08;
    style.parapet = 0.65;
  } else if (kind === "factory") {
    const brick = surface < 0.6;
    style.wall = brick ? pack(pick(BRICK, r()), LAYER.oldBrick) : style.wall;
    style.trim = pack(stone, 80);
    style.frame = pack(0x4d5350, 90);
    style.shutter = pack(0, SHUTTER.none);
    style.bay = 3.6;
    style.openW = 1.9;
    style.arch = r() < 0.6 ? 0.3 : 0;
    style.balcony = "none";
    style.parapet = 0.4;
    style.cornice = 0.18;
    if (part.landmark && part.use === "retail") {
      // Market hall: pale render, dressed stone and tall arched steel windows.
      style.wall = pack(0xdccba6, LAYER.plaster);
      style.trim = pack(0xcfc2a6, 125);
      style.bay = 4.2;
      style.openW = 2.3;
      style.arch = 0.9;
      style.cornice = 0.5;
      style.plinth = 1.2;
    }
  }
  // Contemporary industrial sheds are clad in pale sheet metal rather than
  // the brick and arched openings of the older factories in the city centre.
  if (part.use === "industrial" && part.year >= 1975) {
    style.wall = pack(pick(MODERN, r()), LAYER.metal);
    style.court = style.wall;
    style.trim = pack(0xa6a49d, 0);
    style.stone = pack(0xa6a49d, LAYER.concrete);
    style.plinth = 0.8;
    style.arch = 0;
    style.cornice = 0;
    style.parapet = 0.25;
  }
  if (old) style.courtFrame = pack(r() < 0.5 ? wood : aluminium, 70);
  return style;
}
