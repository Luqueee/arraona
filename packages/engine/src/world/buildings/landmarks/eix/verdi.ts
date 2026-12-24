import type { Sink, Wall } from "../../walls";
import { FACE, LAYER, pack } from "../../writers";
import { lettering } from "../landmark-signs";
import { aluminium, stone, panel, mullion, soffit, frontage } from "../facades";

export function granHotelVerdi(sink: Sink, wall: Wall, top: number) {
  const { solid } = sink;
  const { frame, lo, ground } = wall;
  const w = frame.length;
  const avenue = frame.nx < -0.94;
  if (top < 20) {
    const lintel = Math.min(top, ground + 4.1);
    if (lo < lintel) frontage(sink, wall, lintel);
    if (lintel < top) solid.box(frame, 0, w, Math.max(lo, lintel), top, -0.1, 0, stone, FACE.front);
    if (avenue && w > 20)
      for (let x = 1; x < w - 5; x += 6) {
        solid.box(frame, x - 0.35, x + 0.35, lo, top, 0, 0.28, panel);
        solid.quad(
          frame,
          [x + 0.4, lintel - 0.85, 2, x + 5.4, lintel - 0.85, 2, x + 5.4, lintel, 0.1, x + 0.4, lintel, 0.1],
          [0, 0, 5, 0, 5, 2, 0, 2],
          pack(0x88393c, LAYER.fabric),
        );
        solid.box(frame, x + 0.4, x + 5.4, lintel - 1, lintel - 0.85, 1.94, 2, pack(0x722834));
      }
  } else {
    solid.box(frame, 0, w, lo, top, -0.1, 0, pack(0x596d7d, LAYER.tintedGlass), FACE.front);
    for (let y = top; y > lo; y -= 3.32) {
      solid.box(frame, 0, w, Math.max(lo, y - 0.28), y, 0, 0.54, aluminium);
      if (y - lo > 1) solid.box(frame, 0, w, y - 0.96, y - 0.28, 0, 0.09, mullion);
    }
    for (let x = 1; x < w - 0.1; x += 3.1) solid.box(frame, x - 0.07, x + 0.07, lo, top, 0, 0.16, mullion);
    if (avenue && w > 30) {
      solid.box(frame, 0, w * 0.88, top, top + 1.65, -0.45, 0.14, soffit, 63);
      solid.box(frame, 0, w * 0.88, top + 0.12, top + 1.48, 0.14, 0.16, mullion);
      solid.box(frame, 0, w * 0.88, top + 1.48, top + 1.65, -0.45, 0.45, aluminium);
      lettering(solid, frame, "GRAN  HOTEL  VERDI", w * 0.45, top, 22, 1.62, 0.19);
    }
  }
}
