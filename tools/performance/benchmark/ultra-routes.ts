import type { UltraSeries } from "../ultra-report";
import type { captureUltra } from "../ultra-capture";
type Checkpoints = Awaited<ReturnType<typeof captureUltra>>["benchmark"]["checkpoints"];
function diverged(reference: Checkpoints, actual: Checkpoints) {
  return (
    reference.length !== actual.length ||
    reference.some((point, index) => {
      const other = actual[index]!;
      return (
        point.tick !== other.tick ||
        point.cell !== other.cell ||
        Math.hypot(...point.position.map((value, axis) => value - (other.position[axis] ?? Infinity))) > 10
      );
    })
  );
}
export function checkRoutes(
  series: UltraSeries,
  actual: Checkpoints,
  paired: UltraSeries["report"]["runs"][number] | undefined,
) {
  const first = series.report.runs.find((run) => run.capture.complete)?.pose as Checkpoints | undefined;
  if (first && diverged(first, actual)) throw new Error("Route diverged from the first repetition");
  if (paired?.capture.complete && diverged(paired.pose as Checkpoints, actual))
    throw new Error("Route diverged from paired baseline");
}
