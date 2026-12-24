import type { Sink, Wall } from "../../walls";
import { FACE, LAYER, pack } from "../../writers";
import { lettering } from "../landmark-signs";
import { aluminium, white, glass, banner } from "../facades";

export function chamberOfCommerce(sink: Sink, wall: Wall, top: number) {
  const { solid } = sink;
  const { frame, lo, ground } = wall;
  const w = frame.length;
  solid.box(frame, 0, w, lo, top, -0.1, 0, white, FACE.front);
  if (w < 4 || top - lo < 9) return;
  const main = frame.nx > 0.95 && w > 20;
  const a = main ? w * 0.29 : 0.45,
    b = main ? w * 0.86 : w - 0.55;
  const step = (top - ground - 8) / 4;
  for (let i = 0; i < 4; i++) {
    const y = top - 5.3 - i * step;
    solid.box(frame, a, b, y, y + step * 0.48, 0, 0.04, pack(0x829c9e, LAYER.tintedGlass));
    solid.box(frame, a, b, y + step * 0.48, y + step * 0.48 + 0.13, 0, 0.32, aluminium);
    solid.box(frame, a, b, y - 0.12, y, 0, 0.2, aluminium);
    for (let x = a + 1.8; x < b; x += 1.8) solid.box(frame, x - 0.04, x + 0.04, y, y + step * 0.48, 0.04, 0.1, white);
  }
  solid.box(frame, a, b, lo, ground + 3.4, 0, 0.06, glass);
  solid.box(frame, a, b, ground + 3.4, ground + 3.9, 0, 0.35, banner);
  if (main) {
    lettering(solid, frame, "Cambra de Comerç de Sabadell", w * 0.53, top - 3, w * 0.81, 2.2, 0.12);
    const cx = w * 0.14,
      cy = top - 1.8;
    for (let i = 0; i < 24; i++) {
      const point = (j: number, r: number) => [
        cx + r * Math.cos(0.32 + j * 0.235),
        cy + r * Math.sin(0.32 + j * 0.235),
        0.16,
      ];
      solid.quad(
        frame,
        [...point(i, 1.56), ...point(i + 1, 1.56), ...point(i + 1, 0.89), ...point(i, 0.89)],
        [0, 0, 1, 0, 1, 1, 0, 1],
        banner,
      );
    }
    solid.box(frame, cx, cx + 2.25, cy - 0.16, cy + 0.16, 0, 0.18, banner);
  }
  return;
}
