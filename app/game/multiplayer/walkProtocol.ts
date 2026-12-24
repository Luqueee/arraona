import { z } from "zod";
import { CAPACITY } from "./cityProtocol";

const coordinate = z.number().min(-20000).max(20000);
const height = z.number().min(-5000).max(5000);
const angle = z.number().min(-1e8).max(1e8);
const unit = z.number().min(-1.01).max(1.01);
export const walk = z.object({
  person: z.string().min(1).max(32),
  mode: z.enum(["car", "foot", "fly"]),
  position: z.tuple([coordinate, height, coordinate]),
  heading: angle,
  speed: z.number().min(0).max(400),
  gait: z.enum(["idle", "walk", "run", "air"]),
  tumble: z.tuple([unit, unit, unit, unit]).optional(),
});
export const walkSnapshot = z.array(z.tuple([z.string().min(1).max(64), walk])).max(CAPACITY);
export type Walk = z.infer<typeof walk>;
