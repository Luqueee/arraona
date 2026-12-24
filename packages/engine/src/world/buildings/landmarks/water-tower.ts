import type { Sink } from "../walls";
import { FACE, LAYER, makeFrame, pack, RAIL } from "../writers";

/** Torre de l'Aigua, parcel 6012402DG2061B. Eight supports and a tank 25 m above grade. */
export function addWaterTower({ solid, rail }: Sink, base: number) {
  const x = -460.03,
    z = 234.87;
  const concrete = pack(0xe4d9bf, LAYER.concrete);
  const ochre = pack(0xb6936d, LAYER.stone);
  const roof = pack(0x986346, LAYER.tile);
  const iron = pack(0x433f37, LAYER.iron);
  const frame = makeFrame(x, z, x + 1, z);
  const point = (angle: number, r: number, h: number) => [r * Math.cos(angle), base + h, -r * Math.sin(angle)];
  const uv = [0, 0, 3, 0, 3, 3, 0, 3];
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4,
      b = a + Math.PI / 4;
    function band(y: number, r: number, top: number, radius: number, color: number) {
      solid.quad(
        frame,
        [...point(a, r, y), ...point(b, r, y), ...point(b, radius, top), ...point(a, radius, top)],
        uv,
        color,
      );
    }
    const side = (r: number) =>
      makeFrame(x + r * Math.cos(a), z - r * Math.sin(a), x + r * Math.cos(b), z - r * Math.sin(b));
    const pier = makeFrame(x, z, x + Math.sin(a), z + Math.cos(a));
    // Inward-leaning legs: local outward normal points towards the axis.
    const corners = (r: number, w: number, y: number) => [
      [-w, y, -r + w],
      [w, y, -r + w],
      [w, y, -r - w],
      [-w, y, -r - w],
    ];
    const foot = corners(5.42, 0.47, base + 2.1),
      shoulder = corners(3.83, 0.31, base + 25);
    for (let k = 0; k < 4; k++) {
      const j = (k + 1) % 4;
      solid.quad(pier, [...foot[k]!, ...foot[j]!, ...shoulder[j]!, ...shoulder[k]!], uv, concrete);
    }
    // Stepped capitals flare out beneath the tank, as on the original tower.
    for (let k = 0; k < 4; k++) {
      const h = 22.8 + k * 0.4,
        r = 3.99 - k * 0.028,
        w = 0.37 + k * 0.1;
      solid.box(
        pier,
        -w,
        w,
        base + h,
        base + h + 0.32,
        -r - w,
        -r + w,
        concrete,
        FACE.back | FACE.front | FACE.left | FACE.right | FACE.top,
      );
    }
    const plinth = side(5.42);
    solid.box(plinth, 0, plinth.length, base, base + 2.1, -0.28, 0.28, concrete, FACE.back | FACE.front | FACE.top);
    rail.panel(plinth, 0, 0, plinth.length, 0, base + 2.1, 1.15, RAIL.bars, concrete, 0.45);
    band(24.4, 0.01, 24.4, 4.1, ochre);
    band(24.4, 4.1, 25.6, 5.1, concrete);
    band(25.6, 5.1, 26, 5.1, ochre);
    band(26, 5.1, 34, 4.91, concrete);
    band(34, 4.91, 34.6, 5.32, ochre);
    band(34.6, 5.32, 34.8, 5.32, concrete);
    band(34.8, 5.32, 34.8, 0.01, concrete);
    const f = side(4.88);
    solid.box(
      f,
      -0.17,
      0.17,
      base + 25.8,
      base + 39.1,
      -0.2,
      0.38,
      concrete,
      FACE.back | FACE.front | FACE.left | FACE.right,
    );
    solid.box(f, 0, f.length, base + 34.8, base + 39, -0.7, -0.6, iron, FACE.front);
    rail.panel(f, 0, 0.15, f.length, 0.15, base + 34.8, 1.16, RAIL.ornate, iron);
    band(38.6, 4.87, 39.3, 5.56, concrete);
    band(39.3, 5.56, 42.2, 3.06, roof);
    band(42.2, 3.06, 45.7, 0.96, roof);
    band(45.7, 0.96, 49.2, 0.17, roof);
    band(49.2, 0.17, 49.6, 0.42, iron);
    band(49.6, 0.42, 50, 0, iron);
  }
  // Four turns. Each landing joins the following one at exactly the same radius and height.
  for (let i = 0; i < 32; i++) {
    const a = (i * Math.PI) / 4,
      b = a + Math.PI / 4,
      h = 2.2 + i * 0.7,
      r = 5.14 - i * 0.05;
    const p = point(a, r, h),
      q = point(b, r - 0.05, h + 0.7);
    solid.quad(frame, [...p, ...q, ...point(b, r - 1.3, h + 0.7), ...point(a, r - 1.25, h)], uv, ochre);
    const f = makeFrame(x + p[0]!, z + p[2]!, x + q[0]!, z + q[2]!);
    solid.quad(
      frame,
      [
        ...point(a, r - 1.25, h - 0.2),
        ...point(b, r - 1.3, h + 0.5),
        ...point(b, r - 0.05, h + 0.5),
        ...point(a, r, h - 0.2),
      ],
      uv,
      concrete,
    );
    solid.quad(frame, [...point(a, r, h - 0.2), ...point(b, r - 0.05, h + 0.5), ...q, ...p], uv, concrete);
    rail.panel(f, 0, 0, f.length, 0, base + h, 1, RAIL.bars, iron, 0.7);
  }
}
