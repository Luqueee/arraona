import { LAYER, pack, type Frame, type SolidWriter } from "../writers";

// Two additional rows above the 4 × 16 shop signs. The decoded bitmap is already flipped.
export const landmarkSigns = [
  ["El Corte Inglés", "#ffffff", "#203949"],
  ["GRAN  HOTEL  VERDI", "#fffdf0", "#3e3937"],
  ["HOTEL SABADELL", "#fff8dc", "#383435"],
  ["Cambra de Comerç de Sabadell", "#29292a", "#f8f7f4"],
  ["BancSabadell", "#984c25", "#d2c19f"],
  ["BS", "#ffffff", "#1d3044"],
  ["Parc Taulí", "#202a31", "#ffffff"],
  ["URGÈNCIES", "#ffffff", "#384246"],
] as const;

export function lettering(
  solid: SolidWriter,
  f: Frame,
  text: (typeof landmarkSigns)[number][0],
  x: number,
  y: number,
  w: number,
  h: number,
  d: number,
  vertical = false,
) {
  const index = landmarkSigns.findIndex((s) => s[0] === text);
  const u = (index % 4) / 4 + 0.002,
    v = 1 + Math.floor(index / 4) / 16 + 0.002;
  const r = u + 0.246,
    t = v + 0.0585;
  const a = x - w / 2,
    b = x + w / 2;
  solid.quad(
    f,
    [a, y, d, b, y, d, b, y + h, d, a, y + h, d],
    vertical ? [r, v, r, t, u, t, u, v] : [u, v, r, v, r, t, u, t],
    pack(0xffffff, LAYER.sign),
  );
}
