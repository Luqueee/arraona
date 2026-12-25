import type { RefObject } from "react";

import { runtime, type DrivingEvent } from "@arraona/shared";
import * as CityMap from "~/entities/map";
import { drawMark } from "~/entities/map";
import { usePad } from "~/features/game-controls";
import { themeAt } from "~/shared/map-theme";
import { PARKED, PIN, ROUTE } from "~/shared/map-theme";
import * as Navigation from "~/shared/navigation";

import type { Preview } from "../ui/address-search";
const EVENT_NAMES = 1.2;
const CROSS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
interface OverlayOptions {
  view: RefObject<CityMap.View>;
  preview: RefObject<Preview | null>;
  crosshair: RefObject<boolean>;
  route: CityMap.Route | null;
  events: readonly DrivingEvent[];
  theme: ReturnType<typeof themeAt>;
  top: HTMLCanvasElement;
  topCtx: CanvasRenderingContext2D;
  marks: ReturnType<typeof CityMap.buildMarks>;
  remPx: number;
  dpr(): number;
}
/** Paint dynamic markers in device pixels above the cached map. */
export function drawOverlay({
  top,
  topCtx,
  view,
  theme,
  route,
  events,
  preview,
  crosshair,
  marks,
  remPx,
  dpr,
}: OverlayOptions) {
  const dprValue = dpr();
  const { x, z, scale } = view.current;
  const s = scale * dprValue;
  const cx = top.width / 2;
  const cy = top.height / 2;
  const mark = (1.15 * remPx * dprValue) / 16;
  topCtx.setTransform(1, 0, 0, 1, 0, 0);
  topCtx.clearRect(0, 0, top.width, top.height);
  CityMap.drawTraffic(topCtx, theme, x, z, 0, s, cx, cy, 9 * mark);
  CityMap.drawOnline(topCtx, marks, x, z, 0, s, cx, cy, mark, false);
  if (route) {
    const { checkpoints } = route.event;
    const { next } = runtime.run;
    topCtx.font = CityMap.mapFont(11);
    topCtx.textAlign = "center";
    topCtx.textBaseline = "middle";
    for (let i = checkpoints.length - 1; i >= next; i--) {
      const { x: px, z: pz } = checkpoints[i]!;
      const left = cx + (px - x) * s;
      const down = cy + (pz - z) * s;
      if (i === next) drawMark(topCtx, marks.button, left, down, 0, mark * 1.35, ROUTE, "#fff");
      else {
        topCtx.setTransform(mark, 0, 0, mark, left, down);
        topCtx.beginPath();
        topCtx.arc(0, 0, 9, 0, 2 * Math.PI);
        topCtx.fillStyle = "#fff";
        topCtx.fill();
        topCtx.lineWidth = 2;
        topCtx.strokeStyle = ROUTE;
        topCtx.stroke();
        topCtx.fillStyle = ROUTE;
        topCtx.fillText(String(i + 1), 0, 0.5);
      }
    }
  } else {
    topCtx.font = CityMap.mapFont(0.86 * remPx * dprValue);
    topCtx.textAlign = "center";
    topCtx.textBaseline = "top";
    topCtx.lineJoin = "round";
    topCtx.lineWidth = 0.32 * remPx * dprValue;
    for (const { name, start } of events) {
      const left = cx + (start.x - x) * s;
      const down = cy + (start.z - z) * s;
      drawMark(topCtx, marks.button, left, down, 0, mark, ROUTE, "#fff");
      if (scale < EVENT_NAMES) continue;
      topCtx.setTransform(1, 0, 0, 1, left, down + 11 * mark);
      topCtx.strokeStyle = "#fff";
      topCtx.fillStyle = ROUTE;
      topCtx.strokeText(name, 0, 0);
      topCtx.fillText(name, 0, 0);
    }
  }
  const [carX, , carZ] = runtime.car.position;
  const left = cx + (carX - x) * s;
  const down = cy + (carZ - z) * s;
  if (runtime.mode !== "car") {
    const flying = runtime.mode === "fly";
    const { position, heading } = flying ? runtime.drone : runtime.person;
    const shape = flying ? marks.drone : marks.arrow;
    drawMark(topCtx, marks.car, left, down, -CityMap.carHeading(), mark * 1.15, PARKED, "#fff");
    CityMap.drawPlayer(topCtx, shape, cx + (position[0] - x) * s, cy + (position[2] - z) * s, -heading, mark);
  } else CityMap.drawPlayer(topCtx, marks.arrow, left, down, -CityMap.carHeading(), mark * 1.15);
  const { preview: looking, destination: bound } = Navigation.useNav.getState();
  for (const to of [looking?.to, bound])
    if (to) drawMark(topCtx, marks.pin, cx + (to.pin.x - x) * s, cy + (to.pin.z - z) * s, 0, mark * 1.3, PIN, "#fff");
  if (preview.current && !looking) {
    const { x: doorX, z: doorZ, parking } = preview.current;
    const doorLeft = cx + (doorX - x) * s;
    const doorDown = cy + (doorZ - z) * s;
    if (parking) {
      const carLeft = cx + (parking.x - x) * s;
      const carDown = cy + (parking.z - z) * s;
      topCtx.setTransform(1, 0, 0, 1, 0, 0);
      topCtx.beginPath();
      topCtx.moveTo(doorLeft, doorDown);
      topCtx.lineTo(carLeft, carDown);
      topCtx.strokeStyle = theme.text;
      topCtx.lineWidth = 2 * mark;
      topCtx.setLineDash([6 * mark, 4 * mark]);
      topCtx.stroke();
      topCtx.setLineDash([]);
      drawMark(topCtx, marks.car, carLeft, carDown, -parking.heading, mark * 1.15, PARKED, "#fff");
    }
    drawMark(topCtx, marks.pin, doorLeft, doorDown, 0, mark * 1.3, PIN, "#fff");
  }
  if (crosshair.current || usePad.getState().device === "pad") {
    drawCrosshair(topCtx, mark, cx, cy);
  }
}

/** Outline the centre reticle so it stays visible over light and dark tiles. */
function drawCrosshair(topCtx: CanvasRenderingContext2D, mark: number, cx: number, cy: number) {
  topCtx.setTransform(mark, 0, 0, mark, cx, cy);
  topCtx.beginPath();
  for (const [dx, dy] of CROSS) {
    topCtx.moveTo(dx * 5, dy * 5);
    topCtx.lineTo(dx * 15, dy * 15);
  }
  topCtx.lineCap = "round";
  topCtx.lineWidth = 6;
  topCtx.strokeStyle = "#fff";
  topCtx.stroke();
  topCtx.lineWidth = 2.5;
  topCtx.strokeStyle = "#1f2a33";
  topCtx.stroke();
}
