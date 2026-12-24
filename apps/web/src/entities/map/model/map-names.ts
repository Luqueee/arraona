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
  for (const sprite of sprites) {
    const dx = sprite.x - x;
    const dz = sprite.z - z;
    const margin = reach + sprite.sw / 2 / scale;
    if (dx * dx + dz * dz > margin * margin) continue;
    const upright = Math.cos(sprite.angle + heading) < 0 ? -1 : 1;
    const a = Math.cos(sprite.angle + heading) * upright;
    const b = Math.sin(sprite.angle + heading) * upright;
    ctx.setTransform(a, b, -b, a, cx + (dx * cos - dz * sin) * scale, cy + (dx * sin + dz * cos) * scale);
    ctx.drawImage(
      image,
      sprite.sx,
      sprite.sy,
      sprite.sw,
      rowHeight,
      -sprite.sw / 2,
      -rowHeight / 2,
      sprite.sw,
      rowHeight,
    );
  }
}
