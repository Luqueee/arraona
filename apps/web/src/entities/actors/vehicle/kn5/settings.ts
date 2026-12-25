import { z } from "zod";

const point = z.tuple([z.number(), z.number(), z.number()]);
const unit = z.number().min(0).max(1);
const file = z.string().regex(/^[^/\\?#%:]+\.kn5$/i);
export const settings = z.strictObject({
  lod: file.optional(),
  shadow: file.optional(),
  steering: point.optional(),
  shifter: z
    .strictObject({
      pivot: point,
      knob: point,
      meshes: z.array(z.string().min(1)).min(1),
      rigidAbove: z.number(),
    })
    .refine(
      ({ pivot, knob, rigidAbove }) => pivot[1] < rigidAbove && rigidAbove < knob[1],
      "Shifter flex must end between pivot and knob",
    )
    .optional(),
  eye: point.optional(),
  hip: point.optional(),
  bonnet: point.optional(),
  dials: z
    .strictObject({
      maxKmh: z.number().positive(),
      maxRpm: z.number().positive(),
      // Degrees relative to the exported needles at rest.
      tilt: z.number().optional(),
      speedOffset: z.number().optional(),
      rpmOffset: z.number().optional(),
      speedSweep: z.number().positive().max(360).optional(),
      rpmSweep: z.number().positive().max(360).optional(),
      maskedTexture: z.string().toLowerCase().optional(),
    })
    .optional(),
  lamp: point.optional(),
  popups: z.strictObject({ LIGHT_L: point, LIGHT_R: point }).optional(),
  exhausts: z.array(point).optional(),
  materials: z
    .record(
      z.string(),
      z
        .strictObject({
          name: z
            .enum([
              "paint",
              "glass",
              "glass_inside",
              "lens_clear",
              "lens_red",
              "lamp_brake",
              "lamp_head",
              "lamp_beam",
              "lamp_reverse",
              "gauge_ink",
              "needle",
              "mirror",
            ])
            .optional(),
          color: z.union([unit, z.tuple([unit, unit, unit])]).optional(),
          roughness: unit.optional(),
          metalness: unit.optional(),
          texture: z.boolean().optional(),
        })
        .nullable(),
    )
    .optional(),
});
export type Settings = z.infer<typeof settings>;
