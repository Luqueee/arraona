import type { PropType } from "@arraona/shared";
import type { HitMaterial } from "../collisions";

/** What flies about when something breaks. Particles only: nothing collides with them. */
export type Bit = "glass" | "splinter" | "leaf" | "bark" | "soil" | "stone" | "litter" | "metal" | "water";

/** A box in the frame of the model. Round things are boxes too: Rapier takes a hundred times longer over cylinders, which never lie still. */
export interface PieceShape {
  half: readonly [x: number, y: number, z: number];
  at: readonly [x: number, y: number, z: number];
}

export interface PieceKind {
  /** Model it is drawn with. */
  model: string;
  /** kg. Without shapes it is a mark on the ground that never moves. */
  mass: number;
  /** At most two. */
  shapes: readonly PieceShape[];
  /** Goes first when there are too many pieces. */
  small?: true;
}

/** Where a piece starts, in the frame of the whole. */
export interface Fragment {
  piece: PieceKind;
  at?: readonly [x: number, y: number, z: number];
  yaw?: number;
  /** Metres per second away from the middle of the whole, on top of the push. */
  burst?: number;
}

/** How one kind of street furniture stands and gives way. */
export interface PropKind {
  material: HitMaterial;
  /** Outline seen from above: half sizes, and its centre in the frame of the model. A post has equal sizes. */
  half: readonly [x: number, z: number];
  centre: readonly [x: number, z: number];
  round: boolean;
  height: number;
  /** Half the width of what the car meets, metres. */
  radius: number;
  /** Work it takes to tear it from the ground, J. 0: it only stands there. */
  hold: number;
  /** The whole of it as a loose body. */
  whole: PieceKind;
  /** Tall and thin: the foot goes with the car and the top tips over. */
  post?: true;
  /** Below this speed, m/s, it only bends over and stays where it is. */
  bends?: number;
  /** From this speed on, m/s, it falls apart into these pieces, which takes `work` joules. */
  shatters?: { from: number; work: number; into: readonly Fragment[] };
  /** What stays in the ground. */
  stump?: PieceKind;
  /** Pieces that spill out besides the whole. */
  spill?: readonly Fragment[];
  bits: readonly { bit: Bit; count: number; at: number }[];
  /** Panes break from this speed on, m/s. */
  panes?: number;
  /** Seconds that water shoots out of the broken pipe. */
  leak?: number;
}

const box = (x: number, y: number, z: number, at: PieceShape["at"]): PieceShape => ({ half: [x, y, z], at });
/** A square bar about as thick as the round one. */
const pole = (radius: number, half: number, y: number): PieceShape =>
  box(radius * 0.88, half, radius * 0.88, [0, y, 0]);

const ANCHOR: PieceKind = { model: "anchor", mass: 0, shapes: [] };
export const STUMP: PieceKind = { model: "tree_stump", mass: 0, shapes: [] };
const SOIL: PieceKind = { model: "planter_soil", mass: 0, shapes: [] };
const BAG: PieceKind = { model: "trash_bag", mass: 3, small: true, shapes: [box(0.14, 0.15, 0.14, [0, 0.16, 0])] };
const LEG: PieceKind = {
  model: "bench_leg",
  mass: 16,
  small: true,
  shapes: [box(0.03, 0.2, 0.26, [0, 0.2, 0.03]), box(0.03, 0.2, 0.04, [0, 0.62, 0.29])],
};
const SEAT: PieceKind = {
  model: "bench_seat",
  mass: 14,
  small: true,
  shapes: [box(0.88, 0.025, 0.18, [0, 0.445, 0.03])],
};
const BACK: PieceKind = {
  model: "bench_back",
  mass: 11,
  small: true,
  shapes: [box(0.88, 0.17, 0.025, [0, 0.64, 0.25])],
};
const SHARD: PieceKind = { model: "planter_shard", mass: 48, shapes: [box(0.29, 0.31, 0.05, [0, 0.36, 0.36])] };
const TABLE: PieceKind = { model: "terrace_table", mass: 17, shapes: [pole(0.34, 0.02, 0.73), pole(0.2, 0.35, 0.36)] };
const CHAIR: PieceKind = {
  model: "terrace_chair",
  mass: 4,
  small: true,
  shapes: [box(0.23, 0.22, 0.23, [0, 0.23, 0]), box(0.21, 0.2, 0.03, [0, 0.65, 0.23])],
};
const PARASOL: PieceKind = { model: "terrace_parasol", mass: 9, shapes: [pole(0.03, 0.85, 1.6), pole(1, 0.12, 2.36)] };

/** As in terrace_set() of tools/blender/props.py. */
const CHAIRS: readonly Fragment[] = [0.06, -0.09, 0.04, -0.05].map((turn, k) => {
  const yaw = (Math.PI / 2) * (k + 0.5) + turn;
  const away = 0.66 + [0, 0.05, 0.02, 0.07][k]!;
  return { piece: CHAIR, at: [Math.sin(yaw) * away, 0, Math.cos(yaw) * away], yaw, burst: 1.2 };
});

export const KINDS: Partial<Record<PropType, PropKind>> = {
  lamp_post: {
    material: "steel",
    half: [0.1, 0.1],
    centre: [0, 0],
    round: true,
    height: 5.7,
    radius: 0.08,
    hold: 45_000,
    post: true,
    stump: ANCHOR,
    whole: { model: "lamp_post", mass: 78, shapes: [pole(0.06, 2.66, 2.68), box(0.24, 0.06, 0.5, [0, 5.7, -0.85])] },
    bits: [
      { bit: "glass", count: 16, at: 5.6 },
      { bit: "stone", count: 12, at: 0.05 },
      { bit: "metal", count: 6, at: 0.3 },
    ],
  },
  signal: {
    material: "steel",
    half: [0.09, 0.09],
    centre: [0, 0],
    round: true,
    height: 3.4,
    radius: 0.06,
    hold: 27_000,
    post: true,
    stump: ANCHOR,
    whole: { model: "signal", mass: 52, shapes: [pole(0.055, 1.69, 1.7), box(0.2, 0.5, 0.12, [0, 2.75, -0.16])] },
    bits: [
      { bit: "glass", count: 22, at: 2.7 },
      { bit: "stone", count: 10, at: 0.05 },
      { bit: "metal", count: 5, at: 0.3 },
    ],
  },
  bus_pole: {
    material: "steel",
    half: [0.06, 0.06],
    centre: [0, 0],
    round: true,
    height: 2.8,
    radius: 0.06,
    hold: 6800,
    post: true,
    stump: ANCHOR,
    whole: { model: "bus_pole", mass: 24, shapes: [pole(0.06, 1.38, 1.4), box(0.35, 0.22, 0.05, [0, 2.54, -0.07])] },
    bits: [
      { bit: "metal", count: 6, at: 0.3 },
      { bit: "glass", count: 8, at: 1.5 },
    ],
  },
  sign: {
    material: "steel",
    half: [0.04, 0.04],
    centre: [0, 0],
    round: true,
    height: 2.9,
    radius: 0.04,
    hold: 2_600,
    post: true,
    bends: 10,
    stump: ANCHOR,
    whole: { model: "sign", mass: 11, shapes: [pole(0.03, 1.46, 1.47), box(0.3, 0.3, 0.02, [0, 2.55, -0.05])] },
    bits: [
      { bit: "stone", count: 7, at: 0.05 },
      { bit: "metal", count: 3, at: 0.4 },
    ],
  },
  bollard: {
    material: "iron",
    half: [0.085, 0.085],
    centre: [0, 0],
    round: true,
    height: 0.94,
    radius: 0.06,
    hold: 26_000,
    stump: ANCHOR,
    whole: { model: "bollard", mass: 27, shapes: [pole(0.062, 0.46, 0.47)] },
    bits: [
      { bit: "stone", count: 14, at: 0.05 },
      { bit: "metal", count: 5, at: 0.3 },
    ],
  },
  hydrant: {
    material: "iron",
    half: [0.17, 0.17],
    centre: [0, 0],
    round: true,
    height: 0.88,
    radius: 0.12,
    hold: 19_000,
    stump: ANCHOR,
    leak: 45,
    whole: { model: "hydrant", mass: 58, shapes: [pole(0.11, 0.43, 0.44)] },
    bits: [
      { bit: "metal", count: 6, at: 0.2 },
      { bit: "stone", count: 8, at: 0.05 },
    ],
  },
  fountain: {
    material: "iron",
    half: [0.3, 0.4],
    centre: [0, -0.24],
    round: false,
    height: 1.26,
    radius: 0.13,
    hold: 44_000,
    stump: ANCHOR,
    leak: 45,
    whole: { model: "fountain", mass: 170, shapes: [pole(0.125, 0.62, 0.63), box(0.2, 0.05, 0.2, [0, 0.24, -0.2])] },
    bits: [
      { bit: "metal", count: 6, at: 0.4 },
      { bit: "stone", count: 16, at: 0.05 },
    ],
  },
  bin: {
    material: "steel",
    half: [0.225, 0.225],
    centre: [0, 0],
    round: true,
    height: 1,
    radius: 0.2,
    hold: 1_300,
    whole: { model: "bin", mass: 24, shapes: [pole(0.21, 0.49, 0.5)] },
    spill: [
      { piece: BAG, at: [0.1, 0.35, 0.05], burst: 1.4 },
      { piece: BAG, at: [-0.08, 0.6, -0.06], yaw: 2, burst: 1.4 },
    ],
    bits: [{ bit: "litter", count: 34, at: 0.7 }],
  },
  bench: {
    material: "wood",
    half: [0.9, 0.3],
    centre: [0, 0.03],
    round: false,
    height: 0.84,
    radius: 0.5,
    hold: 5_000,
    whole: {
      model: "bench",
      mass: 68,
      shapes: [box(0.88, 0.21, 0.25, [0, 0.22, 0.02]), box(0.88, 0.2, 0.04, [0, 0.64, 0.27])],
    },
    shatters: {
      from: 8.5,
      work: 3_000,
      into: [
        { piece: LEG, at: [-0.66, 0, 0], burst: 0.8 },
        { piece: LEG, at: [0.66, 0, 0], burst: 0.8 },
        { piece: SEAT, burst: 0.5 },
        { piece: BACK, burst: 1 },
      ],
    },
    bits: [
      { bit: "splinter", count: 26, at: 0.45 },
      { bit: "metal", count: 4, at: 0.3 },
    ],
  },
  container: {
    material: "plastic",
    half: [0.9, 0.62],
    centre: [0, 0],
    round: false,
    height: 1.6,
    radius: 0.8,
    hold: 0,
    whole: {
      model: "container",
      mass: 250,
      shapes: [box(0.84, 0.66, 0.6, [0, 0.82, 0]), box(0.68, 0.08, 0.48, [0, 0.08, 0])],
    },
    bits: [{ bit: "litter", count: 18, at: 1.3 }],
  },
  planter: {
    material: "concrete",
    half: [0.5, 0.5],
    centre: [0, 0],
    round: true,
    height: 0.7,
    radius: 0.45,
    hold: 0,
    whole: { model: "planter", mass: 430, shapes: [pole(0.46, 0.35, 0.355)] },
    shatters: {
      from: 7.5,
      work: 22_000,
      into: [0, 1, 2, 3].map((k) => ({ piece: SHARD, yaw: (k * Math.PI) / 2, burst: 1.1 })),
    },
    stump: SOIL,
    bits: [
      { bit: "soil", count: 60, at: 0.5 },
      { bit: "stone", count: 22, at: 0.4 },
      { bit: "leaf", count: 24, at: 0.9 },
    ],
  },
  bus_shelter: {
    material: "steel",
    half: [1.85, 0.67],
    centre: [0, 0],
    round: false,
    height: 2.4,
    radius: 0.06,
    hold: 40_000,
    panes: 1.8,
    whole: {
      model: "bus_shelter",
      mass: 390,
      shapes: [box(1.9, 0.06, 0.72, [0, 2.42, 0]), box(1.8, 1.17, 0.05, [0, 1.18, 0.62])],
    },
    bits: [
      { bit: "metal", count: 14, at: 1 },
      { bit: "stone", count: 12, at: 0.05 },
    ],
  },
  terrace_set: {
    material: "steel",
    half: [0.6, 0.6],
    centre: [0, 0],
    round: true,
    height: 0.76,
    radius: 0.35,
    hold: 0,
    whole: TABLE,
    shatters: { from: 0, work: 0, into: [{ piece: TABLE }, { piece: PARASOL, burst: 2.4 }, ...CHAIRS] },
    bits: [{ bit: "glass", count: 8, at: 0.8 }],
  },
};

/** Trunks thicker than this hold against anything on wheels, metres. */
const THICK = 0.18;

/** The trunk as the physics has it: see shapeTiles() in cell-physics.ts. */
export const trunkRadius = (height: number) => Math.min(0.32, Math.max(0.09, height * 0.018));

/** Work to snap a trunk, J. Infinity when no car can. */
export function trunkHold(height: number): number {
  const radius = trunkRadius(height);
  return radius > THICK ? Infinity : 45_000 * (radius / 0.1) ** 3;
}

/** Trunk and what hangs on it, kg. */
export const treeMass = (height: number) => 1100 * Math.PI * trunkRadius(height) ** 2 * height * 0.55;

/** Trees come in all heights; their bodies in these, metres. */
export const TREE_HEIGHTS = [4, 5, 6, 7, 8, 9, 10] as const;
export const treeSize = (height: number) =>
  Math.min(TREE_HEIGHTS.length - 1, Math.max(0, Math.round(height) - TREE_HEIGHTS[0]));
export const TREES: readonly PieceKind[] = TREE_HEIGHTS.map((height) => ({
  model: "tree",
  mass: treeMass(height),
  shapes: [
    pole(trunkRadius(height) * 0.9, height * 0.4, height * 0.4),
    box(height * 0.12, height * 0.14, height * 0.12, [0, height * 0.72, 0]),
  ],
}));

/** Every kind of piece there is, so that all shapes can be made beforehand. */
export function allPieces(): Set<PieceKind> {
  const all = new Set<PieceKind>(TREES);
  all.add(STUMP);
  for (const kind of Object.values(KINDS)) {
    all.add(kind.whole);
    if (kind.stump) all.add(kind.stump);
    for (const { piece } of [...(kind.spill ?? []), ...(kind.shatters?.into ?? [])]) all.add(piece);
  }
  return all;
}
