import { CanvasTexture, SRGBColorSpace, Vector4 } from "three";

import * as Engine from "@arraona/engine";

import { loadLettering } from "./pictograms";
import { shapeOf } from "./plate-shape";
import { ART } from "./plates/catalogue";
import { panel } from "./plates/panel";
import { GREY } from "./plates/primitives";

const SIDE = 2048;

export interface PlateSheet {
  texture: CanvasTexture;
  /** By the number of a plate, which starts at 1: width, height and outline in metres. */
  sizes: Vector4[];
  /** Left, top, width and height in the sheet. */
  cells: Vector4[];
}

/** All plates in one picture. */
export async function plateSheet(): Promise<PlateSheet> {
  await loadLettering();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const c = canvas.getContext("2d")!;
  c.fillStyle = GREY;
  c.fillRect(0, 0, SIDE, SIDE);
  const places = Engine.layOut(Engine.PLATES, SIDE, 340);
  const sizes = [new Vector4()];
  const cells = [new Vector4()];
  for (const code of Engine.PLATE_CODES) {
    const { width, height } = Engine.PLATES[code]!;
    const cell = places[code]!;
    c.save();
    c.beginPath();
    // Its colours go on a little beyond its edge, for the smaller versions of the picture.
    c.rect(cell.x - 4, cell.y - 4, cell.width + 8, cell.height + 8);
    c.clip();
    c.translate(cell.x + cell.width / 2, cell.y + cell.height / 2);
    c.scale(cell.width / width, cell.height / height);
    const boards = Engine.PANELS[code];
    if (boards) panel(c, boards);
    else ART[code]!(c);
    c.restore();
    sizes.push(new Vector4(width, height, shapeOf(code), 0));
    cells.push(new Vector4(cell.x / SIDE, cell.y / SIDE, cell.width / SIDE, cell.height / SIDE));
  }
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 8;
  texture.colorSpace = SRGBColorSpace;
  return { texture, sizes, cells };
}
