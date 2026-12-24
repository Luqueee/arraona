import { LAYER, pack, type Frame, type SolidWriter } from "../writers";

// Two additional rows above the 4 × 16 shop signs. The decoded bitmap is already flipped.
const signs = [
  ["El Corte Inglés", "#ffffff", "#203949"],
  ["GRAN  HOTEL  VERDI", "#fffdf0", "#3e3937"],
  ["HOTEL SABADELL", "#fff8dc", "#383435"],
  ["Cambra de Comerç de Sabadell", "#29292a", "#f8f7f4"],
  ["BancSabadell", "#984c25", "#d2c19f"],
  ["BS", "#ffffff", "#1d3044"],
  ["Parc Taulí", "#202a31", "#ffffff"],
  ["URGÈNCIES", "#ffffff", "#384246"],
] as const;

export function withLandmarks(bitmap: ImageBitmap) {
  const canvas = new OffscreenCanvas(2048, 2304);
  const c = canvas.getContext("2d")!;
  c.drawImage(bitmap, 0, 0);
  bitmap.close();
  signs.forEach(([text, ink, bg], i) => {
    c.save();
    c.translate((i % 4) * 512, 2176 + Math.floor(i / 4) * 128);
    c.scale(1, -1);
    c.fillStyle = bg;
    c.fillRect(0, 0, 512, 128);
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillStyle = ink;
    c.font = i === 0 ? "italic bold 80px cursive" : "bold 76px sans-serif";
    if (text === "Parc Taulí") {
      for (const [x, y, color] of [
        [62, 72, "#158770"],
        [94, 43, "#315a88"],
      ] as const) {
        c.fillStyle = color;
        c.beginPath();
        c.arc(x, y, 26, 0, 2 * Math.PI);
        c.fill();
      }
      c.fillStyle = ink;
      c.fillText(text, 310, 49, 344);
      c.font = "bold 25px sans-serif";
      c.fillText("Hospital Universitari", 310, 95);
    } else c.fillText(text, 256, 68, 476);
    c.restore();
  });
  return canvas.transferToImageBitmap();
}

export function lettering(
  solid: SolidWriter,
  f: Frame,
  text: (typeof signs)[number][0],
  x: number,
  y: number,
  w: number,
  h: number,
  d: number,
  vertical = false,
) {
  const index = signs.findIndex((s) => s[0] === text);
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
