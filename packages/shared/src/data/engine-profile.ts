import { z } from "zod";

const positive = z.number().positive();
const nonnegative = z.number().nonnegative();
const fraction = z.number().min(0).max(1);
const text = z.string().trim().min(1);
const cut = z.enum(["ignition", "fuel"]);
const mix = {
  // Low-pass cutoff: base Hz, Hz under load, Hz per rpm. Gain: base, idle, load, revs.
  tone: z.tuple([positive, nonnegative, nonnegative]),
  level: z.tuple([nonnegative, nonnegative, nonnegative, nonnegative]),
};
const common = {
  compressionRatio: z.number().gt(1),
  exhaustResponse: fraction,
  compressorPrimaryHz: nonnegative,
  compressorSecondaryHz: nonnegative,
};
const piston = z.strictObject({
  ...common,
  kind: z.literal("piston"),
  cylinders: z.int().min(1).max(12),
  boreM: positive,
  strokeM: positive,
  rodM: positive,
  intakeLiftM: positive,
  exhaustLiftM: positive,
  inletValves: z.int().positive(),
  inletDiameterM: positive,
  exhaustDiameterM: positive,
  camDurationDeg: positive,
  inletCenterDeg: positive,
  exhaustCenterDeg: positive,
  ignitionAdvanceDeg: z.array(z.number()).length(8),
  throttleDiameterM: nonnegative,
  camTravelDeg: nonnegative,
  firingOrder: z.array(z.int().nonnegative()),
  headerLengthsM: z.array(positive),
  runnerLengthM: positive,
  primaryLengthM: positive,
  tailLengthM: positive,
  mechanicalGain: nonnegative,
  bankBias: z.number(),
  oddFireDeg: z.number(),
  crossBankExhaust: z.boolean(),
  intakeControl: z.enum(["none", "two-stage-runner", "two-position-cam", "continuous-cam"]),
});
const rotary = z.strictObject({
  ...common,
  kind: z.literal("rotary"),
  rotors: z.int().min(1).max(4),
  intakeEndTurns: positive,
  burnTurns: positive,
  exhaustStartTurns: positive,
  inletCfm: positive,
  outletCfm: positive,
  exhaustLengthsM: z.array(positive),
  variableIntake: z.boolean(),
});
const revRange = { from: nonnegative, to: positive };
const ordered = ({ from, to }: { from: number; to: number }) => from < to;

/** The same checked data drives the fixed step and the audio worklet. */
export const engineProfile = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    variant: text,
    year: z.int().nullable(),
    market: text,
    preparation: z.enum(["stock", "modified", "race"]),
    sources: z.array(z.strictObject({ reference: text, fields: z.array(text).min(1) })),
    estimates: z.array(text).min(1),
    layout: z.enum(["inline", "v", "flat", "rotary"]),
    displacementCc: positive,
    aspiration: z.enum(["natural", "parallel", "sequential", "single"]),
    release: z.enum(["none", "recirculating", "vented"]),
    name: text,
    power: positive,
    idle: positive,
    redline: positive,
    // Peak power in CV. Unboosted crank torque in N·m per rpm, net of friction.
    torqueBasis: z.literal("unboosted-nm-at-rpm"),
    torque: z.array(z.tuple([nonnegative, nonnegative])).min(2),
    boostGain: nonnegative,
    maxBoost: nonnegative,
    // Gauge pressure in bar, spool time in seconds at 3000 rpm.
    turbos: z.array(z.strictObject({ ...revRange, pressure: positive, lag: positive }).refine(ordered)).max(2),
    handOver: z
      .strictObject({ ...revRange, loss: nonnegative })
      .refine(ordered)
      .optional(),
    // Closed-throttle torque in N·m plus N·m/rpm, then flywheel assembly inertia in kg·m².
    friction: z.tuple([nonnegative, nonnegative]),
    inertia: positive,
    exhaust: z.strictObject({
      limiter: cut,
      shift: cut,
      overrunFuel: fraction,
      retard: fraction,
      antilag: fraction,
      catalyst: fraction,
      muffler: fraction,
    }),
    synthesis: z.strictObject({
      ...mix,
      fallback: z.strictObject({ ...mix, firingsPerRevolution: positive }),
      resonance: z
        .strictObject({ q: positive, rpmHzPerRpm: positive, loadDb: z.number(), boostDbPerBar: z.number() })
        .optional(),
      native: z.discriminatedUnion("kind", [piston, rotary]),
    }),
  })
  .refine(
    (e) =>
      e.idle < e.redline &&
      e.torque[0]?.[0] !== undefined &&
      e.torque[0][0] <= e.idle &&
      e.torque.at(-1)![0] >= e.redline &&
      e.torque.every(([rpm], i) => !i || rpm > e.torque[i - 1]![0]),
    { path: ["torque"], message: "Expected increasing rpm covering idle to redline" },
  )
  .refine(
    (e) => {
      const count = e.turbos.length;
      return (
        count === { natural: 0, single: 1, parallel: 2, sequential: 2 }[e.aspiration] &&
        (count === 0) === (e.release === "none") &&
        (count > 0 || (!e.boostGain && !e.exhaust.antilag)) &&
        (!e.handOver || e.aspiration === "sequential") &&
        Math.abs(e.turbos.reduce((bar, t) => bar + t.pressure, 0) - e.maxBoost) <= 1e-6
      );
    },
    { path: ["turbos"], message: "Inconsistent boost, release or turbo stages" },
  )
  .refine(
    (e) => {
      const n = e.synthesis.native;
      return (
        n.compressorPrimaryHz > 0 === e.turbos.length > 0 &&
        n.compressorSecondaryHz > 0 === e.turbos.length > 1 &&
        (n.kind === "rotary") === (e.layout === "rotary")
      );
    },
    { path: ["layout"], message: "Acoustic configuration does not match engine layout" },
  )
  .refine(
    (e) => {
      const n = e.synthesis.native;
      if (n.kind === "rotary") return n.exhaustLengthsM.length === n.rotors;
      return (
        n.firingOrder.length === n.cylinders &&
        new Set(n.firingOrder).size === n.cylinders &&
        n.firingOrder.every((i) => i < n.cylinders) &&
        n.headerLengthsM.length === n.cylinders &&
        n.rodM > n.strokeM / 2
      );
    },
    { path: ["synthesis"], message: "Invalid firing order or engine geometry" },
  );

export type EngineProfile = z.infer<typeof engineProfile>;
