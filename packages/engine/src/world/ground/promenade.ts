import { meshHeight, type GroundMesh } from "./geometry/mesh";
import type { Part } from "./geometry/surfaces";
import { PartWriter, type Point } from "./geometry/part-writer";
export function promenadeSteps(mesh: GroundMesh): Part {
  // Broad flights between the surveyed tree pits on the El Corte Inglés promenade.
  const stairs = new PartWriter();
  for (const z of [263, 286, 309]) {
    const point = (side: number, step: number, rise: number): Point => {
      const x = 253.3 + 0.095 * (z + side - 256) + step * 0.36;
      return [x, meshHeight(mesh, x, -z - side) + rise, z + side];
    };
    for (let i = 0; i < 4; i++) {
      const y = 0.125 * (i + 1);
      stairs.quad(
        point(-3, i, y - 0.16),
        point(3, i, y - 0.16),
        point(3, i, y),
        point(-3, i, y),
        [0, 0, 6, 0, 6, 0.16, 0, 0.16],
      );
      stairs.quad(
        point(-3, i, y),
        point(3, i, y),
        point(3, i + 1, y),
        point(-3, i + 1, y),
        [0, 0, 6, 0, 6, 0.36, 0, 0.36],
      );
    }
    stairs.quad(point(-3, 4, 0.5), point(3, 4, 0.5), point(3, 11, 0), point(-3, 11, 0), [0, 0, 6, 0, 6, 2.52, 0, 2.52]);
  }
  return stairs.part();
}
