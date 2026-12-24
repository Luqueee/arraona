import { z } from "zod";
import { socialId, socialName } from "./socialProtocol";

export const gridSize = 4;
export const sprintAction = z.enum(["join", "leave", "sync"]);
export const sprintBoard = z.object({
  course: z.string(),
  title: z.string(),
  gates: z.int().positive(),
  phase: z.enum(["lobby", "grid", "countdown", "running", "finished"]),
  seconds: z.int().nonnegative(),
  rows: z
    .array(
      z.object({
        id: socialId,
        name: socialName,
        next: z.int().nonnegative(),
        time: z.number().nonnegative().nullable(),
        retired: z.boolean(),
      }),
    )
    .max(gridSize),
});
export type SprintBoard = z.infer<typeof sprintBoard>;
