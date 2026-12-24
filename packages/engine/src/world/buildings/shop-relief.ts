import { SIGN_BACKGROUND } from "./palette";
import { ATTACHED, LAYER, pack, type Frame, type SolidWriter } from "./writers";

export function fascia(
  solid: SolidWriter,
  f: Frame,
  index: number,
  band: { c: number; width: number; y: number; height: number },
) {
  const { c, width, y, height } = band;
  if (index === 10) {
    const cross = pack(0x009d54, LAYER.plain);
    const x = c - width / 2;
    solid.box(f, x - 0.05, x + 0.05, y + 0.22, y + 0.32, 0, 0.74, cross);
    solid.box(f, x - 0.05, x + 0.05, y, y + 0.54, 0.38, 0.52, cross);
  }
  const text = Math.min(width, height * 4);
  const h = Math.min(height, text / 4);
  const body = pack(SIGN_BACKGROUND[index]!, LAYER.plain);
  solid.box(f, c - width / 2, c + width / 2, y, y + h, 0, 0.09, body, ATTACHED);
  const u = (index % 4) / 4;
  const v = 1 - Math.floor(index / 4) / 16;
  const a = c - text / 2;
  const b = c + text / 2;
  solid.quad(
    f,
    [a, y, 0.096, b, y, 0.096, b, y + h, 0.096, a, y + h, 0.096],
    [u + 0.001, v - 0.0615, u + 0.249, v - 0.0615, u + 0.249, v - 0.001, u + 0.001, v - 0.001],
    pack(0xffffff, LAYER.sign),
  );
}

export function canopy(
  solid: SolidWriter,
  f: Frame,
  color: number,
  cloth: { u0: number; u1: number; y: number; out: number },
) {
  const { u0, u1, y, out } = cloth;
  const low = y - out * 0.42;
  const uv = [u0, 0, u1, 0, u1, 1, u0, 1];

  solid.quad(f, [u0, low, out, u1, low, out, u1, y, 0.05, u0, y, 0.05], uv, color);
  solid.quad(f, [u0, y - 0.01, 0.05, u1, y - 0.01, 0.05, u1, low - 0.01, out, u0, low - 0.01, out], uv, color);
  solid.quad(f, [u0, low - 0.2, out, u1, low - 0.2, out, u1, low, out, u0, low, out], uv, color);
  solid.quad(
    f,
    [u1, low - 0.2, out - 0.01, u0, low - 0.2, out - 0.01, u0, low, out - 0.01, u1, low, out - 0.01],
    uv,
    color,
  );
}
