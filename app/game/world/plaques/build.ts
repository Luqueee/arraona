import { chunkIndex, type PropsFile } from "../../contracts";
import { LETTERS, linesOf, PLAQUE_HEIGHT, SHEET_ROW, SQUARE, widthOf } from "../../signs/letters";
import { type Chunked, chunk } from "../chunked";

/** Metres. */
const PLAQUE = { width: 0.72, height: 0.36, thick: 0.026 };
const MARGIN = 0.038;
/** Letters lie this far in front of the stone, so that they win from afar as well. */
const RELIEF = 0.004;
const LEADING = 1.02;

/** The names of the streets on the corners. uv is the place in the sheet of letters, below zero on the bare stone. */
export function buildPlaques(
  plaques: PropsFile["plaques"],
  groundHeight: (x: number, z: number) => number,
): Chunked | null {
  if (!plaques?.length) return null;
  const parts = [...Map.groupBy(plaques, ({ x, z }) => chunkIndex(x, z)).values()].map((group) => {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    for (const { x, z, heading, name } of group) {
      const middle = groundHeight(x, z) + PLAQUE_HEIGHT;
      const [nx, nz] = [-Math.sin(heading), -Math.cos(heading)];
      // `right` of those who read it, and out of the wall.
      const point = (right: number, up: number, out: number) => [
        x + nz * right + nx * out,
        middle + up,
        z - nx * right + nz * out,
      ];
      const quad = (corners: number[][], normal: number[], uv: number[]) => {
        const first = positions.length / 3;
        for (const corner of corners) {
          positions.push(...corner);
          normals.push(...normal.map((v) => v * 32767), 0);
        }
        uvs.push(...uv);
        indices.push(first, first + 1, first + 2, first, first + 2, first + 3);
      };
      const [w, h, t] = [PLAQUE.width / 2, PLAQUE.height / 2, PLAQUE.thick];
      const bare = [-1, -1, -1, -1, -1, -1, -1, -1];
      const face = [nx, 0, nz];
      // Negative U distinguishes the stone from the letter atlas. Front UVs in metres.
      quad([point(-w, -h, t), point(w, -h, t), point(w, h, t), point(-w, h, t)], face, [
        -2 - w,
        -h,
        -2 + w,
        -h,
        -2 + w,
        h,
        -2 - w,
        h,
      ]);
      quad([point(-w, h, t), point(w, h, t), point(w, h, 0), point(-w, h, 0)], [0, 1, 0], bare);
      quad([point(-w, -h, 0), point(w, -h, 0), point(w, -h, t), point(-w, -h, t)], [0, -1, 0], bare);
      quad([point(w, -h, t), point(w, -h, 0), point(w, h, 0), point(w, h, t)], [nz, 0, -nx], bare);
      quad([point(-w, -h, 0), point(-w, -h, t), point(-w, h, t), point(-w, h, 0)], [-nz, 0, nx], bare);

      const lines = linesOf(/^la rambla$/i.test(name) ? "Rambla" : name);
      const base = Math.min(0.14, (PLAQUE.height - 2 * MARGIN) / (lines.length * LEADING * 0.86));
      lines.forEach((line, i) => {
        const size =
          base * (/^(DE|DE LA|DE LES|DELS|DEL)$/.test(line) ? 0.76 : i === 0 && lines.length > 1 ? 0.91 : 1.08);
        const letters = [...line];
        const full = letters.reduce((sum, l) => sum + widthOf(l), 0) * size;
        const squeeze = Math.min(1, (PLAQUE.width - 2 * MARGIN) / full);
        const up = ((lines.length - 1) / 2 - i) * base * LEADING * 0.86;
        let right = (-full * squeeze) / 2;
        for (const letter of letters) {
          const width = widthOf(letter);
          const at = LETTERS.indexOf(letter);
          if (at >= 0) {
            const [u, v] = [((at % SHEET_ROW) + 0.5) / SHEET_ROW, (Math.floor(at / SHEET_ROW) + 0.5) / SHEET_ROW];
            const [du, dv] = [width / 2 / SQUARE / SHEET_ROW, 0.5 / SQUARE / SHEET_ROW];
            const [a, b, half, o] = [right, right + width * size * squeeze, size / 2, t + RELIEF];
            quad(
              [point(a, up - half, o), point(b, up - half, o), point(b, up + half, o), point(a, up + half, o)],
              face,
              [u - du, v + dv, u + du, v + dv, u + du, v - dv, u - du, v - dv],
            );
          }
          right += width * size * squeeze;
        }
      });
    }
    return {
      attributes: [
        { name: "position", array: new Float32Array(positions), size: 3 },
        { name: "normal", array: new Int16Array(normals), size: 4 },
        { name: "uv", array: new Float32Array(uvs), size: 2 },
      ],
      indices: new Uint32Array(indices),
    };
  });
  return chunk(parts);
}
