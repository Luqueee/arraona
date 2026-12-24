import { create } from "zustand";
import { useGame } from "@arraona/shared";

/** In the order of the standard mapping. Named after the PlayStation pad; other pads have the same places. */
export const PAD_BUTTONS = [
  "cross",
  "circle",
  "square",
  "triangle",
  "l1",
  "r1",
  "l2",
  "r2",
  "share",
  "options",
  "l3",
  "r3",
  "up",
  "down",
  "left",
  "right",
  "ps",
  "touchpad",
] as const;
export type PadButton = (typeof PAD_BUTTONS)[number];

interface PadStore {
  /** Last used: decides which prompts are shown. */
  device: "keys" | "pad";
  family: "playstation" | "letters";
  connected: boolean;
  /** Something to tell about the pad itself, for some milliseconds. */
  notice: { text: string; time: number } | null;
}

export const usePad = create<PadStore>()(() => ({
  device: "keys",
  family: "playstation",
  connected: false,
  notice: null,
}));

const DEAD_ZONE = 0.12;
/** Worn sticks do not reach the corners of their range. */
const FULL_TRAVEL = 0.95;
/** A trigger counts as a pressed button from here on. */
const TRIGGER_PRESSED = 0.5;
/** A stick pushed this far is somebody's hand and not a worn spring. */
const STICK_USED = 0.5;
/** A knock on the desk moves the mouse less than this, pixels. */
const MOUSE_USED = 40;

const NOTICE_TIME = 4000;

const SONY = "054c";

/**
 * Vendor in the id as Chrome ("… Vendor: 054c Product: 09cc") and Firefox ("054c-09cc-…") write it. Chrome from
 * version 155 or so and Safari give only the name macOS has for it: "Wireless Controller", which is Sony's alone.
 */
function isPlayStation(id: string): boolean {
  const vendor = /vendor: ([0-9a-f]{4})/i.exec(id)?.[1] ?? /^([0-9a-f]{1,4})-[0-9a-f]{1,4}-/i.exec(id)?.[1];
  if (vendor) return vendor.toLowerCase().padStart(4, "0") === SONY;
  return /^wireless controller|dualshock|dualsense|playstation/i.test(id);
}

/** Where the raw report of a DualShock 4 or DualSense has each button of the standard mapping. */
const RAW_BUTTONS = [1, 2, 0, 3, 4, 5, 6, 7, 8, 9, 10, 11, -1, -1, -1, -1, 12, 13];
const RAW_TRIGGERS = [3, 4];
const RAW_HAT = 9;

/** One pad, in the standard mapping whatever the browser makes of it. */
class Reading {
  readonly values = PAD_BUTTONS.map(() => 0);
  readonly down = PAD_BUTTONS.map(() => false);
  /** Pressed for a menu: means nothing to the game until it is let go. */
  readonly spent = PAD_BUTTONS.map(() => false);
  leftX = 0;
  leftY = 0;
  rightX = 0;
  rightY = 0;
  private stickUsed = false;

  /** Takes in the pad's state and returns whether somebody has just used it. `onPress` hears of new presses. */
  update(pad: Gamepad, onPress: ((button: number) => void) | null): boolean {
    const { axes, buttons } = pad;
    const raw = pad.mapping !== "standard";
    this.leftX = axes[0] ?? 0;
    this.leftY = axes[1] ?? 0;
    this.rightX = axes[2] ?? 0;
    this.rightY = axes[raw ? 5 : 3] ?? 0;
    let used = false;
    for (let i = 0; i < PAD_BUTTONS.length; i++) {
      const button = buttons[raw ? RAW_BUTTONS[i]! : i];
      // Chrome calls a trigger pressed from a tenth of its travel on: the flag only counts for one without travel.
      let value = button ? button.value || (button.pressed ? 1 : 0) : 0;
      if (raw) value = this.rawValue(i, value, axes);
      this.values[i] = value;
      const down = value >= TRIGGER_PRESSED;
      if (down && !this.down[i]) {
        used = true;
        this.down[i] = true;
        onPress?.(i);
      }
      this.down[i] = down;
      if (!down) this.spent[i] = false;
    }
    const stickUsed =
      Math.hypot(this.leftX, this.leftY) > STICK_USED || Math.hypot(this.rightX, this.rightY) > STICK_USED;
    used ||= stickUsed && !this.stickUsed;
    this.stickUsed = stickUsed;
    return used;
  }

  private rawValue(button: number, value: number, axes: readonly number[]): number {
    if (button === 6 || button === 7) {
      // -1 to 1, and 0 until the first report arrives.
      const travel = axes[RAW_TRIGGERS[button - 6]!] ?? 0;
      return travel === 0 ? value : (travel + 1) / 2;
    }
    if (button < 12 || button > 15) return value;
    // The cross is a hat: eight directions clockwise from up, -1 to 1, and anything else at rest.
    const hat = axes[RAW_HAT] ?? 0;
    if (hat === 0 || Math.abs(hat) > 1.01) return 0;
    const eighth = Math.round((hat + 1) * 3.5);
    const at = [0, 4, 6, 2][button - 12]!;
    const apart = Math.abs(eighth - at);
    return Math.min(apart, 8 - apart) <= 1 ? 1 : 0;
  }
}

const supported = (pad: Gamepad) => pad.mapping === "standard" || (isPlayStation(pad.id) && pad.axes.length > RAW_HAT);

/** Takes away the round dead zone in the middle; the result is at most 1 long. */
export function withoutDeadZone(x: number, y: number): { x: number; y: number } {
  const size = Math.hypot(x, y);
  if (size <= DEAD_ZONE) return { x: 0, y: 0 };
  const scale = Math.min(1, (size - DEAD_ZONE) / (FULL_TRAVEL - DEAD_ZONE)) / size;
  return { x: x * scale, y: y * scale };
}

/** The pad belongs to the menus while the game is not running or something is open over it. */
export const inMenu = () => useGame.getState().phase !== "playing" || document.querySelector("dialog[open]") !== null;

type PressListener = (button: PadButton) => boolean | void;

/** Reads the pads. Any loop may ask at any time; without a pad it does nothing. */
class Pads {
  private readonly readings = new Map<number, Reading>();
  private current = -1;
  private readonly listeners: PressListener[] = [];
  private mouse = 0;

  constructor() {
    if (typeof window === "undefined") return;
    // The press that makes the browser show the pad only wakes it up.
    window.addEventListener("gamepadconnected", ({ gamepad }) => this.connect(gamepad, true));
    window.addEventListener("gamepaddisconnected", ({ gamepad }) => this.disconnect(gamepad));
    for (const pad of navigator.getGamepads()) if (pad) this.connect(pad, false);
    const keys = (event: Event) => event.isTrusted && this.use("keys");
    for (const type of ["keydown", "pointerdown", "wheel"])
      window.addEventListener(type, keys, { capture: true, passive: true });
    window.addEventListener(
      "pointermove",
      ({ movementX, movementY }) => {
        this.mouse += Math.abs(movementX) + Math.abs(movementY);
        if (this.mouse > MOUSE_USED) this.use("keys");
      },
      { capture: true, passive: true },
    );
  }

  /** Brings everything up to date. False when there is no pad. */
  sample(): boolean {
    if (this.readings.size === 0) return false;
    for (const pad of navigator.getGamepads()) {
      const reading = pad && this.readings.get(pad.index);
      if (!pad || !reading) continue;
      const used = reading.update(pad, (button) => {
        this.current = pad.index;
        this.press(reading, button);
      });
      if (used) this.use("pad", pad);
    }
    return this.readings.has(this.current);
  }

  /** Newest listeners hear first; one that returns true keeps the press for itself. */
  onPress(listener: PressListener): () => void {
    this.listeners.push(listener);
    return () => void this.listeners.splice(this.listeners.indexOf(listener), 1);
  }

  /** The pad in use. Only after `sample` has returned true. */
  get reading(): Reading {
    return this.readings.get(this.current)!;
  }

  isDown(button: PadButton): boolean {
    return this.reading.down[PAD_BUTTONS.indexOf(button)]!;
  }

  /** For the game: a button that was pressed in a menu does not count until it is pressed again. */
  isHeld(button: PadButton): boolean {
    const at = PAD_BUTTONS.indexOf(button);
    return this.reading.down[at]! && !this.reading.spent[at];
  }

  value(button: PadButton): number {
    return this.reading.values[PAD_BUTTONS.indexOf(button)]!;
  }

  get actuator(): GamepadHapticActuator | null {
    return navigator.getGamepads()[this.current]?.vibrationActuator ?? null;
  }

  private press(reading: Reading, at: number) {
    const button = PAD_BUTTONS[at]!;
    // Chrome takes a pressed button for a gesture of the player, which is what sound waits for. Others may not.
    if (navigator.userActivation?.hasBeenActive) window.dispatchEvent(new Event("padpress"));
    reading.spent[at] = inMenu();
    for (let i = this.listeners.length - 1; i >= 0; i--) if (this.listeners[i]!(button)) return;
  }

  private use(device: PadStore["device"], pad?: Gamepad) {
    if (pad) {
      this.current = pad.index;
      this.mouse = 0;
    }
    const family = !pad ? usePad.getState().family : isPlayStation(pad.id) ? "playstation" : "letters";
    const before = usePad.getState();
    if (before.device === device && before.family === family) return;
    // For the styles: the focus ring, and no mouse pointer while playing with the pad.
    document.documentElement.dataset.device = device;
    usePad.setState({ device, family });
  }

  private connect(pad: Gamepad, fresh: boolean) {
    if (!supported(pad) || this.readings.has(pad.index)) return;
    const reading = new Reading();
    this.readings.set(pad.index, reading);
    reading.update(pad, null);
    usePad.setState({ connected: true });
    if (!fresh) return;
    this.use("pad", pad);
    usePad.setState({ notice: { text: "Mando conectado", time: NOTICE_TIME } });
  }

  private disconnect({ index }: Gamepad) {
    if (!this.readings.delete(index)) return;
    usePad.setState({ connected: this.readings.size > 0 });
    if (index !== this.current) return;
    this.current = -1;
    const playing = useGame.getState().phase === "playing";
    // Whoever plays with the keyboard is not interrupted.
    if (usePad.getState().device === "pad") {
      if (playing) useGame.setState({ phase: "paused" });
      const text = playing ? "Se ha desconectado el mando. El juego está en pausa." : "Se ha desconectado el mando.";
      usePad.setState({ notice: { text, time: NOTICE_TIME } });
    }
    this.use("keys");
  }
}

export const pads = new Pads();
