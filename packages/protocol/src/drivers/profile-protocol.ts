import { z } from "zod";
import { socialName } from "./social-protocol";

const vehicle = z.string().regex(/^(car|mod):[\w.-]{1,100}$/);
const count = z.int().min(0).max(1000000000);
export const personalStats = z
  .object({
    races: count,
    finishes: count,
    victories: count,
    bestTimes: z.record(z.string().min(1).max(100), count),
    favorites: z.array(vehicle).max(256),
  })
  .refine((data) => data.victories <= data.finishes && data.finishes <= data.races);
export const preferences = z.object({
  personId: z.string().min(1).max(64),
  carId: z.enum(["vallesa", "garbi"]),
  modId: z.string().max(100).nullable(),
  paints: z.record(z.string().regex(/^[\w.-]{1,100}$/), z.string().regex(/^#[0-9a-f]{6}$/i)),
});
export const profileHello = z.object({
  token: z.string().max(64).optional(),
  legacy: personalStats.optional(),
  name: socialName.optional(),
});
export const favoriteChange = z.object({ id: vehicle, enabled: z.boolean() });
export const driverSnapshot = z.object({ name: socialName, stats: personalStats, preferences: preferences.nullable() });
export type DriverSnapshot = z.infer<typeof driverSnapshot>;
