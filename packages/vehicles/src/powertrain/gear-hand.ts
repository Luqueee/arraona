import type { CarState } from "@arraona/shared";

/** The hand leaves the wheel this long before a change it sees coming, takes this long to get there, and to get back, seconds. */
const FORESEEN = 0.35;
const REACH = 0.3;
const RETURN = 0.35;
/** Surprised by one, it is there in this time. */
const SNATCH = 0.12;
/** The clutch pedal goes all the way in this time, seconds. */
const PEDAL = 0.04;
/** It rests on the lever while another change is this close, and for a moment in any case, seconds. */
const STAY = 1;
const LINGER = 0.2;
/** Parts of a change, as shares of it: the clutch goes down first, and the lever is home before it comes up. */
const LEVER_FROM = 0.3;
const LEVER_TO = 0.94;
/** Shares of the lever's way spent leaving the old gear and crossing the gate. */
const OUT = 0.32;
const ACROSS = 0.62;

const approach = (value: number, target: number, step: number) =>
  value < target ? Math.min(target, value + step) : Math.max(target, value - step);
const smooth = (t: number) => {
  const s = Math.min(1, Math.max(0, t));
  return s * s * (3 - 2 * s);
};

/** The driver's hand and the lever under it: plays a change of gear on the drivetrain's clock. */
export class GearHand implements Pick<CarState, "shift"> {
  readonly shift = { hand: 0, clutch: 0, across: -1, along: 0 };
  /** Where the lever was when the change began, and where it is going. */
  private fromAcross = -1;
  private fromAlong = 0;
  private toAcross = -1;
  private toAlong = 0;
  private idle = Infinity;

  private travel = 1;

  constructor(
    private readonly gears: number,
    private readonly automatic = false,
  ) {}

  /** Puts the lever in a gear at once. */
  place(gear: number) {
    const { shift } = this;
    this.aim(gear);
    shift.across = this.fromAcross = this.toAcross;
    shift.along = this.fromAlong = this.toAlong;
    shift.hand = 0;
    this.travel = 1;
    this.idle = Infinity;
  }

  begin(gear: number) {
    // A torque converter changes ratios without moving the selector out of D.
    if (this.automatic && this.toAlong === -Math.sign(gear)) return;
    this.travel = 0;
    this.fromAcross = this.shift.across;
    this.fromAlong = this.shift.along;
    this.aim(gear);
  }

  private aim(gear: number) {
    if (this.automatic) {
      this.toAcross = 0;
      this.toAlong = -Math.sign(gear);
      return;
    }
    // Neutral is wherever the lever drops out of the gate.
    if (gear === 0) {
      this.toAcross = this.shift.across;
      this.toAlong = 0;
    } else if (gear < 0) {
      // Below fifth where there is room for it, else past a lock beside first.
      const below = this.gears < 6;
      this.toAcross = below ? 1 : -1;
      this.toAlong = below ? -1 : 1;
    } else {
      // Leave space on the left for the reverse lockout on six-speed boxes.
      this.toAcross = Math.floor((gear - 1) / 2) - 1;
      if (this.gears === 6) this.toAcross = (2 * this.toAcross + 1) / 3;
      this.toAlong = gear % 2 === 1 ? 1 : -1;
    }
  }

  /**
   * @param progress of the change under way, 0-1. 1 when there is none.
   * @param clutch pedal, 0 up to 1 on the floor.
   * @param next seconds until the next change that the driver sees coming.
   */
  update(dt: number, progress: number, clutch: number, next: number) {
    const { shift } = this;
    shift.clutch = approach(shift.clutch, clutch, dt / PEDAL);
    if (this.automatic) next = Infinity;
    const changing = this.travel < 1;
    this.idle = changing ? 0 : this.idle + dt;
    if (changing) shift.hand = approach(shift.hand, 1, dt / SNATCH);
    else if (next < FORESEEN) shift.hand = approach(shift.hand, 1, dt / REACH);
    else if (this.idle > LINGER && !(shift.hand === 1 && next < STAY))
      shift.hand = approach(shift.hand, 0, dt / RETURN);

    // A launch or reversal can engage in 120 ms. Never move the knob
    // before contact, or teleport it when the clutch has already closed.
    if (!changing || shift.hand < 1) return;
    const available = Math.max(0, (progress - LEVER_FROM) / (LEVER_TO - LEVER_FROM));
    this.travel = Math.min(1, this.travel + dt / 0.18, available);
    this.moveLever(this.travel);
  }

  private moveLever(way: number) {
    const { shift } = this;
    if (this.fromAcross === this.toAcross) {
      shift.across = this.toAcross;
      shift.along = this.fromAlong + (this.toAlong - this.fromAlong) * smooth(way);
      return;
    }
    shift.across = this.fromAcross + (this.toAcross - this.fromAcross) * smooth((way - OUT) / (ACROSS - OUT));
    shift.along =
      way < ACROSS ? this.fromAlong * (1 - smooth(way / OUT)) : this.toAlong * smooth((way - ACROSS) / (1 - ACROSS));
  }
}
