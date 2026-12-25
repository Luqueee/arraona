import { runtime, useGame, type Runtime } from "@arraona/shared";
import { inMenu, type PadButton, pads, usePad, withoutDeadZone } from "~/entities/input";

import { PointerInput } from "./pointer";
import type { Action } from "./state";

/** The interface looks after pause, map and radio panel. */
const PAD_ACTIONS: Partial<Record<PadButton, Action>> = {
  triangle: "interact",
  circle: "view",
  up: "headlights",
  r1: "shiftUp",
  l1: "shiftDown",
  right: "radioNext",
  left: "radioPrevious",
};
/** Down on the cross pad is easy to touch by accident, so going back to the road takes holding it, seconds. */
const RESET_HOLD = 0.6;
/** So is a stick pushed in while steering, so in the car taking off takes holding it, seconds. */
const FLY_HOLD = 0.35;
/** A new strength is sent to the pad at most this often, and lasts this long unless renewed, seconds. */
const RUMBLE_INTERVAL = 0.08;
const RUMBLE_LENGTH = 0.6;
/** Strengths closer than one step feel the same. */
const RUMBLE_STEPS = 10;

const PAD_LOOK_SPEED = 2.6;
/**
 * The stick has a thumb's width for all the lock of the car, and the front tyres can use less of it the faster it goes:
 * this share, plus this much over the speed squared (measured on a plane; cars differ little).
 */
const USABLE_LOCK = [0.075, 38] as const;
/** The usable part ends about here on the stick; beyond, the rest of the lock comes quickly, to catch a slide. */
const USABLE_TRAVEL = 0.75;
const STEER_SOFTNESS = 1.3;
const REST_STEEPNESS = 8;
/** Worn triggers, or a pad lying on them, rest at up to an eighth of their travel. */
const TRIGGER_DEAD = 0.15;
const TRIGGER_CURVE = 1.25;
/** Pushed further than this the stick makes her run. */
const RUN_FROM = 0.65;
/** Slowest run as a share of the fastest: about as fast as the quickest walk. */
const SLOWEST_RUN = 0.3;

/** Share of the lock for a push of the stick, both 0-1, at `speed` in m/s. */
function steerLock(push: number, speed: number): number {
  const usable = Math.min(1, (USABLE_LOCK[0] + USABLE_LOCK[1] / Math.max(1, speed * speed)) / USABLE_TRAVEL);
  return usable * push ** STEER_SOFTNESS + (1 - usable) * push ** REST_STEEPNESS;
}

const pedal = (travel: number) =>
  Math.min(1, Math.max(0, travel - TRIGGER_DEAD) / (0.97 - TRIGGER_DEAD)) ** TRIGGER_CURVE;

/** Gamepad sampling and vibration. */
export class GamepadInput extends PointerInput {
  protected readPad(dt: number, mode: Runtime["mode"]) {
    const { leftX, leftY, rightX, rightY } = pads.reading;
    const stick = withoutDeadZone(leftX, leftY);
    const push = Math.hypot(stick.x, stick.y);
    const pushedIn = this.flyHeld;
    const enough = mode === "car" ? FLY_HOLD : 0;
    this.flyHeld = pads.isHeld("l3") ? pushedIn + dt : 0;
    if (pushedIn <= enough && this.flyHeld > enough) this.pressed.fly = true;
    if (mode === "fly") this.readFlyingPad(stick, push);
    else if (mode === "car") this.readDrivingPad(dt, stick.x);
    else this.readWalkingPad(stick, push);
    const look = withoutDeadZone(rightX, rightY);
    // Squaring the push, not each axis, keeps a slanted look slanted.
    const turn = Math.hypot(look.x, look.y) * PAD_LOOK_SPEED * dt;
    this.lookX -= look.x * turn;
    this.lookY -= look.y * turn * 0.7;
  }

  /** Applies flight controls from the left stick and triggers. */
  private readFlyingPad(stick: { x: number; y: number }, push: number) {
    if (push > 0) {
      this.controls.moveX = stick.x;
      this.controls.moveY = -stick.y;
    }
    this.rise = Math.max(-1, Math.min(1, this.rise + pedal(pads.value("r2")) - pedal(pads.value("l2"))));
  }

  /** Applies vehicle controls from the gamepad. */
  private readDrivingPad(dt: number, x: number) {
    const { controls } = this;
    const gas = pedal(pads.value("r2"));
    const brake = pedal(pads.value("l2"));
    // Triggers and sticks can be squeezed, so they need nobody's help.
    if (gas > 0 || brake > 0 || x !== 0 || usePad.getState().device === "pad") controls.keys = false;
    controls.forward = Math.max(controls.forward, gas);
    controls.back = Math.max(controls.back, brake);
    if (x !== 0) controls.steer = -Math.sign(x) * steerLock(Math.abs(x), runtime.car.speed);
    controls.handbrake ||= pads.isHeld("cross");
    this.lookBack ||= pads.isHeld("r3");
    this.readDown(dt);
  }

  /** Applies walking controls from the left stick. */
  private readWalkingPad(stick: { x: number; y: number }, push: number) {
    const { controls } = this;
    if (push > 0) {
      // Walking and running have their own top speeds; together they make one range.
      const running = push > RUN_FROM;
      const amount = running
        ? SLOWEST_RUN + ((1 - SLOWEST_RUN) * (push - RUN_FROM)) / (1 - RUN_FROM)
        : Math.max(0.15, push / RUN_FROM);
      controls.moveX = (stick.x / push) * amount;
      controls.moveY = (-stick.y / push) * amount;
      controls.run ||= running;
    }
    controls.jump ||= pads.isHeld("cross");
  }

  protected readonly onPadPress = (button: PadButton) => {
    const action = button === "cross" && runtime.mode === "fly" ? "reset" : PAD_ACTIONS[button];
    if (action && !inMenu()) this.pressed[action] = true;
  };

  /** Shakes the gamepad. Both strengths go from 0 to 1; the strong motor is the slow, heavy one. */
  vibrate(dt: number, strong: number, weak: number) {
    this.rumbleTimer -= dt;
    this.rumbleLeft -= dt;
    if (this.rumbleTimer > 0) return;
    // Nobody wants the pad on the desk to shake while driving with the keys.
    const wanted = useGame.getState().vibration && usePad.getState().device === "pad" ? RUMBLE_STEPS : 0;
    const nextStrong = Math.round(Math.min(1, strong) * wanted) / RUMBLE_STEPS;
    const nextWeak = Math.round(Math.min(1, weak) * wanted) / RUMBLE_STEPS;
    if (nextStrong + nextWeak === 0) return this.still();
    if (nextStrong === this.strong && nextWeak === this.weak && this.rumbleLeft > 2 * RUMBLE_INTERVAL) return;
    this.strong = nextStrong;
    this.weak = nextWeak;
    this.rumbleTimer = RUMBLE_INTERVAL;
    this.rumbleLeft = RUMBLE_LENGTH;
    // Rejected when the page is hidden or another effect replaces this one; neither matters.
    pads.actuator
      ?.playEffect("dual-rumble", {
        // Chrome 159 on macOS multiplies the strength of an effect by that of the one it replaces, so 0.5 after 0.5
        // is felt as 0.25. With a delay, however short, it stops the motors first and gives what is asked for.
        startDelay: 1,
        duration: RUMBLE_LENGTH * 1000,
        strongMagnitude: nextStrong,
        weakMagnitude: nextWeak,
      })
      .catch(() => undefined);
  }

  protected still() {
    if (this.strong + this.weak === 0) return;
    this.strong = this.weak = this.rumbleLeft = 0;
    pads.actuator?.reset().catch(() => undefined);
  }

  protected readDown(dt: number) {
    const before = this.resetHeld;
    this.resetHeld = pads.isHeld("down") ? before + dt : 0;
    if (before < RESET_HOLD && this.resetHeld >= RESET_HOLD) this.pressed.reset = true;
    if (before > 0 && before < RESET_HOLD && !this.resetHeld) this.pause(true);
  }
}
