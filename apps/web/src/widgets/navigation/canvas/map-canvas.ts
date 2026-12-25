import type { RefObject } from "react";
import { useEffectEvent, useLayoutEffect } from "react";

import { whereabouts, type DrivingEvent } from "@arraona/shared";
import * as CityMap from "~/entities/map";
import { onFrame } from "~/features/game-controls";
import { themeAt } from "~/shared/map-theme";
import * as Navigation from "~/shared/navigation";

import type { MapActions } from "../controls/map-types";
import type { Preview } from "../ui/address-search";
import type { boundsOf } from "../ui/bounds";
import { drawOverlay } from "./overlay";
const RULER_METRES = [10, 20, 50, 100, 200, 500, 1000, 2000];
const NAMES_SHRINK = 0.8;
interface CanvasOptions {
  view: RefObject<CityMap.View>;
  preview: RefObject<Preview | null>;
  crosshair: RefObject<boolean>;
  route: CityMap.Route | null;
  events: readonly DrivingEvent[];
  theme: ReturnType<typeof themeAt>;
  canvas: RefObject<HTMLCanvasElement | null>;
  overlay: RefObject<HTMLCanvasElement | null>;
  ruler: RefObject<HTMLDivElement | null>;
  rulerText: RefObject<HTMLSpanElement | null>;
  target: RefObject<CityMap.View>;
  size: RefObject<{ width: number; height: number }>;
  bounds: ReturnType<typeof boundsOf>;
  actions: MapActions;
  centre(snap: boolean): void;
  aim(x: number, z: number, scale: number, snap: boolean): void;
}
/** Draw the current route or preview and bridge gaps to the destination. */
function paintNavigation(ctx: CanvasRenderingContext2D, scale: number, width: number) {
  const { preview: looking, plan } = Navigation.useNav.getState();
  const shown = looking?.plan ?? plan;
  if (!shown) return;
  const { line, before, after, length } = shown;
  const { x, z } = (looking?.to ?? Navigation.useNav.getState().destination!).pin;
  const end = line.length - 2;
  if (after > 6) CityMap.strokeGap(ctx, line[end]!, line[end + 1]!, x, z, scale, 0.6 * width);
  if (looking?.plan) {
    const [meX, , meZ] = whereabouts();
    if (before > 6) CityMap.strokeGap(ctx, meX, meZ, line[0]!, line[1]!, scale, 0.6 * width);
    CityMap.strokePlan(ctx, shown, scale, width);
  } else if (Navigation.live.along < length)
    CityMap.strokePlan(ctx, shown, scale, width, Navigation.live.along, Navigation.live.point);
}

/** Maintains the map canvases and their animation lifecycle. */
export function useMapCanvas(options: CanvasOptions) {
  const { route, events, bounds, theme } = options;
  const mount = useEffectEvent(() => mountCanvas(options));
  useLayoutEffect(() => mount(), [route, events, bounds, theme]);
}
/** Keep tile subscriptions and canvas resources alive until the displayed map changes. */
function mountCanvas({
  canvas,
  overlay,
  ruler,
  rulerText,
  view,
  target,
  size,
  actions,
  centre,
  aim,
  route,
  events,
  theme,
  preview,
  crosshair,
}: CanvasOptions) {
  const element = canvas.current!;
  const ctx = element.getContext("2d", { alpha: false })!;
  const top = overlay.current!;
  const topCtx = top.getContext("2d")!;
  const marks = CityMap.buildMarks();
  const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
  const fontPx = 0.86 * remPx;
  let dpr = 1;
  let dirty = true;
  let names: CityMap.Names | null = null;
  let mounted = true;
  let namesScale = 1;
  let namesOf = "";
  let asking = false;
  let last = performance.now();
  let rulerWidth = -1;
  let rulerMetres = -1;

  const observer = new ResizeObserver(() => {
    dpr = Math.min(2, window.devicePixelRatio);
    size.current.width = element.clientWidth;
    size.current.height = element.clientHeight;
    element.width = top.width = Math.round(size.current.width * dpr);
    element.height = top.height = Math.round(size.current.height * dpr);
    if (view.current.scale === 0) centre(true);
    else aim(target.current.x, target.current.z, target.current.scale, true);
    dirty = true;
  });
  observer.observe(element);

  const onWheel = (event: WheelEvent) => {
    event.preventDefault();
    const right = event.offsetX - size.current.width / 2;
    const down = event.offsetY - size.current.height / 2;
    // Pinch gestures arrive as small ctrl+wheel deltas.
    actions.zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.012 : 0.0022)), true, right, down);
  };
  element.addEventListener("wheel", onWheel, { passive: false });

  const paintRoute = (scale: number) => {
    const width = 0.5 * remPx * dpr;
    if (route) CityMap.strokeRoute(ctx, route, scale, width);
    paintNavigation(ctx, scale, width);
  };
  const drawn: CityMap.View = { x: 0, z: 0, scale: 0 };

  /** Asks for the names of where the view is heading, so that they are ready when a zoom comes to rest. */
  const refreshNames = () => {
    if (asking) return;
    const { x, z, scale } = target.current;
    const reachX = size.current.width / 2 / scale;
    const reachZ = size.current.height / 2 / scale;
    const ids = CityMap.cellsIn(x - reachX, z - reachZ, x + reachX, z + reachZ);
    const key = `${scale * dpr} ${ids.join(" ")}`;
    if (key === namesOf) return;
    namesOf = key;
    asking = true;
    CityMap.requestNames({
      cells: ids,
      theme: theme.id,
      scale: scale * dpr,
      fontPx: fontPx * dpr,
      route: route?.points ?? null,
      buildings: true,
    })
      .then(
        (placed) => {
          names?.image.close();
          names = placed;
          // Closed in the meantime.
          if (!mounted) placed.image.close();
          namesScale = scale;
        },
        // Kept as they were until the view changes again.
        () => {},
      )
      .finally(() => {
        asking = false;
        dirty = true;
      });
  };

  const draw = () => {
    const { x, z, scale } = view.current;
    refreshNames();
    CityMap.drawPlan(ctx, theme, view.current, dpr, paintRoute);
    // Names set for a closer look would pile up by the thousand while the view moves away.
    if (names && scale > namesScale * NAMES_SHRINK) {
      const { width, height } = element;
      const s = scale * dpr;
      CityMap.drawNames(ctx, names, x, z, 0, s, width / 2, height / 2, Math.hypot(width, height) / 2 / s);
    }
    const metres = RULER_METRES.find((length) => length * scale >= 90) ?? RULER_METRES.at(-1)!;
    const width = metres * scale;
    if (width !== rulerWidth) {
      rulerWidth = width;
      ruler.current!.style.width = `${width}px`;
    }
    if (metres !== rulerMetres) {
      rulerMetres = metres;
      rulerText.current!.textContent = metres < 1000 ? `${metres} m` : `${metres / 1000} km`;
    }
  };

  const markers = {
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
    dpr: () => dpr,
  };

  const stopTiles = CityMap.onTile(() => {
    dirty = true;
  });
  const stopWay = Navigation.useNav.subscribe(() => {
    dirty = true;
  });
  const stop = onFrame((now) => {
    const current = view.current;
    if (current.scale === 0) return;
    const goal = target.current;
    const ease = 1 - Math.exp(-Math.min(0.1, (now - last) / 1000) * 14);
    last = now;
    current.x += (goal.x - current.x) * ease;
    current.z += (goal.z - current.z) * ease;
    current.scale += (goal.scale - current.scale) * ease;
    if (Math.abs(goal.scale - current.scale) < goal.scale * 0.001) current.scale = goal.scale;
    if (Math.hypot(goal.x - current.x, goal.z - current.z) * current.scale < 0.3) {
      current.x = goal.x;
      current.z = goal.z;
    }
    if (dirty || current.x !== drawn.x || current.z !== drawn.z || current.scale !== drawn.scale) {
      dirty = false;
      Object.assign(drawn, current);
      draw();
    }
    drawOverlay(markers);
  });

  return () => {
    mounted = false;
    names?.image.close();
    stop();
    stopTiles();
    stopWay();
    observer.disconnect();
    element.removeEventListener("wheel", onWheel);
  };
}
