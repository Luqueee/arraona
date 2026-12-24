import type { Sink, Wall } from "../../walls";
import { FACE } from "../../writers";
import { lettering } from "../landmark-signs";
import { aluminium, panel, blue, mullion, banner, frontage } from "../facades";

export function departmentStore(sink: Sink, wall: Wall, top: number) {
  const { solid } = sink;
  const { frame, lo, ground } = wall;
  const w = frame.length;
  const avenue = frame.nx < -0.94;
  // El Corte Inglés: the ground-level arcade projects beyond the upper sales floors.
  if (top < 17) {
    const lintel = Math.min(top, ground + 3.45);
    if (lo < lintel) frontage(sink, wall, lintel);
    if (lintel < top) solid.box(frame, 0, w, Math.max(lo, lintel), top, -0.1, 0, panel, FACE.front);
    if (avenue && w > 50) {
      for (let x = 0.4; x < w; x += 6.2) solid.box(frame, x - 0.32, x + 0.32, lo, lintel, 0, 0.32, panel);
      solid.box(frame, 0, w, top - 3.1, top - 1.05, 0, 0.13, mullion);
      for (let y = top - 2.85; y < top - 1.05; y += 0.3) solid.box(frame, 0, w, y, y + 0.045, 0.13, 0.16, aluminium);
      for (const x of [w * 0.29, w * 0.72]) {
        lettering(solid, frame, "El Corte Inglés", x, top - 3.16, 10, 2.2, 0.19);
        solid.box(frame, x - 4.1, x + 4.1, lintel - 0.28, lintel, 0, 1.24, aluminium);
      }
    }
    return;
  }
  solid.box(frame, 0, w, lo, top, -0.1, 0, panel, FACE.front);
  const height = top - lo;
  solid.box(frame, 0, w, Math.max(lo, top - 2.6), top, 0, 0.1, blue);
  if (w < 5 || height < 6) return;
  const bays = Math.max(1, Math.round(w / 15));
  const bay = w / bays;
  for (let i = 0; i < bays; i++) {
    if (i > 0)
      for (const offset of [-0.54, 0.54]) {
        const x = i * bay + offset;
        solid.box(frame, x - 0.26, x + 0.26, lo, top + 0.38, 0, 0.72, panel, 63);
      }
    if (avenue && i === bays - 1) {
      solid.box(frame, w - bay + 1, w, top - 5, top, 0, 0.15, blue);
      solid.box(frame, w - 2, w, lo, top - 5, 0, 0.15, blue);
      lettering(solid, frame, "El Corte Inglés", w - bay * 0.5, top - 4.2, bay * 0.83, 3.55, 0.21);
    } else {
      for (let j = 1; j <= 3; j++) {
        const x = (i + j * 0.25) * bay;
        solid.box(frame, x - 0.49, x + 0.49, top - height * 0.4, top - 2.6, 0, 0.065, blue);
      }
    }
  }
  if (avenue && w > 50) solid.box(frame, w * 0.56, w * 0.67, lo + 2, lo + height * 0.42, 0, 0.14, banner);
}
