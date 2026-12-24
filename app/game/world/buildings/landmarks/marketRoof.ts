import type { BuildingPart } from "../../../contracts";
import { FACE, LAYER, makeFrame, pack, type SolidWriter } from "../writers";

/** The corner entrance has a pale octagonal drum and a dark, ribbed cupola. */
export function addMarketDome(out: SolidWriter, part: BuildingPart) {
  const ring = part.ring;
  let x = 0,
    z = 0;
  for (let i = 0; i < ring.length; i += 2) {
    x += ring[i]!;
    z += ring[i + 1]!;
  }
  x /= ring.length / 2;
  z /= ring.length / 2;
  const f = makeFrame(x, z, x + ring[2]! - ring[0]!, z + ring[3]! - ring[1]!);
  const stone = pack(0xd8d0bd, LAYER.stone);
  const slate = pack(0x39454a, LAYER.metal);
  const rib = pack(0xc3bba8, LAYER.plain);
  const uv = [0, 0, 1, 0, 1, 1, 0, 1];
  const base = part.y1;
  const point = (angle: number, radius: number, y: number) => [radius * Math.cos(angle), y, radius * Math.sin(angle)];
  // Clockwise in the frame gives outward-facing sides and upward-facing roof planes.
  const band = (r0: number, y0: number, r1: number, y1: number, color: number) => {
    for (let i = 0; i < 16; i++) {
      const a = (-i * Math.PI) / 8,
        b = (-(i + 1) * Math.PI) / 8;
      out.quad(f, [...point(a, r0, y0), ...point(b, r0, y0), ...point(b, r1, y1), ...point(a, r1, y1)], uv, color);
    }
  };
  band(3.55, base + 0.03, 3.55, base + 0.28, stone);
  band(3.35, base + 0.28, 3.35, base + 0.95, stone);
  band(3.48, base + 0.95, 3.48, base + 1.12, stone);
  const levels = [
    [3.4, 1.12],
    [3.23, 2.15],
    [2.77, 3.15],
    [2.02, 4.05],
    [1.05, 4.72],
    [0.18, 5.05],
  ];
  for (let j = 1; j < levels.length; j++) {
    const [r0, y0] = levels[j - 1]!;
    const [r1, y1] = levels[j]!;
    band(r0!, base + y0!, r1!, base + y1!, slate);
    for (let i = 0; i < 8; i++) {
      const a = (-i * Math.PI) / 4;
      const width = 0.014;
      out.quad(
        f,
        [
          ...point(a + width, r0! + 0.015, base + y0! + 0.025),
          ...point(a - width, r0! + 0.015, base + y0! + 0.025),
          ...point(a - width, r1! + 0.015, base + y1! + 0.025),
          ...point(a + width, r1! + 0.015, base + y1! + 0.025),
        ],
        uv,
        rib,
      );
    }
  }
  out.box(
    f,
    -0.17,
    0.17,
    base + 5.04,
    base + 5.35,
    -0.17,
    0.17,
    stone,
    FACE.front | FACE.back | FACE.left | FACE.right | FACE.top,
  );
  out.box(
    f,
    -0.07,
    0.07,
    base + 5.35,
    base + 5.8,
    -0.07,
    0.07,
    stone,
    FACE.front | FACE.back | FACE.left | FACE.right | FACE.top,
  );
}
