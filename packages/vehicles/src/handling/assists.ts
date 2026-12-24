import type { CarSpec } from "../specifications";

/*
 * What the "easy" handling adds to the car. None of this runs in the "real" one.
 */

/** Pulling away in a straight line the throttle keeps the slip around this many times the best one. */
const LAUNCH_SLIP = 0.9;
/** The throttle eases off over this much more wheelspin than the car's own allowance, m/s. */
const SPIN_RANGE = 6;
/** In a slide it lets the wheels spin this much faster for every m/s they are dragged sideways. */
const SPIN_PER_DRAG = 0.9;
/** How firmly the throttle holds a slide, 1/s. */
const HOLD_RATE = 2.2;
/** Past the first angle turning further in gets harder, up to the second. */
const SPIN_GUARD = 0.7;
const SPIN_GUARD_FULL = 1.05;
/** What the rear loses in a bend when the driver lifts off or brakes: with it comes the slide. */
const LIFT_OFF = 0.18;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const ramp = (value: number, from: number, to: number) => clamp((value - from) / (to - from), 0, 1);

/** The car as the helpers see it. */
export interface Situation {
  /** Forward speed, m/s, and angle from the bonnet to the direction of travel, radians, positive to the left. */
  speed: number;
  slide: number;
  /** What the driver asks of the steering, -1 right to 1 left, and of the throttle. */
  steer: number;
  throttle: number;
  handbrake: boolean;
  /** Angle of the front wheels, radians. */
  wheelAngle: number;
  rpm: number;
  /** Speed of the rear treads over that of the car, m/s, and the largest slip of a driven tyre. */
  wheelspin: number;
  slip: number;
  yawRate: number;
  /** How fast the direction of travel turns, rad/s. */
  courseRate: number;
}

/** Share of the throttle that the helpers let through. */
export function easedThrottle({ help, engine }: CarSpec, s: Situation, before: number): number {
  let eased = 1;
  if (Math.abs(s.speed) < help.launchSpeed && Math.abs(s.wheelAngle) < 0.12 && !s.handbrake) {
    // Feels its way to the grip instead of jumping there.
    eased = clamp(before + (LAUNCH_SLIP - s.slip) * 0.12, 0.12, 1);
  }
  if (s.speed <= 3) return eased;
  const angle = Math.abs(s.slide);
  const dragged = SPIN_PER_DRAG * s.speed * Math.tan(Math.min(1, angle));
  const allowed = help.spinAllowed + dragged * (s.steer * s.slide < 0 ? 1 : help.exitSpin);
  eased = Math.min(eased, 1 - 0.9 * ramp(s.wheelspin, allowed, allowed + SPIN_RANGE));
  // A slide keeps its gear, so the revs stay off the limiter instead.
  if (angle > 0.17) eased *= 1 - 0.8 * ramp(s.rpm, help.slideRevs, engine.redline);
  return eased;
}

/** Share of the sideways grip that the rear tyres keep. */
export function rearGrip({ speed, steer, throttle }: Situation): number {
  return 1 - LIFT_OFF * Math.abs(steer) * (1 - ramp(throttle, 0.05, 0.3)) * ramp(speed, 6, 12);
}

/** Moment about the car's vertical axis that holds a slide or keeps it from turning into a spin, N m. */
export function slideMoment({ help, inertia }: CarSpec, s: Situation): number {
  const angle = Math.abs(s.slide);
  if (angle <= 0.12) return 0;
  const inwards = -Math.sign(s.slide);
  /** How fast the slide opens. */
  const opening = (s.yawRate - s.courseRate) * inwards;
  const guard = ramp(angle, SPIN_GUARD, SPIN_GUARD_FULL);
  let turn = -Math.max(0, opening + (guard - 0.5) * 0.8) * guard * inertia.y * 9;
  if (!s.handbrake) {
    // Steering into the bend asks for a held angle, letting go of the wheel for a slow way out.
    const into = clamp(s.steer * inwards, -1, 1);
    const wanted = HOLD_RATE * (help.heldSlide * Math.max(0, into) - angle) * (into > 0 ? 1 : 0.5 - 0.5 * into);
    // Off the throttle a slide steered into goes its own way; any other is still helped out of.
    const share = Math.max(s.throttle, into > 0 ? 0 : 0.6) * ramp(angle, 0.17, 0.36) * (1 - guard);
    turn += clamp((wanted - opening) * inertia.y * 6, -help.holdMoment, help.holdMoment) * share;
  }
  return inwards * turn;
}
