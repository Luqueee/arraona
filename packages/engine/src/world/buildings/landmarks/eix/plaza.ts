import type { Sink, Wall } from "../../walls";
import { FACE, LAYER, pack } from "../../writers";
import { lettering } from "../landmark-signs";
import { stone, blue, charcoal, copper, mullion, frontage } from "../facades";

export function plazaFacade(sink: Sink, wall: Wall, top: number, bank: boolean) {
  const { solid } = sink;
  const { frame, lo } = wall;
  const w = frame.length;
  const bottom = bank ? 2 : 3.2;
  if (lo < bottom) frontage(sink, wall, Math.min(top, bottom));
  const base = Math.max(lo, bottom);
  if (base >= top) return;
  solid.box(frame, 0, w, base, top, -0.1, 0, stone, FACE.front);
  if (top - base < 7 || w < 1.5) return;
  if (bank) {
    const count = Math.max(1, Math.round(w / 10));
    const bay = w / count;
    for (let i = 0; i < count; i++) {
      const x = (i + 0.5) * bay;
      for (let j = 0; j < 4; j++) {
        const half = bay * (0.28 + Math.min(j, 3 - j) * 0.045);
        const y = base + 0.65 + (j * (top - base - 1.4)) / 4;
        solid.box(frame, x - half, x + half, y, y + (top - base - 1.4) / 4, 0, 0.39 + j * 0.09, copper);
        solid.box(frame, x - half, x + half, y, y + 0.1, 0.4 + j * 0.09, 0.51 + j * 0.09, mullion);
        for (let u = x - half; u < x + half; u += 0.79)
          solid.box(
            frame,
            u - 0.038,
            u + 0.038,
            y,
            y + (top - base - 1.4) / 4,
            0.37 + j * 0.09,
            0.5 + j * 0.09,
            pack(0x532e21, LAYER.iron),
          );
      }
    }
    solid.box(frame, 0, w, top - 0.55, top, 0, 0.25, mullion);
    solid.box(frame, 0, w, base - 0.29, base + 0.14, 0, 0.55, blue);
    if (frame.nx < -0.75 && w > 7) lettering(solid, frame, "BancSabadell", 1, base + 6, 1.55, 11, 0.09, true);
    if (frame.nx < -0.9 && w > 18) {
      solid.box(frame, w - 4, w, top, top + 3.6, -3.6, 0.1, mullion, 63);
      lettering(solid, frame, "BS", w - 2, top, 4, 3.6, 0.15);
    }
  } else {
    const floor = (top - base - 1.15) / 8;
    for (let i = 0; i < 8; i++) {
      const y = base + (i + 0.24) * floor;
      if (i === 0 || i === 7) {
        const n = Math.max(1, Math.round(w / 2.5));
        for (let j = 0; j < n; j++) {
          const x = ((j + 0.5) * w) / n;
          solid.box(frame, x - 0.57, x + 0.57, y, y + 0.5 * floor, 0, 0.035, charcoal);
        }
      } else {
        solid.box(frame, 0, w, y, y + 0.53 * floor, 0, 0.05, charcoal);
        for (let x = 2.5; x < w; x += 2.5)
          solid.box(frame, x - 0.025, x + 0.025, y, y + 0.53 * floor, 0.05, 0.08, mullion);
        solid.box(frame, 0, w, y - 0.12, y, 0, 0.23, stone);
      }
    }
    solid.box(frame, 0, w, top - 1.15, top, 0, 0.12, mullion);
    if (frame.nz < -0.5 && w > 18) lettering(solid, frame, "HOTEL SABADELL", w / 2, top - 1.28, 13, 1.54, 0.16);
  }
}
