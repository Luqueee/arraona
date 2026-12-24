import { z } from "zod";

const duration = z.number().min(0).max(120_000).nullable();
export const telemetry = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(["error", "unhandledrejection", "webglcontextlost", "webglcontextrestored"]) }),
  z.strictObject({
    kind: z.literal("profile"),
    fps: z.number().min(0).max(5000).nullable(),
    p95: duration,
    gpuP95: duration,
    ping: duration,
    heapMiB: z.int().min(0).max(131072).nullable(),
  }),
]);
