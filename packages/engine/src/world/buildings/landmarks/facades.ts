import type { Sink, Wall } from "../walls";
import { FACE, LAYER, pack } from "../writers";

export const aluminium = pack(0xa6afb2, LAYER.iron);
export const stone = pack(0xdacdb9, LAYER.stone);
export const panel = pack(0xd4d5d3, LAYER.stone);
export const blue = pack(0x35608a, LAYER.tintedGlass);
export const white = pack(0xf1f0eb, LAYER.concrete);
export const charcoal = pack(0x28333b, LAYER.tintedGlass);
export const copper = pack(0xc0794b, LAYER.tintedGlass);
export const glass = pack(0x7196b4, LAYER.curtain);
export const west = pack(0x557ca6, LAYER.millenium);
export const crown = pack(0x9fb8c8, LAYER.curtain);
export const mullion = pack(0x404c54, LAYER.iron);
export const banner = pack(0xb64335);
export const soffit = pack(0x72787a, LAYER.concrete);

/** Street-level glazing is divided by metal frames, not opaque office spandrels. */
export function frontage({ solid }: Sink, { frame, lo, ground }: Wall, end: number) {
  const w = frame.length;
  solid.box(frame, 0, w, lo, end, -0.1, 0, glass, FACE.front);
  const head = ground + 3.15;
  if (w < 4 || lo >= head || end < head + 0.32) return;
  const bays = Math.ceil(w / 3.2);
  for (let i = 1; i < bays; i++) {
    const x = (w * i) / bays;
    solid.box(frame, x - 0.055, x + 0.055, lo, head, 0, 0.08, mullion);
  }
  solid.box(frame, 0, w, head, head + 0.22, 0, 0.48, soffit);
  solid.box(frame, 0, w, head + 0.17, head + 0.28, 0.47, 0.5, aluminium);
}
