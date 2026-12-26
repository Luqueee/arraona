import { useGame } from "@arraona/shared";
import type { Controls } from "@arraona/simulation";

import { KeyAxis } from "../key-axis";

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
  highBeams: boolean;
  fogLights: boolean;
  signalLeft: boolean;
  signalRight: boolean;
  hazards: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  radioNext: boolean;
  radioPrevious: boolean;
}

export type Action =
  | "interact"
  | "fly"
  | "reset"
  | "view"
  | "headlights"
  | "highBeams"
  | "fogLights"
  | "signalLeft"
  | "signalRight"
  | "hazards"
  | "shiftUp"
  | "shiftDown"
  | "radioNext"
  | "radioPrevious";

/** State shared by input devices. */
export class InputShared {
  protected readonly steerKeys = new KeyAxis(0.22, 4, 1.3, 5.5);
  protected readonly forwardKeys = new KeyAxis(0.45, 9, 1.2, 7);
  protected readonly backKeys = new KeyAxis(0.6, 12, 2.2, 10);
  lookBack = false;
  signalMode = 0;
  signalStart = 0;
  signalArmed = false;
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
    highBeams: false,
    fogLights: false,
    signalLeft: false,
    signalRight: false,
    hazards: false,
    shiftUp: false,
    shiftDown: false,
    radioNext: false,
    radioPrevious: false,
  };

  protected readonly keys: Record<string, boolean> = {};
  protected mouseX = 0;
  protected mouseY = 0;
  protected wheel = 0;
  protected wasLocked = false;
  protected resetHeld = 0;
  protected flyHeld = 0;
  protected rumbleTimer = 0;
  protected rumbleLeft = 0;
  protected strong = 0;
  protected weak = 0;
  protected script: Partial<InputState> | null = null;
  protected scriptLeft = 0;
  protected scriptDone: (() => void) | null = null;
  protected readonly abort = new AbortController();

  constructor(protected canvas: HTMLCanvasElement) {}

  protected pause(quickGarage = false) {
    if (useGame.getState().phase === "playing") useGame.setState({ phase: "paused", quickGarage });
  }

  protected readonly release = () => {
    for (const code in this.keys) this.keys[code] = false;
    this.mouseX = this.mouseY = this.wheel = this.resetHeld = 0;
    this.steerKeys.reset();
    this.forwardKeys.reset();
    this.backKeys.reset();
  };
}
