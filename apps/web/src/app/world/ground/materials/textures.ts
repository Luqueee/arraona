import type { IUniform, Texture, Vector4 } from "three";

export const TEXTURES = {
  asphalt_c: "/textures/ground/asphalt_c.webp",
  asphalt_n: "/textures/ground/asphalt_n.jpg",
  cracks_c: "/textures/ground/cracks_c.webp",
  cracks_n: "/textures/ground/cracks_n.jpg",
  panot_c: "/textures/ground/panot_c.webp",
  panot_n: "/textures/ground/panot_n.jpg",
  stone_c: "/textures/ground/stone_c.webp",
  stone_n: "/textures/ground/stone_n.jpg",
  cobble_c: "/textures/ground/cobble_c.webp",
  cobble_n: "/textures/ground/cobble_n.jpg",
  concrete_c: "/textures/ground/concrete_c.webp",
  concrete_n: "/textures/ground/concrete_n.jpg",
  soil_c: "/textures/ground/soil_c.webp",
  soil_n: "/textures/ground/soil_n.jpg",
  grass_c: "/textures/ground/grass_c.webp",
  grass_n: "/textures/ground/grass_n.jpg",
  kerb_c: "/textures/ground/kerb_c.webp",
  kerb_n: "/textures/ground/kerb_n.jpg",
  covers_c: "/textures/ground/covers_c.webp",
  covers_n: "/textures/ground/covers_n.jpg",
  noise: "/textures/ground/noise.webp",
} as const;
export const TEXTURE_NAMES = Object.keys(TEXTURES) as (keyof typeof TEXTURES)[];
/** `symbols`: the sheet of the painted signs, white on black. */
export type TextureSet = Record<keyof typeof TEXTURES | "symbols", Texture>;

/** Photograph of the map from the air. */
export interface Photo {
  map: IUniform<Texture>;
  /** x and z of its north-west corner, width and height, metres. */
  frame: IUniform<Vector4>;
}
