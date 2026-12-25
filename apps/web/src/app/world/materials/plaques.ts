import { CanvasTexture } from "three";
import { LETTERS, SHEET_ROW, SQUARE } from "@arraona/engine";
import { lettering, loadLettering } from "../../signs/pictograms";
import { createPlaqueNodeMaterial } from "./plaques-webgpu";

const SIDE = 1024;

async function letterSheet(): Promise<CanvasTexture> {
  await loadLettering();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const c = canvas.getContext("2d")!;
  c.fillRect(0, 0, SIDE, SIDE);
  c.fillStyle = "#fff";
  const square = SIDE / SHEET_ROW;
  const size = square / SQUARE;
  c.font = lettering(size);
  c.textAlign = "center";
  [...LETTERS].forEach((letter, i) =>
    c.fillText(letter, ((i % SHEET_ROW) + 0.5) * square, (Math.floor(i / SHEET_ROW) + 0.5) * square + size * 0.32),
  );
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 8;
  return texture;
}

/** Pale stone with red letters. */
export async function createPlaqueMaterial() {
  return createPlaqueNodeMaterial(await letterSheet());
}
