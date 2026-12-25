import type { CellId } from "@arraona/shared";
import type { CellProps } from "~/shared/world";
import type { GroundLighting } from "../ground/lighting";
import type { PropField } from "./field";

export function lightTrees(lighting: GroundLighting, cells: ReadonlyMap<CellId, CellProps>, field: PropField) {
  for (const id of lighting.changed) {
    const props = cells.get(id);
    if (!props) continue;
    for (const [name, { count, matrices, state }] of props) {
      if (!name.startsWith("tree:")) continue;
      // The variant slot is free on 3D trees. Distant cards have their own atlas index.
      for (let i = 0; i < count; i++) {
        state[i * 2 + 1] = lighting.lampAt(id, matrices[i * 16 + 12]!, matrices[i * 16 + 14]!);
      }
      field.invalidate(name, "visibility");
    }
  }
  lighting.changed.clear();
}
