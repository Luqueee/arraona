import type { CarDynamics } from "@arraona/shared";
import { Backfire } from "./backfire";
import { GearHand } from "./gear-hand";

type EngineSpec = CarDynamics["engine"];

const RPM_PER_RADS = 60 / (2 * Math.PI);

/** Pedal positions that count as driving hard and as having lifted off. */
const HARD = 0.6;
const LIFTED = 0.1;
/** Share of the full boost needed for a backfire, and how long the exhaust stays rich once it is gone, seconds. */
const RICH_BOOST = 0.3;
const RICH_TIME = 0.35;

/** With no exhaust to drive them the turbos run down in this many seconds. */
const RUN_DOWN = 0.9;
/** Share of the boost that an engine makes with nothing to push against. */
const UNLOADED_BOOST = 0.3;
/** Turbos spool up as fast as their data says at these revs, and slower below them. */
const SPOOL_REVS = 3000;

/** The left foot: seconds to open the clutch and to let it in again after a change. */
const CLUTCH_OUT = 0.04;
const CLUTCH_IN = 0.12;
/** Below this many times the idle speed the clutch opens before the engine stalls. */
const STALL_MARGIN = 1.15;
/** The clutch starts to bite this far above idle, rpm. */
const BITE = 60;
/** Slip under which it closes for good, rpm. */
const CAUGHT_UP = 120;
/** Idle control: N m for every rpm below idle, and the most it adds. */
const IDLE_GAIN = 0.5;
const IDLE_TORQUE = 60;

/** Standing this long with nothing pressed the driver takes it out of gear, seconds. */
const REST_AFTER = 4;
/** Standing, the driver is waiting to move off: no change takes longer than this, seconds. */
const OFF_THE_MARK = 0.12;
const STANDING = 0.5;
/** Both hands stay on a wheel turned further than this, radians at the road wheels, while the revs allow. */
const BUSY_HANDS = 0.11;
const BUSY_REVS = 0.97;

const MIN_TIME_IN_GEAR = 0.7;
/** The automatic takes the next gear here with the throttle closed, rpm. */
const LAZY_UPSHIFT = 2200;
/** It drops a gear at this share of the revs it takes one. */
const DOWNSHIFT = 0.5;
/** Flooring it does not wait for the last change to settle, seconds. */
const KICKDOWN_AFTER = 0.2;
/** The limiter cuts the ignition at the redline and gives it back this much lower. */
const LIMITER_BAND = 45;
/** Manual changes into or out of reverse wait for the car to stand almost still, m/s. */
const REVERSE_SPEED = 1.2;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

function torqueAt(table: EngineSpec["torque"], rpm: number): number {
  for (let i = 1; i < table.length; i++) {
    const [r1, t1] = table[i]!;
    if (rpm > r1) continue;
    const [r0, t0] = table[i - 1]!;
    return t0 + ((t1 - t0) * (rpm - r0)) / (r1 - r0);
  }
  return 0;
}

/**
 * Engine, turbos, clutch and gearbox. `control` handles the driver's clutch and shifter inputs and the engine
 * electronics once per step; `turn` runs the mechanics many times per step.
 */
export class Drivetrain {
  rpm = 0;
  gear = 0;
  running = false;
  manual = false;
  /** The limiter is holding the engine back right now. */
  limiting = false;
  /** Torque actually delivered over the peak, 0-1, for the engine sound. */
  load = 0;
  /** Changing up: the engine falls silent for an instant. */
  upshifting = false;
  readonly backfire: Backfire;
  readonly hand: GearHand;
  /** Engine speed over that of the driven wheels, and what the gearbox itself weighs seen from them, kg m². */
  ratio = 0;
  inertia = 0;
  /** Torque on all driven wheels together, N m, as the clutch passed it in the last turn. */
  torque = 0;
  private readonly peakTorque: number;
  /** Pressure that each turbo spins fast enough for, bar. */
  private readonly spooled: number[];
  /** Crankshaft speed, rad/s. */
  private omega = 0;
  /** Of the clutch, 0-1. */
  private engaged = 0;
  private pulling = true;
  /** Actual opening after traction control, rev matching and the limiter. */
  plate = 0;
  /** Torque with the plate wide open and shut, N m. */
  private open = 0;
  private shut = 0;
  /** Pedal position in the last step. */
  private pedal = 0;
  /** The driver has been on the throttle and has not lifted off yet. */
  private pushing = false;
  private richness = 0;
  private shiftTimer = 0;
  private timeInGear = 0;
  private sinceHard = Infinity;
  private coupledRpm = 0;
  /** Revs the automatic goes by, how fast they change, and the seconds until they call for another gear. */
  private roadRpm = 0;
  private roadRate = 0;
  /** The same road speed has just become another engine speed. */
  private freshGear = true;
  private next = Infinity;
  private standing = 0;
  /** Length of the change under way or last made, seconds, and whether it began at a standstill. */
  private shiftTime = 1;
  private movingOff = false;
  private still = true;

  constructor(
    private readonly engine: EngineSpec,
    private readonly box: CarDynamics["gearbox"],
  ) {
    this.spooled = engine.turbos.map(() => 0);
    this.backfire = new Backfire(engine.backfire);
    this.hand = new GearHand(box.gears.length, box.selector === "automatic");
    this.peakTorque = Math.max(...engine.torque.map(([, torque]) => torque)) * (1 + engine.boostGain * engine.maxBoost);
  }

  /** Pressure available before the throttle, including during lift-off. */
  get compressorPressures(): readonly number[] {
    return this.spooled;
  }

  /** Gauge pressure in the inlet, bar. */
  get boost(): number {
    let sum = 0;
    for (const pressure of this.spooled) sum += pressure;
    // A shut throttle keeps it out of the engine, however fast the turbos still spin.
    return sum * this.plate;
  }

  start() {
    this.running = true;
    this.rpm = this.engine.idle;
    this.omega = this.rpm / RPM_PER_RADS;
    this.gear = 1;
    this.shiftTimer = 0;
    this.timeInGear = 0;
    this.engaged = 0;
    this.pulling = true;
    this.upshifting = false;
    this.standing = 0;
    this.hand.place(1);
    this.calm();
  }

  stop() {
    this.running = false;
    this.limiting = false;
    this.gear = 0;
    this.hand.place(0);
    this.load = 0;
    this.shiftTimer = 0;
    this.engaged = 0;
    this.upshifting = false;
    this.calm();
  }

  /** Nothing in the pipes, neither pressure nor fuel. */
  private calm() {
    this.spooled.fill(0);
    this.backfire.quiet();
    this.pushing = false;
    this.pedal = this.richness = this.plate = 0;
  }

  selectReverse(reverse: boolean) {
    if (reverse === this.gear < 0) return;
    this.shift(reverse ? -1 : 1);
  }

  /**
   * Manual change by one step: R, 1, 2, 3...
   * @returns false when the gearbox refuses, as it does with anything that would over-rev the engine.
   */
  shiftBy(step: 1 | -1, speed: number): boolean {
    if (!this.running) return false;
    const { gears } = this.box;
    const next = this.gear + step === 0 ? this.gear + 2 * step : this.gear + step;
    if (next < -1 || next > gears.length) return false;
    if (next * this.gear < 0 && Math.abs(speed) > REVERSE_SPEED) return false;
    const over =
      step < 0 && next > 0 && (this.coupledRpm * gears[next - 1]!) / gears[this.gear - 1]! > this.engine.redline;
    if (over) return false;
    this.shift(next);
    return true;
  }

  /**
   * @param throttle pedal, 0-1.
   * @param wheelSpeed mean speed of the driven wheels, rad/s.
   * @param roadSpeed what they would turn at without slip: the automatic shifts by it, so wheelspin does not fool it.
   * @param steer angle of the front wheels, radians.
   * @param sliding the automatic keeps its gear, or takes a lower one to stay in the torque band.
   * @param pressed the driver keeps the clutch pressed.
   * @param allowed share of the throttle that the car's electronics let through.
   */
  control(
    dt: number,
    throttle: number,
    wheelSpeed: number,
    roadSpeed: number,
    steer: number,
    sliding: boolean,
    pressed: boolean,
    allowed: number,
  ) {
    const { engine, box } = this;
    const { idle, redline, torque, boostGain, friction } = engine;
    this.pedal = throttle;
    if (!this.running) {
      this.omega = Math.max(0, this.omega - 190 * dt);
      this.rpm = this.omega * RPM_PER_RADS;
      this.ratio = this.inertia = this.open = this.shut = this.torque = 0;
      this.hand.update(dt, 1, 0, Infinity);
      return;
    }
    const { rpm } = this;
    if (rpm > redline) {
      if (!this.limiting && throttle > HARD) this.backfire.cut();
      this.limiting = true;
    } else if (rpm < redline - LIMITER_BAND) this.limiting = false;

    this.timeInGear += dt;
    this.sinceHard = throttle > HARD ? 0 : this.sinceHard + dt;
    this.next = Infinity;
    this.still = Math.abs(roadSpeed) < STANDING;
    this.standing = this.still && throttle === 0 && !pressed ? this.standing + dt : 0;
    if (this.shiftTimer > 0) this.shiftTimer -= dt;
    else {
      this.upshifting = false;
      if (this.gear === 0) {
        if (throttle > 0) this.shift(1);
      } else if (this.standing > REST_AFTER) this.shift(0);
      else if (!this.manual && !pressed && this.gear > 0)
        this.autoShift(
          dt,
          throttle,
          roadSpeed * this.gearRatio() * RPM_PER_RADS,
          sliding,
          Math.abs(steer) > BUSY_HANDS,
        );
    }
    const ratio = this.gearRatio();
    this.ratio = ratio;
    this.inertia = box.inertia[0] * ratio * ratio + box.inertia[1] * box.finalDrive * box.finalDrive;
    const coupled = Math.max(0, wheelSpeed * ratio * RPM_PER_RADS);
    this.coupledRpm = coupled;

    const shifting = this.shiftTimer > 0;
    let wanted = throttle * allowed;
    if (shifting && !this.movingOff) {
      // The right foot: off the pedal going up, a blip to match the revs going down.
      wanted = coupled > rpm + 100 && this.gear > 0 && !this.upshifting ? 0.7 : 0;
    }
    if (this.limiting) wanted = 0;
    this.plate += clamp(wanted - this.plate, -dt / 0.03, dt / 0.05);

    // The left foot.
    if (pressed || (shifting && this.gear !== 0)) this.engaged = Math.max(0, this.engaged - dt / CLUTCH_OUT);
    else {
      // Pulling away it slips, the more revs the harder it bites, until the wheels have caught up.
      if (coupled < idle * STALL_MARGIN) this.pulling = true;
      else if (coupled > rpm - CAUGHT_UP) this.pulling = false;
      // Lifting off half way, the foot goes down again: a fast engine must not push the car on.
      const bite = throttle === 0 ? 0 : clamp((rpm - idle - BITE) / (box.launchRevs - idle), 0, 1);
      const target = this.pulling ? bite * bite * (3 - 2 * bite) : 1;
      this.engaged += clamp(target - this.engaged, -dt / CLUTCH_OUT, dt / CLUTCH_IN);
    }

    // In neutral the pedal comes up; otherwise it is wherever the clutch is.
    const pedal = this.gear === 0 && !shifting ? 0 : 1 - this.engaged;
    this.hand.update(dt, shifting ? 1 - this.shiftTimer / this.shiftTime : 1, pedal, this.next);
    this.spool(dt, pressed ? throttle * UNLOADED_BOOST : this.plate);
    const boost = this.boost;
    this.fire(dt, boost);
    this.open = torqueAt(torque, rpm) * (1 + boostGain * boost);
    this.shut = -(friction[0] + friction[1] * rpm);
    this.load = clamp((this.open * this.plate) / this.peakTorque, 0, 1) * (pressed ? 0.5 : 1);
  }

  /**
   * Turns the engine for an instant and couples it to the wheels.
   * @param wheels mean speed of the driven wheels, rad/s.
   * @param yielding speed they gain for every N m s that reaches them.
   * @returns angular impulse on all driven wheels together, N m s.
   */
  turn(h: number, wheels: number, yielding: number): number {
    const { engine, box, ratio } = this;
    if (!this.running) return 0;
    const under = engine.idle / RPM_PER_RADS - this.omega;
    const idling = clamp(under * RPM_PER_RADS * IDLE_GAIN, 0, IDLE_TORQUE);
    const torque = this.open * this.plate + this.shut * (1 - this.plate) * (under > 0 ? 0 : 1) + idling;
    this.omega = Math.max(0, this.omega + (torque * h) / engine.inertia);
    const most = ratio === 0 ? 0 : box.clutch * this.engaged * h;
    const slip = this.omega - wheels * ratio;
    const passed = clamp(slip / (1 / engine.inertia + ratio * ratio * yielding), -most, most);
    this.omega -= passed / engine.inertia;
    this.rpm = this.omega * RPM_PER_RADS;
    const out = passed * ratio * (passed > 0 ? box.efficiency : 1);
    this.torque = out / h;
    return out;
  }

  private gearRatio(): number {
    const { gears, reverse, finalDrive } = this.box;
    const { gear } = this;
    return (gear < 0 ? -reverse : gear === 0 ? 0 : gears[gear - 1]!) * finalDrive;
  }

  /** The turbos follow revs and throttle, but late. */
  private spool(dt: number, throttle: number) {
    const { turbos, handOver } = this.engine;
    const { rpm } = this;
    // Less exhaust, less haste.
    const haste = clamp(rpm / SPOOL_REVS, 0.3, 1.6);
    for (let i = 0; i < turbos.length; i++) {
      const { pressure, from, to, lag } = turbos[i]!;
      let wanted = pressure * throttle * clamp((rpm - from) / (to - from), 0, 1);
      if (i === 0 && handOver) {
        const along = clamp((rpm - handOver.from) / (handOver.to - handOver.from), 0, 1);
        wanted -= handOver.loss * throttle * Math.sin(Math.PI * along);
      }
      const now = this.spooled[i]!;
      this.spooled[i] =
        now + (Math.max(0, wanted) - now) * (1 - Math.exp(-dt / (wanted > now ? lag / haste : RUN_DOWN)));
    }
  }

  private fire(dt: number, boost: number) {
    const { backfire, pedal, rpm } = this;
    const { maxBoost } = this.engine;
    const pressure = maxBoost > 0 ? boost / maxBoost : 1;
    this.richness = Math.max(pressure, this.richness * Math.exp(-dt / RICH_TIME));
    if (pedal > HARD) this.pushing = true;
    else if (pedal < LIFTED && this.pushing) {
      this.pushing = false;
      if (this.richness > RICH_BOOST) backfire.lift(rpm);
    }
    backfire.update(dt, rpm, pedal);
  }

  /** @param rpm what the engine would turn at with the wheels rolling. */
  private autoShift(dt: number, throttle: number, rpm: number, sliding: boolean, busy: boolean) {
    const { gear } = this;
    const { gears, upshift, liftHold, kickdown, slideKickdown } = this.box;
    const rate = this.freshGear ? 0 : (rpm - this.roadRpm) / dt;
    this.freshGear = false;
    this.roadRate += (rate - this.roadRate) * (1 - Math.exp(-dt / 0.1));
    this.roadRpm = rpm;
    const eager = throttle > 0.9 || (sliding && throttle > 0.3);
    if (this.timeInGear < (eager ? KICKDOWN_AFTER : MIN_TIME_IN_GEAR)) return;
    const up = LAZY_UPSHIFT + (upshift - LAZY_UPSHIFT) * throttle ** 1.5;
    const held = throttle < 0.1 && this.sinceHard < liftHold;
    const higher = !sliding && !held && gear < gears.length;
    if (rpm > up) {
      if (higher && !(busy && rpm < this.engine.redline * BUSY_REVS)) this.shift(gear + 1);
      return;
    }
    if (higher && !busy && this.roadRate > 0) this.next = (up - rpm) / this.roadRate;
    let lazy = up * DOWNSHIFT;
    let most = up * 0.95;
    if (eager) [lazy, most] = sliding ? slideKickdown : kickdown;
    if (rpm > lazy) {
      if (gear > 1 && this.roadRate < 0) this.next = (lazy - rpm) / this.roadRate;
      return;
    }
    let next = gear;
    while (next > 1 && (rpm * gears[next - 2]!) / gears[gear - 1]! < most) {
      next--;
      if (!eager) break;
    }
    if (next < gear) this.shift(next);
  }

  private shift(gear: number) {
    this.upshifting = gear > this.gear && this.gear > 0;
    if (this.upshifting && this.pedal > 0.85 && this.richness > RICH_BOOST) this.backfire.upshift(this.rpm);
    this.movingOff = this.gear === 0 || this.still;
    this.shiftTime = this.movingOff ? Math.min(OFF_THE_MARK, this.box.shiftTime) : this.box.shiftTime;
    this.gear = gear;
    this.hand.begin(gear);
    this.shiftTimer = this.shiftTime;
    this.timeInGear = 0;
    this.roadRate = 0;
    this.freshGear = true;
  }
}
