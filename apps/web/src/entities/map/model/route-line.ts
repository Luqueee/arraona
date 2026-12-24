import type { Plan } from "@arraona/navigation";
import { GUIDE, GUIDE_EDGE } from "~/shared/map-theme";

/**
 * The way to go, from `along` metres on. The context must map metres to pixels at `scale`; `width` is in pixels.
 * `point` is the last point of the line before `along`; nothing beyond `reach` metres is drawn.
 */
export function strokePlan(
  ctx: CanvasRenderingContext2D,
  { line, at }: Plan,
  scale: number,
  width: number,
  along = 0,
  point = 0,
  reach = Infinity,
) {
  const span = at[point + 1]! - at[point]!;
  const f = span > 0 ? (along - at[point]!) / span : 0;
  const k = 2 * point;
  ctx.beginPath();
  ctx.moveTo(line[k]! + (line[k + 2]! - line[k]!) * f, line[k + 1]! + (line[k + 3]! - line[k + 1]!) * f);
  for (let i = point + 1; i < at.length; i++) {
    ctx.lineTo(line[2 * i]!, line[2 * i + 1]!);
    if (at[i]! > along + reach) break;
  }
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = GUIDE_EDGE;
  ctx.lineWidth = (width * 1.45) / scale;
  ctx.stroke();
  ctx.strokeStyle = GUIDE;
  ctx.lineWidth = width / scale;
  ctx.stroke();
}

/** Where no street goes: dots from the car to the start of the route, or from its end to the door. */
export function strokeGap(
  ctx: CanvasRenderingContext2D,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  scale: number,
  width: number,
) {
  ctx.beginPath();
  ctx.moveTo(fromX, fromZ);
  ctx.lineTo(toX, toZ);
  ctx.lineCap = "round";
  ctx.setLineDash([0, (width * 1.7) / scale]);
  ctx.strokeStyle = GUIDE_EDGE;
  ctx.lineWidth = width / scale;
  ctx.stroke();
  ctx.setLineDash([]);
}
