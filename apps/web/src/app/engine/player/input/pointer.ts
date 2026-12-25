import { useGame } from "@arraona/shared";
import { usePad } from "~/entities/input";

import { KeyboardInput } from "./keyboard";

/** Pointer motion, wheel and pointer lock. */
export class PointerInput extends KeyboardInput {
  protected readonly onMouseMove = (event: MouseEvent) => {
    if (document.pointerLockElement !== this.canvas) return;
    this.mouseX += event.movementX;
    this.mouseY += event.movementY;
  };

  protected readonly onWheel = (event: WheelEvent) => {
    if (useGame.getState().phase !== "playing") return;
    event.preventDefault();
    this.wheel += event.deltaMode === WheelEvent.DOM_DELTA_LINE ? event.deltaY * 30 : event.deltaY;
  };

  protected readonly onLockChange = () => {
    const locked = document.pointerLockElement === this.canvas;
    // Escape under pointer lock only releases the mouse. The city map also releases it, without pausing.
    if (this.wasLocked && !locked && !document.querySelector("dialog[open]")) this.pause();
    this.wasLocked = locked;
  };

  protected readonly lock = () => {
    if (useGame.getState().phase !== "playing" || document.pointerLockElement) return;
    // Nothing to catch, and the browser would announce how to get the mouse back.
    if (usePad.getState().device === "pad") return;
    // Refused for about a second after Escape and in embedded pages; the next click tries again.
    this.canvas.requestPointerLock()?.catch(() => undefined);
  };
}
