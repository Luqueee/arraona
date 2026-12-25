import { useRef } from "react";
import type { KeyboardEvent, MouseEvent, PointerEvent, RefObject } from "react";

import * as Navigation from "~/shared/navigation";

import type { MapActions } from "./map-types";
import { ZOOM_STEP } from "./viewport";
const PAN_STEP = 140;
const CLICK_SLOP = 5;
interface Options {
  search: RefObject<HTMLInputElement | null>;
  canvas: RefObject<HTMLCanvasElement | null>;

  size: RefObject<{ width: number; height: number }>;
  actions: MapActions;
  destination: ReturnType<typeof Navigation.useNav.getState>["destination"];
  onClose(): void;
}
/** Translate the arrow direction into a signed distance in canvas pixels. */
function panDistance(key: string) {
  return key === "ArrowLeft" || key === "ArrowUp" ? -PAN_STEP : PAN_STEP;
}

/** Let text fields and focused buttons keep their native keyboard actions. */
function handleKey(options: Options, event: KeyboardEvent, crosshair: RefObject<boolean>) {
  const { search, canvas, actions, destination, onClose } = options;
  if (event.target === search.current) return;
  const onCanvas = event.target === canvas.current;
  switch (event.key) {
    case "ArrowLeft":
    case "ArrowRight":
      actions.pan(panDistance(event.key), 0, false);
      break;
    case "ArrowUp":
    case "ArrowDown":
      actions.pan(0, panDistance(event.key), false);
      break;
    case "+":
    case "=":
      actions.zoom(ZOOM_STEP, false);
      break;
    case "-":
      actions.zoom(1 / ZOOM_STEP, false);
      break;
    case "0":
      actions.centre();
      break;
    case "Enter":
      // Buttons keep their own Enter.
      if (!onCanvas || event.repeat) return;
      actions.press();
      break;
    case "/":
    case "t":
    case "T":
      search.current!.select();
      break;
    case "g":
    case "G":
      if (destination) Navigation.stopRoute();
      break;
    case "m":
    case "M":
      if (!event.repeat) onClose();
      break;
    default:
      return;
  }
  if (onCanvas) crosshair.current = true;
  event.preventDefault();
}
/** Connects keyboard and pointer input to map actions. */
export function useMapControls(options: Options) {
  const drag = useRef({ x: 0, y: 0, moved: 0 });
  const crosshair = useRef(false);
  const { size, actions } = options;
  const onKeyDown = (event: KeyboardEvent) => handleKey(options, event, crosshair);
  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current.x = event.clientX;
    drag.current.y = event.clientY;
    drag.current.moved = 0;
    crosshair.current = false;
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { x, y, moved } = drag.current;
    const right = event.clientX - x;
    const down = event.clientY - y;
    actions.pan(-right, -down, true);
    drag.current.x = event.clientX;
    drag.current.y = event.clientY;
    drag.current.moved = moved + Math.hypot(right, down);
  };
  const onClick = ({ nativeEvent: { offsetX, offsetY } }: MouseEvent<HTMLCanvasElement>) => {
    if (drag.current.moved > CLICK_SLOP) return;
    actions.pick(offsetX - size.current.width / 2, offsetY - size.current.height / 2);
  };

  return { crosshair, onKeyDown, onPointerDown, onPointerMove, onClick };
}
