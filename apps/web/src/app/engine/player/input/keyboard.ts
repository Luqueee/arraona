import { runtime, useGame } from "@arraona/shared";
import { inMenu } from "~/entities/input";

import { InputShared, type Action } from "./state";

const KEY_ACTIONS: Record<string, Action> = {
  KeyE: "interact",
  KeyF: "interact",
  KeyR: "reset",
  KeyV: "fly",
  KeyC: "view",
  KeyH: "headlights",
  KeyJ: "highBeams",
  KeyU: "fogLights",
  KeyI: "signalLeft",
  KeyO: "hazards",
  KeyP: "signalRight",
  KeyX: "shiftUp",
  KeyQ: "shiftDown",
  KeyN: "radioNext",
};
export const HELD_KEYS: Record<string, "forward" | "back" | "left" | "right" | "run" | "space" | "lookBack"> = {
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

/** Keyboard input and menu shortcuts. */
export class KeyboardInput extends InputShared {
  protected openMenu(event: KeyboardEvent) {
    const garage = event.code === "KeyK";
    if (!garage && event.code !== "Escape") return false;
    if (garage && (event.repeat || runtime.mode !== "car" || inMenu())) return true;
    // Escape's default action would close the menu that this opens.
    event.preventDefault();
    this.pause(garage);
    return true;
  }

  protected readonly onKeyDown = (event: KeyboardEvent) => {
    if (useGame.getState().phase !== "playing" || event.ctrlKey || event.metaKey || event.altKey) return;
    if (this.openMenu(event)) return;
    const action = KEY_ACTIONS[event.code];
    if (action && !event.repeat) this.pressed[action] = true;
    if (!action && !HELD_KEYS[event.code]) return;
    this.keys[event.code] = true;
    event.preventDefault();
  };
}
