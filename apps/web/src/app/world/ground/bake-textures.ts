// Bakes public/textures/ground. Run with `bun apps/web/src/app/world/ground/bake-textures.ts`; the game never imports it.
//   *_c.webp   sRGB colour, ambient occlusion baked in
//   *_n.jpg    normal x and y (OpenGL) in red and green, roughness in blue
//   noise.webp three independent tileable noises
// Poly Haven sources are cached in data/cache/ground.
import { mkdir } from "node:fs/promises";

import { covers } from "./baking/covers";
import { noise } from "./baking/noise";
import { OUT } from "./baking/output";
import { granite, panot, slabs } from "./baking/paving";
import { photo, CACHE } from "./baking/photo";

await mkdir(OUT, { recursive: true });
await mkdir(CACHE, { recursive: true });
await Promise.all([
  photo("asphalt", "asphalt_04", 2048, [0.128, 0.126, 0.122], 0.6),
  photo("cracks", "asphalt_02", 2048, [0.112, 0.111, 0.108], 0.6),
  photo("cobble", "cobblestone_04", 1024, [0.19, 0.182, 0.17], 0.8),
  photo("concrete", "concrete_floor_worn_001", 1024, [0.33, 0.32, 0.295], 0.5),
  photo("soil", "dirt", 1024, [0.33, 0.235, 0.145], 0.8),
  photo("grass", "leafy_grass", 1024, [0.085, 0.115, 0.032], 0.75),
]);
await panot();
await granite();
await slabs();
await noise();
await covers();
