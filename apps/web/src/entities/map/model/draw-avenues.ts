import type { MapTheme } from "~/shared/map-theme";
import type { CellDrawing } from "./city-map";

/** Road outlines are immutable after a cell is built, so reuse their combined clipping path. */
const roadClips = new WeakMap<CellDrawing, Path2D>();

/** The colour of the main roads, kept within the carriageway. */
export function drawAvenues(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  cells: CellDrawing[],
  theme: MapTheme,
) {
  for (const cell of cells) {
    const { tiles, avenues } = cell;
    if (avenues.length === 0) continue;
    let road = roadClips.get(cell);
    if (!road) {
      road = new Path2D();
      for (const { path } of tiles.road) road.addPath(path);
      roadClips.set(cell, road);
    }
    ctx.save();
    ctx.clip(road);
    ctx.strokeStyle = theme.avenue;
    for (const { path, width } of avenues) {
      // A little wider than measured, for the clip to cut.
      ctx.lineWidth = width + 1.5;
      ctx.stroke(path);
    }
    ctx.restore();
  }
}
