import { ask } from "./map-client";
import type { Naming, Sprite } from "./map-protocol";

/** Names already written on one picture: setting type every frame costs more than all the rest of the map. */
export interface Names {
  image: ImageBitmap;
  rowHeight: number;
  sprites: Sprite[];
}

/** Close the image when done with it. */
export async function requestNames(about: Naming): Promise<Names> {
  const { image, rowHeight, sprites } = await ask("names", about);
  return { image: await createImageBitmap(image), rowHeight, sprites };
}

/** Upright names over a map centred at (x, z) on pixel (cx, cy) and turned by `heading`; `reach` is what is seen of it. */
export function drawNames(
  ctx: CanvasRenderingContext2D,
  { image, rowHeight, sprites }: Names,
  x: number,
  z: number,
  heading: number,
  scale: number,
  cx: number,
  cy: number,
  reach: number,
) {
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const top = -rowHeight / 2;
  for (const sprite of sprites) {
    const dx = sprite.x - x;
    const dz = sprite.z - z;
    const halfWidth = sprite.sw / 2;
    const margin = reach + halfWidth / scale;
    if (dx * dx + dz * dz > margin * margin) continue;
    const angle = sprite.angle + heading;
    const angleCos = Math.cos(angle);
    const upright = angleCos < 0 ? -1 : 1;
    const a = angleCos * upright;
    const b = Math.sin(angle) * upright;
    ctx.setTransform(a, b, -b, a, cx + (dx * cos - dz * sin) * scale, cy + (dx * sin + dz * cos) * scale);
    ctx.drawImage(image, sprite.sx, sprite.sy, sprite.sw, rowHeight, -halfWidth, top, sprite.sw, rowHeight);
  }
}
