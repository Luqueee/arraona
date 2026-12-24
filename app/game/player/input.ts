import { runtime, useGame } from "../state";
import type { Runtime } from "../contracts";
import { inMenu, type PadButton, pads, usePad, withoutDeadZone } from "./pad";
import type { Controls } from "./simulation";

/** What `window.__arraona.input` accepts. Axes go from 0 to 1; actions fire once. */
export interface InputState {
  forward: number;
  back: number;
  left: number;
  right: number;
  run: boolean;
  jump: boolean;
  handbrake: boolean;
  /** Takes off with the drone, and offers the ways down. */
  fly: boolean;
  /** Radians per second. */
  lookX: number;
  lookY: number;
  lookBack: boolean;
  interact: boolean;
  reset: boolean;
  view: boolean;
  headlights: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  radioNext: boolean;
  radioPrevious: boolean;
}

type Action =
  | "interact"
  | "fly"
  | "reset"
  | "view"
  | "headlights"
  | "shiftUp"
  | "shiftDown"
  | "radioNext"
  | "radioPrevious";

const KEY_ACTIONS: Record<string, Action> = {
  KeyE: "interact",
  KeyF: "interact",
  KeyR: "reset",
  KeyV: "fly",
  KeyC: "view",
  KeyH: "headlights",
  KeyX: "shiftUp",
  KeyQ: "shiftDown",
  KeyN: "radioNext",
};
const HELD_KEYS: Record<string, "forward" | "back" | "left" | "right" | "run" | "space" | "lookBack"> = {
  KeyW: "forward",
  ArrowUp: "forward",
  KeyS: "back",
  ArrowDown: "back",
  KeyA: "left",
  ArrowLeft: "left",
  KeyD: "right",
  ArrowRight: "right",
  ShiftLeft: "run",
  ShiftRight: "run",
  Space: "space",
  KeyB: "lookBack",
};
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

const MOUSE_SPEED = 0.0022;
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

/**
 * Turns a key into something like a foot or a hand: the first part of the travel comes at once, the rest takes
 * holding, so a tap is a small correction.
 */
class KeyAxis {
  value = 0;
  private held = 0;

  constructor(
    private readonly quickTravel: number,
    private readonly quickRate: number,
    private readonly slowRate: number,
    private readonly releaseRate: number,
  ) {}

  update(dt: number, target: number): number {
    // Going over to the other side starts at once: how fast the wheel follows is up to the hands on it.
    if (this.value * target < 0) this.value = this.held = 0;
    const { value } = this;
    if (target === 0) {
      this.held = 0;
      const step = this.releaseRate * dt;
      this.value = Math.abs(value) <= step ? 0 : value - Math.sign(value) * step;
    } else {
      this.held += dt;
      // Holding on commits to the full movement ever faster.
      const rate = Math.abs(value) < this.quickTravel ? this.quickRate : this.slowRate * (1 + 2.5 * this.held);
      this.value = Math.sign(target) * Math.min(Math.abs(target), Math.abs(value) + rate * dt);
    }
    return this.value;
  }

  reset() {
    this.value = this.held = 0;
  }
}

export class Input {
  private readonly steerKeys = new KeyAxis(0.22, 4, 1.3, 5.5);
  private readonly forwardKeys = new KeyAxis(0.45, 9, 1.2, 7);
  private readonly backKeys = new KeyAxis(0.6, 12, 2.2, 10);
  lookBack = false;
  readonly controls: Controls = {
    forward: 0,
    back: 0,
    steer: 0,
    handbrake: false,
    keys: true,
    moveX: 0,
    moveY: 0,
    run: false,
    jump: false,
    viewYaw: 0,
  };
  /** Of the drone, -1 down to 1 up. */
  rise = 0;
  /** Camera turn since the last poll, radians. */
  lookX = 0;
  lookY = 0;
  /** Camera distance multiplier since the last poll. */
  zoom = 1;
  readonly pressed: Record<Action, boolean> = {
    interact: false,
    fly: false,
    reset: false,
    view: false,
    headlights: false,
    shiftUp: false,
    shiftDown: false,
    radioNext: false,
    radioPrevious: false,
  };

  private readonly keys: Record<string, boolean> = {};
  private mouseX = 0;
  private mouseY = 0;
  private wheel = 0;
  private wasLocked = false;
  private resetHeld = 0;
  private flyHeld = 0;
  private rumbleTimer = 0;
  private rumbleLeft = 0;
  private strong = 0;
  private weak = 0;
  private script: Partial<InputState> | null = null;
  private scriptLeft = 0;
  private scriptDone: (() => void) | null = null;
  private readonly abort = new AbortController();

  constructor(private readonly canvas: HTMLCanvasElement) {
    const { signal } = this.abort;
    window.addEventListener("keydown", this.onKeyDown, { signal });
    window.addEventListener("keyup", (event) => (this.keys[event.code] = false), { signal });
    window.addEventListener(
      "blur",
      () => {
        this.release();
        this.pause();
      },
      { signal },
    );
    signal.addEventListener("abort", pads.onPress(this.onPadPress));
    document.addEventListener("mousemove", this.onMouseMove, { signal });
    document.addEventListener("pointerlockchange", this.onLockChange, { signal });
    document.addEventListener("visibilitychange", () => document.hidden && this.pause(), { signal });
    canvas.addEventListener("click", this.lock, { signal });
    canvas.addEventListener("wheel", this.onWheel, { signal, passive: false });
    // The click on "Jugar" or "Continuar" is the gesture the browser wants for pointer lock.
    signal.addEventListener(
      "abort",
      useGame.subscribe((state, before) => {
        if (state.phase === before.phase) return;
        this.release();
        this.still();
        if (state.phase === "playing") this.lock();
        else if (document.pointerLockElement === canvas) document.exitPointerLock();
      }),
    );
  }

  dispose() {
    this.abort.abort();
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.scriptDone?.();
  }

  /** Overrides the player for `seconds` of play time. */
  play(script: Partial<InputState>, seconds: number): Promise<void> {
    this.scriptDone?.();
    this.script = script;
    this.scriptLeft = seconds;
    for (const action of Object.keys(this.pressed) as Action[]) if (script[action]) this.pressed[action] = true;
    return new Promise((resolve) => (this.scriptDone = resolve));
  }

  /** Reads every device into `controls`, `look*`, `zoom` and `pressed`. */
  poll(dt: number, mode: Runtime["mode"]) {
    const { controls, keys, script } = this;
    let forward = 0;
    let back = 0;
    let left = 0;
    let right = 0;
    let run = false;
    let space = false;
    this.lookBack = false;
    for (const code in HELD_KEYS) {
      if (!keys[code]) continue;
      const held = HELD_KEYS[code];
      if (held === "forward") forward = 1;
      else if (held === "back") back = 1;
      else if (held === "left") left = 1;
      else if (held === "right") right = 1;
      else if (held === "run") run = true;
      else if (held === "lookBack") this.lookBack = true;
      else space = true;
    }
    this.lookX = -this.mouseX * MOUSE_SPEED;
    this.lookY = -this.mouseY * MOUSE_SPEED;
    this.zoom = Math.exp(this.wheel * 0.0011);
    this.mouseX = this.mouseY = this.wheel = 0;

    controls.forward = this.forwardKeys.update(dt, forward);
    controls.back = this.backKeys.update(dt, back);
    controls.steer = this.steerKeys.update(dt, left - right);
    controls.moveX = right - left;
    controls.moveY = forward - back;
    controls.run = run;
    controls.jump = controls.handbrake = space;
    controls.keys = true;
    this.rise = Number(space) - Number(run);
    if (pads.sample() && !inMenu()) this.readPad(dt, mode);

    if (!script) return;
    const steer = (script.left ?? 0) - (script.right ?? 0);
    controls.forward = script.forward ?? 0;
    controls.back = script.back ?? 0;
    controls.steer = steer;
    controls.moveX = -steer;
    controls.moveY = controls.forward - controls.back;
    controls.run = script.run ?? false;
    controls.jump = script.jump ?? false;
    controls.handbrake = script.handbrake ?? false;
    this.rise = Number(controls.jump) - Number(controls.run);
    this.lookBack = script.lookBack ?? false;
    this.lookX = (script.lookX ?? 0) * dt;
    this.lookY = (script.lookY ?? 0) * dt;
    this.scriptLeft -= dt;
    if (this.scriptLeft > 0) return;
    this.script = null;
    this.scriptDone?.();
    this.scriptDone = null;
  }

  private readPad(dt: number, mode: Runtime["mode"]) {
    const { controls } = this;
    const { leftX, leftY, rightX, rightY } = pads.reading;
    const stick = withoutDeadZone(leftX, leftY);
    const push = Math.hypot(stick.x, stick.y);
    const pushedIn = this.flyHeld;
    const enough = mode === "car" ? FLY_HOLD : 0;
    this.flyHeld = pads.isHeld("l3") ? pushedIn + dt : 0;
    if (pushedIn <= enough && this.flyHeld > enough) this.pressed.fly = true;
    if (mode === "fly") {
      if (push > 0) {
        controls.moveX = stick.x;
        controls.moveY = -stick.y;
      }
      this.rise = Math.max(-1, Math.min(1, this.rise + pedal(pads.value("r2")) - pedal(pads.value("l2"))));
    } else if (mode === "car") {
      const gas = pedal(pads.value("r2"));
      const brake = pedal(pads.value("l2"));
      // Triggers and sticks can be squeezed, so they need nobody's help.
      if (gas > 0 || brake > 0 || stick.x !== 0 || usePad.getState().device === "pad") controls.keys = false;
      controls.forward = Math.max(controls.forward, gas);
      controls.back = Math.max(controls.back, brake);
      if (stick.x !== 0) controls.steer = -Math.sign(stick.x) * steerLock(Math.abs(stick.x), runtime.car.speed);
      controls.handbrake ||= pads.isHeld("cross");
      this.lookBack ||= pads.isHeld("r3");
      const before = this.resetHeld;
      this.resetHeld = pads.isHeld("down") ? before + dt : 0;
      if (before < RESET_HOLD && this.resetHeld >= RESET_HOLD) this.pressed.reset = true;
    } else {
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
    const look = withoutDeadZone(rightX, rightY);
    // Squaring the push, not each axis, keeps a slanted look slanted.
    const turn = Math.hypot(look.x, look.y) * PAD_LOOK_SPEED * dt;
    this.lookX -= look.x * turn;
    this.lookY -= look.y * turn * 0.7;
  }

  private readonly onPadPress = (button: PadButton) => {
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

  private still() {
    if (this.strong + this.weak === 0) return;
    this.strong = this.weak = this.rumbleLeft = 0;
    pads.actuator?.reset().catch(() => undefined);
  }

  private pause() {
    if (useGame.getState().phase === "playing") useGame.setState({ phase: "paused" });
  }

  private readonly release = () => {
    for (const code in this.keys) this.keys[code] = false;
    this.mouseX = this.mouseY = this.wheel = 0;
    this.steerKeys.reset();
    this.forwardKeys.reset();
    this.backKeys.reset();
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (useGame.getState().phase !== "playing" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === "Escape") {
      // Its default action would close the menu that this opens.
      event.preventDefault();
      this.pause();
      return;
    }
    const action = KEY_ACTIONS[event.code];
    if (action && !event.repeat) this.pressed[action] = true;
    if (!action && !HELD_KEYS[event.code]) return;
    this.keys[event.code] = true;
    event.preventDefault();
  };

  private readonly onMouseMove = (event: MouseEvent) => {
    if (document.pointerLockElement !== this.canvas) return;
    this.mouseX += event.movementX;
    this.mouseY += event.movementY;
  };

  private readonly onWheel = (event: WheelEvent) => {
    if (useGame.getState().phase !== "playing") return;
    event.preventDefault();
    this.wheel += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 30 : event.deltaY;
  };

  private readonly onLockChange = () => {
    const locked = document.pointerLockElement === this.canvas;
    // Escape under pointer lock only releases the mouse. The city map also releases it, without pausing.
    if (this.wasLocked && !locked && !document.querySelector("dialog[open]")) this.pause();
    this.wasLocked = locked;
  };

  private readonly lock = () => {
    if (useGame.getState().phase !== "playing" || document.pointerLockElement) return;
    // Nothing to catch, and the browser would announce how to get the mouse back.
    if (usePad.getState().device === "pad") return;
    // Refused for about a second after Escape and in embedded pages; the next click tries again.
    this.canvas.requestPointerLock()?.catch(() => undefined);
  };
}
