import type { Sink, Wall } from "../../walls";
import { FACE } from "../../writers";
import { lettering } from "../landmark-signs";
import { aluminium, panel, white, charcoal, glass, mullion } from "../facades";

export function hospital(sink: Sink, wall: Wall, top: number, wing: boolean) {
  const { solid } = sink;
  const { frame, lo, ground } = wall;
  const w = frame.length;
  solid.box(frame, 0, w, lo, top, -0.1, 0, white, FACE.front);
  if (top < 16) {
    if (w > 4) solid.box(frame, 0.3, w - 0.3, lo, top - 0.25, 0, 0.04, glass);
    return;
  }
  if (!wing) {
    if (w > 8 && lo < ground + 3 && ground + 3 < top) {
      solid.box(frame, 0.4, w - 0.4, Math.max(lo, ground + 0.45), ground + 3, 0, 0.04, glass);
      for (let x = 4; x < w - 0.4; x += 4)
        solid.box(frame, x - 0.07, x + 0.07, Math.max(lo, ground + 0.45), ground + 3, 0.04, 0.13, white);
    }
    for (let y = top - 1.6; y > lo; y -= 4.12) {
      solid.box(frame, 0, w, y, y + 1.47, 0, 0.045, charcoal);
      if (w > 8)
        for (let i = 1; i < 6; i++) solid.box(frame, 0, w, y + i * 0.24, y + i * 0.24 + 0.05, 0.045, 0.18, mullion);
    }
    if (frame.nz > 0.8 && w > 50) {
      solid.box(frame, w * 0.62 - 3, w * 0.62 + 3, top, top + 2, -0.3, 0.1, white, 63);
      lettering(solid, frame, "Parc Taulí", w * 0.62, top, 6, 2, 0.12);
    }
  } else if (w > 3 && top - lo > 8) {
    const entry = ground + 4.1;
    solid.box(frame, 0, w, lo, entry, 0, 0.08, charcoal);
    solid.box(frame, 0, w, entry, entry + 0.29, 0, 1.65, white);
    solid.box(frame, 0, w, entry + 0.29, entry + 3, 0, 0.12, mullion);
    for (let x = 0.2; x < w; x += 0.31)
      solid.box(frame, x - 0.035, x + 0.035, entry + 0.29, entry + 3, 0.12, 0.23, aluminium);
    for (let x = 0.65; x < w - 0.5; x += 1.13)
      solid.box(frame, x - 0.18, x + 0.18, entry + 3, top - 2.8, 0, 0.045, charcoal);
    solid.box(frame, 0, w, (top + entry) / 2, (top + entry) / 2 + 0.36, 0, 0.22, white);
    solid.box(frame, 0, w, top - 2.8, top - 2.65, 0, 0.16, aluminium);
    if (frame.nz > 0.8 && w > 15) {
      lettering(solid, frame, "URGÈNCIES", 4.8, entry - 1.18, 7, 1.1, 0.14);
      for (const x of [0.5, w - 0.5]) solid.box(frame, x - 0.18, x + 0.18, lo, entry, 1.14, 1.5, panel, 63);
    }
  }
}
