import { CARS } from "../contracts";
import type { Axles, CarDynamics, CarId, CarMod, CarSize } from "../contracts";

/** Underside of the body between the wheels, and the glasshouse seen from the side, metres. */
interface Shape {
  clearance: number;
  cabin: {
    belt: number;
    beltFrom: number;
    beltTo: number;
    beltHalfWidth: number;
    roofFrom: number;
    roofTo: number;
    roofHalfWidth: number;
  };
}

/** What the easy handling does for the player. None of it exists in the real one. */
export interface Help {
  /** Going straight, the throttle gives no more than the tyres take up to this speed, m/s. */
  launchSpeed: number;
  /** Rear wheelspin at which the throttle starts to ease off when going straight, m/s. */
  spinAllowed: number;
  /** Share of the wheelspin of a held slide that is left once the driver steers out of it. */
  exitSpin: number;
  /** Share of the slide angle that the front wheels follow by themselves. */
  countersteer: number;
  /** Revs from which it eases off in a slide. */
  slideRevs: number;
  /** Slide angle that the throttle holds with the wheel turned into the bend, radians. */
  heldSlide: number;
  /** The most it may turn the car to hold it, N m. */
  holdMoment: number;
}

export interface CarSpec extends CarDynamics, Shape {
  size: CarSize;
  help: Help;
}

/** The cars of the game are inventions: their figures are what a car of their kind plausibly has. */
const CARS_DYNAMICS: Record<CarId, CarDynamics> = {
  /** Compact four-wheel drive with a tuned 1.4 and most of the torque at the back. */
  vallesa: {
    engine: {
      name: "4 en línea, 1,4 litros",
      power: 125,
      idle: 850,
      redline: 6400,
      torque: [
        [0, 90],
        [850, 118],
        [1500, 142],
        [2500, 161],
        [3500, 171],
        [4400, 172],
        [5200, 163],
        [6000, 146],
        [6400, 134],
        [6700, 0],
      ],
      boostGain: 0,
      maxBoost: 0,
      turbos: [],
      friction: [12, 0.0062],
      inertia: 0.13,
      backfire: {
        from: 4300,
        chance: 0.3,
        pops: [1, 1],
        strength: [0.12, 0.25],
        upshift: 0,
        limiter: 0,
        flames: false,
      },
    },
    gearbox: {
      gears: [3.1, 2.1, 1.55, 1.19, 0.93],
      reverse: 3.1,
      finalDrive: 4.6,
      efficiency: 0.88,
      inertia: [0.006, 0.015],
      clutch: 270,
      shiftTime: 0.36,
      launchRevs: 3000,
      upshift: 6100,
      liftHold: 0,
      kickdown: [3300, 4700],
      slideKickdown: [2400, 3700],
    },
    frontDrive: 0.35,
    torqueBias: 2.2,
    frontShare: 0.56,
    comHeight: 0.55,
    inertia: { x: 1650, y: 1800, z: 440 },
    tyres: {
      width: [0.205, 0.205],
      radius: [0.309, 0.309],
      grip: [1.0, 1.0],
      along: 1.08,
      loadSensitivity: 0.12,
      peakAngle: [7.6, 7.2],
      peakSlip: 0.11,
      relaxation: [0.18, 0.4],
    },
    suspension: {
      frequency: [1.4, 1.55],
      bump: 0.26,
      rebound: 0.5,
      antiRoll: [11000, 11000],
      rollCentre: [0.05, 0.12],
      antiPitch: [0.05, 0.08],
      travel: [0.09, 0.1],
      unsprung: 34,
    },
    brakes: { pedal: 16500, handbrake: 6400, frontShare: 0.68 },
    turningCircle: 10.4,
    dragArea: 0.7,
    liftArea: [0.05, 0.08],
    topSpeed: 185 / 3.6,
  },
  /** Low, wide and rear-driven: a straight six that breathes through a small turbo first and a second one later. */
  garbi: {
    engine: {
      name: "6 en línea, 2 turbos",
      power: 330,
      idle: 750,
      redline: 6800,
      torque: [
        [0, 120],
        [750, 165],
        [1500, 205],
        [2500, 232],
        [3500, 248],
        [4000, 256],
        [5000, 256],
        [5600, 246.4],
        [6200, 219],
        [6800, 189],
        [7100, 0],
      ],
      boostGain: 0.8,
      maxBoost: 0.85,
      turbos: [
        { pressure: 0.5, from: 1700, to: 3000, lag: 0.32 },
        { pressure: 0.35, from: 3800, to: 4500, lag: 0.3 },
      ],
      handOver: { from: 3500, to: 4300, loss: 0.1 },
      friction: [22, 0.011],
      inertia: 0.19,
      backfire: { from: 4500, chance: 1, pops: [3, 8], strength: [0.35, 0.9], upshift: 1, limiter: 0.4, flames: true },
    },
    gearbox: {
      gears: [3.3, 2.16, 1.48, 1.11, 0.87, 0.72],
      reverse: 3.2,
      finalDrive: 3.6,
      efficiency: 0.88,
      inertia: [0.01, 0.025],
      clutch: 620,
      shiftTime: 0.32,
      launchRevs: 3400,
      upshift: 6600,
      liftHold: 1.8,
      kickdown: [3500, 5300],
      slideKickdown: [2100, 3500],
    },
    frontDrive: 0,
    torqueBias: 2.6,
    frontShare: 0.52,
    comHeight: 0.48,
    inertia: { x: 2300, y: 2500, z: 520 },
    tyres: {
      width: [0.245, 0.275],
      radius: [0.316, 0.316],
      grip: [1.06, 1.06],
      along: 1.08,
      loadSensitivity: 0.12,
      peakAngle: [7, 6.5],
      peakSlip: 0.1,
      relaxation: [0.17, 0.38],
    },
    suspension: {
      frequency: [1.6, 1.7],
      bump: 0.28,
      rebound: 0.55,
      antiRoll: [24000, 12000],
      rollCentre: [0.05, 0.09],
      antiPitch: [0.06, 0.1],
      travel: [0.08, 0.09],
      unsprung: 40,
    },
    brakes: { pedal: 23500, handbrake: 8500, frontShare: 0.66 },
    turningCircle: 10.9,
    dragArea: 0.63,
    liftArea: [0.12, 0.02],
    topSpeed: 250 / 3.6,
  },
};

const SHAPES: Record<CarId, Shape> = {
  vallesa: {
    clearance: 0.19,
    cabin: {
      belt: 0.84,
      beltFrom: -0.95,
      beltTo: 1.85,
      beltHalfWidth: 0.8,
      roofFrom: -0.2,
      roofTo: 1.45,
      roofHalfWidth: 0.56,
    },
  },
  garbi: {
    clearance: 0.17,
    cabin: {
      belt: 0.8,
      beltFrom: -0.62,
      beltTo: 1.7,
      beltHalfWidth: 0.78,
      roofFrom: 0.02,
      roofTo: 0.8,
      roofHalfWidth: 0.54,
    },
  },
};

const HELP: Record<CarId, Help> = {
  vallesa: {
    launchSpeed: 20 / 3.6,
    spinAllowed: 2.6,
    exitSpin: 1,
    countersteer: 0.55,
    slideRevs: 5300,
    heldSlide: 0.57,
    holdMoment: 5200,
  },
  garbi: {
    launchSpeed: 60 / 3.6,
    spinAllowed: 2.4,
    exitSpin: 0.3,
    // Rear drive alone cannot drag front wheels that point across the slide.
    countersteer: 0.85,
    slideRevs: 5900,
    heldSlide: 0.45,
    holdMoment: 7600,
  },
};

const scale = ([front, rear]: Axles, by: number): Axles => [front * by, rear * by];

/**
 * A car of any `size` that drives like the built-in one it is based on, with what depends on size and weight scaled,
 * except for whatever `own` says better.
 */
export function carSpec(base: CarId, size: CarSize, own: Partial<CarDynamics> = {}): CarSpec {
  const model = CARS[base];
  const like = CARS_DYNAMICS[base];
  const shape = SHAPES[base];
  const help = HELP[base];
  const mass = size.mass / model.mass;
  const length = size.length / model.length;
  const width = size.width / model.width;
  const height = size.height / model.height;
  const { inertia, tyres, suspension, brakes } = like;
  const { cabin } = shape;
  const yaw = mass * length * length;
  return {
    ...like,
    comHeight: like.comHeight * height,
    inertia: { x: inertia.x * yaw, y: inertia.y * yaw, z: inertia.z * mass * width * width },
    tyres: {
      ...tyres,
      width: scale(tyres.width, size.wheelWidth / model.wheelWidth),
      radius: scale(tyres.radius, size.wheelRadius / model.wheelRadius),
    },
    suspension: { ...suspension, antiRoll: scale(suspension.antiRoll, mass) },
    brakes: { ...brakes, pedal: brakes.pedal * mass, handbrake: brakes.handbrake * mass },
    dragArea: like.dragArea * width * height,
    ...own,
    size,
    help: { ...help, holdMoment: help.holdMoment * yaw },
    clearance: shape.clearance,
    cabin: {
      belt: cabin.belt * height,
      beltFrom: cabin.beltFrom * length,
      beltTo: cabin.beltTo * length,
      beltHalfWidth: cabin.beltHalfWidth * width,
      roofFrom: cabin.roofFrom * length,
      roofTo: cabin.roofTo * length,
      roofHalfWidth: cabin.roofHalfWidth * width,
    },
  };
}

const known = new Map<CarId | CarMod, CarSpec>();

/** The car as it is really driven. Always the same object for the same car. */
export function specOf(carId: CarId, mod: CarMod | null): CarSpec {
  const key = mod ?? carId;
  let spec = known.get(key);
  if (!spec) known.set(key, (spec = mod ? carSpec(mod.base, mod.size, mod.dynamics) : carSpec(carId, CARS[carId])));
  return spec;
}
