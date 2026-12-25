import { type BufferGeometry, type Mesh } from "three";

import { type PropField, type Level } from "../field";
import { FURNITURE } from "../furniture";
import { plateGeometry } from "../plates";
import { twinLamp } from "./geometry";

/** Metres at which each tree level gives way to the next. */
export const TREE_REACH = [32, 78, 165] as const;
const HORIZON = 1600;
const SHADOW_REACH = [42, 165, 420] as const;
export const GLASS = "bus_shelter_glass";
const PIECE_REACH = { near: 14, far: 150, shadow: 45 } as const;

type Materials = Parameters<PropField["define"]>[2];
type Meshes = Map<string, Mesh<BufferGeometry>>;
type LevelFor = (name: string, from: number, until: number) => Level;
type Context = { field: PropField; meshes: Meshes; level: LevelFor; movable: string[] };

/** Register tree detail levels and their distant billboard cards. */
function defineTrees(
  { field, meshes, level, movable }: Context,
  cards: BufferGeometry,
  treeMaterials: Materials,
  cardMaterials: Materials,
) {
  for (const name of meshes.keys()) {
    if (!name.endsWith("_lod2")) continue;
    const model = name.slice(0, -5);
    field.define(
      `tree:${model}`,
      TREE_REACH.map((until, lod) => level(`${model}_lod${lod}`, TREE_REACH[lod - 1] ?? 0, until)),
      treeMaterials,
      [level(`${model}_lod1`, 0, SHADOW_REACH[0]), level(`${model}_lod2`, SHADOW_REACH[0], SHADOW_REACH[1])],
      true,
    );
    movable.push(`tree:${model}`);
  }
  field.define(
    "cards",
    [{ geometry: cards, from: TREE_REACH[2], until: HORIZON }],
    cardMaterials,
    [{ geometry: cards, from: SHADOW_REACH[1], until: SHADOW_REACH[2] }],
    true,
  );
}

/** Register furniture, including custom street lamps. */
function defineFurniture({ field, meshes, level, movable }: Context, materials: Materials) {
  for (const [type, { near, far, shadow }] of Object.entries(FURNITURE)) {
    field.define(type, [level(`${type}_lod0`, 0, near), level(`${type}_lod1`, near, far)], materials, [
      level(`${type}_lod1`, 0, shadow),
    ]);
    movable.push(type);
  }
  field.define("lamp_eix", [level("lamp_eix_lod0", 0, 40), level("lamp_eix_lod1", 40, 420)], materials, [
    level("lamp_eix_lod1", 0, 110),
  ]);
  movable.push("lamp_eix");
  const twin = twinLamp(meshes.get("lamp_post_lod1")!.geometry);
  field.define(
    "paraires",
    [
      { geometry: twinLamp(meshes.get("lamp_post_lod0")!.geometry), from: 0, until: 32 },
      { geometry: twin, from: 32, until: FURNITURE.lamp_post.far },
    ],
    materials,
    [{ geometry: twin, from: 0, until: FURNITURE.lamp_post.shadow }],
  );
  movable.push("paraires");
}

/** Register broken pieces after their intact furniture. */
function definePieces({ field, level, movable }: Context, pieces: Meshes, materials: Materials) {
  for (const name of pieces.keys()) {
    if (!name.endsWith("_lod0")) continue;
    const model = name.slice(0, -5);
    const { near, far, shadow } = PIECE_REACH;
    field.define(`piece:${model}`, [level(name, 0, near), level(`${model}_lod1`, near, far)], materials, [
      level(`${model}_lod1`, 0, shadow),
    ]);
    movable.push(`piece:${model}`);
  }
}

/** Register all prop levels in their original rendering order. */
export function defineProps(options: {
  field: PropField;
  meshes: Meshes;
  pieces: Meshes;
  cards: BufferGeometry;
  treeMaterials: Materials;
  cardMaterials: Materials;
  itemMaterials: Materials;
  plateMaterials: Materials;
  glass: Materials["lit"];
}): string[] {
  const { field, meshes, pieces, cards, treeMaterials, cardMaterials, itemMaterials, plateMaterials, glass } = options;
  const movable = ["cards"];
  const level: LevelFor = (name, from, until) => ({ geometry: meshes.get(name)!.geometry, from, until });
  const context = { field, meshes, level, movable };
  defineTrees(context, cards, treeMaterials, cardMaterials);
  defineFurniture(context, itemMaterials);
  definePieces(context, pieces, itemMaterials);
  field.define(GLASS, [level("bus_shelter_glass_lod0", 0, FURNITURE.bus_shelter.far)], { lit: glass, depth: null }, []);
  const plates = plateGeometry();
  field.define("plates", [{ geometry: plates, from: 0, until: FURNITURE.sign.far }], plateMaterials, [
    { geometry: plates, from: 0, until: FURNITURE.sign.shadow },
  ]);
  movable.push("plates");
  field.define("pit", [level("tree_pit_lod0", 0, 90)], { lit: itemMaterials.lit, depth: null }, []);
  return movable;
}
