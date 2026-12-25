import * as CityMap from "~/entities/map";
import { live, useNav } from "~/shared/navigation";
import { whereabouts } from "@arraona/shared";

/** From here on the way between the street and the door is dotted, metres. */
const GAP_SHOWN = 6;

export function drawGuidance(ctx: CanvasRenderingContext2D, scale: number, mark: number, reach: number) {
  const { plan, destination, status } = useNav.getState();
  if (plan && destination) {
    const { line } = plan;
    const end = line.length - 2;
    if (plan.after > GAP_SHOWN)
      CityMap.strokeGap(ctx, line[end]!, line[end + 1]!, destination.pin.x, destination.pin.z, scale, 5 * mark);
    if (live.approaching) {
      const [px, , pz] = whereabouts();
      CityMap.strokeGap(ctx, px, pz, line[0]!, line[1]!, scale, 5 * mark);
    }
    if (status === "driving") CityMap.strokePlan(ctx, plan, scale, 8.5 * mark, live.along, live.point, 2 * reach);
  }
  return destination;
}
