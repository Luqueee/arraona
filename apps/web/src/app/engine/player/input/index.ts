import { useGame, type Runtime } from "@arraona/shared";
import { inMenu, pads } from "~/entities/input";

import { GamepadInput } from "./gamepad";
import { HELD_KEYS } from "./keyboard";
import type { Action, InputState } from "./state";

export type { InputState } from "./state";

const MOUSE_SPEED = 0.0022;

/** Combines device input and scripted controls. */
export class Input extends GamepadInput {
  constructor(canvas: HTMLCanvasElement) {
    super(canvas);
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
    this.bindCanvas(canvas);
    // The click on "Jugar" or "Continuar" is the gesture the browser wants for pointer lock.
    signal.addEventListener(
      "abort",
      useGame.subscribe((state, before) => {
        if (state.phase === before.phase) return;
        this.release();
        this.still();
        if (state.phase === "playing") this.lock();
        else if (document.pointerLockElement === this.canvas) document.exitPointerLock();
      }),
    );
  }

  prepareCanvasReplacement() {
    this.wasLocked = false;
  }

  bindCanvas(canvas: HTMLCanvasElement) {
    this.canvas.removeEventListener("click", this.lock);
    this.canvas.removeEventListener("wheel", this.onWheel);
    this.wasLocked = false;
    this.canvas = canvas;
    canvas.addEventListener("click", this.lock, { signal: this.abort.signal });
    canvas.addEventListener("wheel", this.onWheel, { signal: this.abort.signal, passive: false });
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
    const { script } = this;
    this.readKeyboard(dt);
    if (pads.sample() && !inMenu()) this.readPad(dt, mode);
    if (script) this.readScript(dt, script);
  }

  /** Updates controls from held keys and accumulated pointer movement. */
  private readKeyboard(dt: number) {
    const { controls, keys } = this;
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
  }

  /** Applies a scripted override after device input. */
  private readScript(dt: number, script: Partial<InputState>) {
    const { controls } = this;
    const steer = (script.left ?? 0) - (script.right ?? 0);
    controls.forward = script.forward ?? 0;
    controls.back = script.back ?? 0;
    controls.steer = steer;
    controls.moveX = -steer;
    controls.moveY = controls.forward - controls.back;
    this.readScriptActions(dt, script);
  }

  /** Applies scripted actions and resolves completed scripts. */
  private readScriptActions(dt: number, script: Partial<InputState>) {
    const { controls } = this;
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
}
