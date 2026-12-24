import type { CarDynamics } from "@arraona/shared";

/**
 * Transient brush-like tyre. The contact patch hangs on the rim like a spring: it stretches while it slips and lets go
 * as fresh rubber rolls in, so force builds up over a distance rather than at once, and a standing car stays put.
 */

/** Shape of the rise to the peak: a magic formula with this exponent, scaled to reach its top at a slip of 1. */
const SHAPE = 1.4;
const STIFFNESS = Math.tan(Math.PI / (2 * SHAPE));
/** Past the peak the grip has lost half of what it will lose after this many times the best slip. */
const FALL = 2.4;
/** Tread width that carries this load at its nominal friction. */
const NOMINAL_LOAD = 4200;
const NOMINAL_WIDTH = 0.235;
/** Seconds of slip that the carcass damps, near standstill only: rolling damps by itself. */
const STILL_DAMPING = 0.012;
const STILL_SPEED = 1.5;

/** Everything about a tyre that does not change while driving. */
export interface TyreSpec {
  gripAlong: number;
  gripAcross: number;
  nominalLoad: number;
  sensitivity: number;
  /** Slip ratio and tangent of the slip angle that grip best. */
  bestAlong: number;
  bestAcross: number;
  relaxAlong: number;
  relaxAcross: number;
}

export function tyreSpec({ tyres }: CarDynamics, axle: 0 | 1): TyreSpec {
  return {
    gripAlong: tyres.grip[axle] * tyres.along,
    gripAcross: tyres.grip[axle],
    nominalLoad: (NOMINAL_LOAD * tyres.width[axle]) / NOMINAL_WIDTH,
    sensitivity: tyres.loadSensitivity,
    bestAlong: tyres.peakSlip,
    bestAcross: Math.tan((tyres.peakAngle[axle] * Math.PI) / 180),
    relaxAlong: tyres.relaxation[0],
    relaxAcross: tyres.relaxation[1],
  };
}

/** Share of the peak grip at `slip` times the best one, divided by `slip`. */
function gripPerSlip(slip: number, slide: number): number {
  if (slip < 1e-4) return SHAPE * STIFFNESS;
  if (slip < 1) return Math.sin(SHAPE * Math.atan(STIFFNESS * slip)) / slip;
  const past = (slip - 1) / FALL;
  return (slide + (1 - slide) / (1 + past * past)) / slip;
}

/** One tyre on the ground. */
export class Tyre {
  /** Force on the car, N: forwards and to the right. */
  along = 0;
  across = 0;
  /** Slip as a multiple of the best one, lengthways and altogether. */
  slipAlong = 0;
  slip = 0;
  /** Speed of the tread over the ground, m/s. */
  scrub = 0;
  /** Stretch of the contact patch, metres. */
  private stretchAlong = 0;
  private stretchAcross = 0;

  constructor(readonly spec: TyreSpec) {}

  reset() {
    this.along = this.across = this.slipAlong = this.slip = this.scrub = 0;
    this.stretchAlong = this.stretchAcross = 0;
  }

  /**
   * @param grip friction of the surface, and `slide` the share of it a skidding tyre keeps.
   * @param rolling speed of the tread, `ahead` and `sideways` those of the hub over the ground, m/s.
   */
  update(h: number, load: number, grip: number, slide: number, rolling: number, ahead: number, sideways: number) {
    const { spec } = this;
    const slipAhead = rolling - ahead;
    const scrub = Math.hypot(slipAhead, sideways);
    this.scrub = scrub;
    // Rubber leaves the patch as the wheel rolls, and also as it skids over the ground.
    const pace = Math.max(Math.abs(ahead), Math.abs(rolling), scrub);
    this.stretchAlong = (this.stretchAlong + slipAhead * h) / (1 + (pace * h) / spec.relaxAlong);
    this.stretchAcross = (this.stretchAcross - sideways * h) / (1 + (pace * h) / spec.relaxAcross);
    const damping = STILL_DAMPING * Math.max(0, 1 - pace / STILL_SPEED);
    const x = (this.stretchAlong + slipAhead * damping) / (spec.relaxAlong * spec.bestAlong);
    const y = (this.stretchAcross - sideways * damping) / (spec.relaxAcross * spec.bestAcross);
    const slip = Math.hypot(x, y);
    this.slipAlong = x;
    this.slip = slip;
    const over = load / spec.nominalLoad - 1;
    const friction =
      grip * load * Math.min(1.15, Math.max(0.6, 1 - spec.sensitivity * over)) * gripPerSlip(slip, slide);
    this.along = friction * spec.gripAlong * x;
    this.across = friction * spec.gripAcross * y;
  }
}
