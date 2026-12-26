import { z } from "zod";

export const CITY = "sabadell";
export const CITY_PORT = 2567;
export const INTERVAL = 50;
export const CAPACITY = 100;

// Construct once. The same schemas validate incoming messages on both sides of the socket.
const coordinate = z.number().min(-20000).max(20000);
const height = z.number().min(-5000).max(5000);
const speed = z.number().min(-400).max(400);
const unit = z.number().min(-1.01).max(1.01);
const spin = z.number().min(-1e8).max(1e8);
const paint = z.string().regex(/^#[\da-f]{6}$/i);
const session = z.string().min(1).max(64);
const position = { x: coordinate, z: coordinate };
const quaternion = [unit, unit, unit, unit] as const;
const wheel = [z.number().min(-5).max(5), spin, z.number().min(-4).max(4)] as const;
// Position, quaternion, speed, brake, lights, then four sets of drop/spin/steer.
const values = z
  .tuple([
    coordinate,
    height,
    coordinate,
    ...quaternion,
    speed,
    z.number().min(0).max(1),
    z.int().min(0).max(31), // Low, high, fog, left and right indicators.
    ...wheel,
    ...wheel,
    ...wheel,
    ...wheel,
  ])
  .refine((v) => Math.abs(Math.hypot(v[3], v[4], v[5], v[6]) - 1) < 0.001);
// Client monotonic time is echoed only to its sender, never used for server physics.
const sentAt = z.number().nonnegative().optional();
export const motion = z.tuple([z.enum(["vallesa", "garbi"]), z.string().max(96).nullable(), paint, values, sentAt]);
export const cars = z.array(z.tuple([session, motion])).max(CAPACITY - 1);
export const markers = z.array(z.tuple([session, coordinate, coordinate, z.number()])).max(CAPACITY);
export const spawn = z.object({ ...position, heading: z.number() });
export const clock = z.number().nonnegative();
export const probeReply = z.tuple([clock, z.number().positive(), clock]);
export const correction = z.tuple([coordinate, height, coordinate, speed, speed, speed, sentAt]);
export type Correction = z.infer<typeof correction>;
export type Motion = z.infer<typeof motion>;
export type Snapshot = z.infer<typeof cars>;
export type Marker = z.infer<typeof markers>[number];

export const damage = z.object({
  cell: z.templateLiteral([z.number(), "_", z.number()]).refine((s) => s.length <= 24 && /^-?\d+_-?\d+$/.test(s)),
  prop: z.int().min(0).max(65535),
  stage: z.literal([1, 2, 3]),
  ...position,
  dx: unit,
  dz: unit,
});
const trafficCar = z.object({
  ...position,
  y: height,
  heading: z.number(),
  pitch: z.number(),
  speed,
  spin,
  steer: z.number(),
  serial: z.int().nonnegative(),
  indicator: z.literal([-1, 0, 1]),
  active: z.boolean(),
  braking: z.boolean(),
  hazards: z.boolean(),
  broken: z.boolean(),
  paint,
});
const driver = z.uuid();
const traffic = {
  "traffic:frame": z.object({ ...position, id: driver, cars: z.array(trafficCar).length(28).optional() }),
  "traffic:impact": z.object({
    ...position,
    leader: driver,
    slot: z.int().min(0).max(27),
    car: trafficCar,
    knock: z.number().min(0.7).max(100),
  }),
};
const resident = z.string().min(1).max(32);
const pedestrian = z.object({
  source: driver,
  id: resident,
  position: z.tuple([coordinate, height, coordinate]),
  heading: z.number(),
  speed,
  gait: z.enum(["idle", "walk", "run", "air"]),
  tumble: z.tuple(quaternion).optional(),
});
const impact = z.object({
  source: driver,
  id: resident,
  vehicle: z.tuple([
    coordinate,
    height,
    coordinate,
    z.number(),
    z.number().positive().max(10),
    z.number().positive().max(20),
    speed,
    speed,
  ]),
});
const requests = { ...traffic, damage, "crowd:state": z.array(pedestrian).max(10), "crowd:impact": impact };
const events = {
  ...traffic,
  damage,
  "damage:batch": z.array(damage).max(256),
  "crowd:state": pedestrian,
  "crowd:impact": impact,
};
export type Input = { [K in keyof typeof requests]: z.infer<(typeof requests)[K]> };
export type Output = { [K in keyof typeof events]: z.infer<(typeof events)[K]> };
type Schemas<T> = { [K in keyof T]: z.ZodType<T[K]> };
export const incoming: Schemas<Input> = requests;
export const outgoing: Schemas<Output> = events;
export type Publish<T> = <K extends keyof T>(topic: K, data: T[K]) => void;

export function validated<T>(schema: z.ZodType<T>, handle: (payload: T) => void) {
  return (raw: unknown) => {
    const result = schema.safeParse(raw);
    if (result.success) handle(result.data);
  };
}
