import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { drawOnline } from "./onlineMap";
import { inMenu } from "../../game/player/pad";
import { live } from "../../game/nav/live";
import { useNav } from "../../game/nav/store";
import { runtime, useGame, whereabouts } from "../../game/state";
import { useCells } from "../../game/world/cells";
import { useSprint } from "../../game/multiplayer/sprint";
import { mapFont } from "./cityMap";
import { useActiveEvent } from "../events";
import { FullMap } from "./FullMap";
import { onFrame } from "../frame";
import { cellsNear, drawTiles, levelFor, onTile } from "./mapClient";
import { drawNames, type Names, requestNames } from "./mapNames";
import { type MapTheme, PARKED, PIN, ROUTE, themeAt } from "./mapTheme";
import {
  buildMarks,
  buildRoute,
  carHeading,
  drawMark,
  drawPlayer,
  drawTraffic,
  type Marks,
  type Route,
  strokeRoute,
} from "../marks";
import { usePadPress } from "../pad/pad";
import { strokeGap, strokePlan } from "./routeLine";
import "../ui.css";

/** Scale in rem per metre: closer on foot, wider the faster you drive. */
const ZOOM_FOOT = 0.105;
const ZOOM_CAR = 0.082;
const ZOOM_FAST = 0.05;
const FAST = 30;
/** From the drone the map reaches as far as the eye, from here on, metres. */
const ZOOM_HIGH = 0.021;
const HIGH = 300;
/** Smaller than this the names would pile up, and coarser tiles are enough. */
const ZOOM_NAMES = 0.032;
/** Tiles are fetched this much before they come into view, metres. */
const AHEAD = 90;
/** Names are set for the cells this close, looked at again every so often, metres and ms. */
const NAMES_REACH = 350;
const NAMES_EVERY = 500;
/** Where the player sits, from the top: most of the map shows what is ahead, and more so on a route. */
const PLAYER_DOWN = 0.7;
const PLAYER_DOWN_GUIDED = 0.82;
/** The next turn is brought into view this long before it, seconds and at least metres, and kept this far up, rem. */
const TURN_AHEAD = 13;
const TURN_AHEAD_LEAST = 130;
const TURN_UP = 7;
const ZOOM_TURN = 0.115;
/** From here on the way between the street and the door is dotted, metres. */
const GAP_SHOWN = 6;

/** Wide enough for the next turn to be seen, and closer the nearer it is. */
function guidedZoom(zoom: number): number {
  const { distance } = live;
  if (distance > Math.max(TURN_AHEAD_LEAST, Math.abs(runtime.car.speed) * TURN_AHEAD)) return zoom;
  return clamp(TURN_UP / (distance + 12), ZOOM_NAMES * 1.05, ZOOM_TURN);
}

const rem = () => Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function drawMinimap(
  ctx: CanvasRenderingContext2D,
  theme: MapTheme,
  marks: Marks,
  names: Names | null,
  route: Route | null,
  zoom: number,
  down: number,
  dpr: number,
  remPx: number,
) {
  const { width, height } = ctx.canvas;
  const { mode } = runtime;
  const [px, , pz] = whereabouts();
  const heading = runtime.viewHeading;
  const scale = zoom * remPx * dpr;
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const cx = width / 2;
  const cy = height * down;
  const reach = Math.hypot(cx, cy) / scale;
  const mark = (remPx * dpr) / 16;

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = theme.outside;
  ctx.fillRect(0, 0, width, height);

  ctx.setTransform(cos * scale, sin * scale, -sin * scale, cos * scale, cx, cy);
  ctx.translate(-px, -pz);
  // One level for every zoom on the ground: changing speed must not ask for the city again.
  const seen = reach + AHEAD;
  const level = levelFor((zoom < ZOOM_NAMES ? ZOOM_NAMES : ZOOM_FOOT) * remPx * dpr);
  drawTiles(ctx, theme, level, px - seen, pz - seen, px + seen, pz + seen);
  if (route) strokeRoute(ctx, route, scale, 6.5 * mark);
  const { plan, destination, status } = useNav.getState();
  if (plan && destination) {
    const { line } = plan;
    const end = line.length - 2;
    if (plan.after > GAP_SHOWN)
      strokeGap(ctx, line[end]!, line[end + 1]!, destination.pin.x, destination.pin.z, scale, 5 * mark);
    if (live.approaching) strokeGap(ctx, px, pz, line[0]!, line[1]!, scale, 5 * mark);
    if (status === "driving") strokePlan(ctx, plan, scale, 8.5 * mark, live.along, live.point, 2 * reach);
  }

  if (names && zoom >= ZOOM_NAMES) drawNames(ctx, names, px, pz, heading, scale, cx, cy, reach);

  drawTraffic(ctx, theme, px, pz, heading, scale, cx, cy, 8 * mark);
  drawOnline(ctx, marks, px, pz, heading, scale, cx, cy, mark, true);

  // North, sliding along the rim.
  const half = 9 * mark;
  const inset = half + 5 * mark;
  const reachX = (sin > 0 ? width - cx : cx) - inset;
  const reachY = (cos > 0 ? cy : height - cy) - inset;
  const t = Math.min(reachX / Math.max(1e-6, Math.abs(sin)), reachY / Math.max(1e-6, Math.abs(cos)));
  ctx.setTransform(1, 0, 0, 1, cx + sin * t, cy - cos * t);
  ctx.beginPath();
  ctx.arc(0, 0, half, 0, 2 * Math.PI);
  ctx.fillStyle = theme.ink;
  ctx.fill();
  ctx.fillStyle = "#fff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("N", 0, mark);

  function drawPinned(shape: Path2D, x: number, z: number, angle: number, size: number, fill: string) {
    const inset = 9 * size + 4 * mark;
    const tall = shape === marks.pin ? 23 * size : inset;
    const left = clamp(cx + ((x - px) * cos - (z - pz) * sin) * scale, inset, width - inset);
    const top = clamp(cy + ((x - px) * sin + (z - pz) * cos) * scale, tall, height - inset);
    drawMark(ctx, shape, left, top, angle, size, fill, "#fff");
  }

  if (route) {
    const { checkpoints } = route.event;
    const { next } = runtime.run;
    const checkpoint = checkpoints[next];
    if (checkpoint) drawPinned(marks.button, checkpoint.x, checkpoint.z, 0, mark * 1.1, ROUTE);
  }
  if (destination) drawPinned(marks.pin, destination.pin.x, destination.pin.z, 0, mark, PIN);
  if (mode !== "car") {
    drawPinned(
      marks.car,
      runtime.car.position[0],
      runtime.car.position[2],
      heading - carHeading(),
      mark * 1.15,
      PARKED,
    );
    if (mode === "fly") drawPlayer(ctx, marks.drone, cx, cy, 0, mark);
    else drawPlayer(ctx, marks.arrow, cx, cy, heading - runtime.person.heading, mark);
  } else drawPlayer(ctx, marks.arrow, cx, cy, heading - carHeading(), mark * 1.25);
}

export function Minimap() {
  const playing = useGame((state) => state.phase === "playing");
  const loading = useCells((state) => state.loading.length > 0);
  const theme = useGame((state) => themeAt(state.timeOfDay));
  const sprint = useSprint((state) => state.course);
  const course = useCells((state) => (sprint ? (state.events.find((e) => e.id === sprint) ?? null) : null));
  const event = useActiveEvent() ?? course;
  const route = useMemo(() => event && buildRoute(event), [event]);
  const [open, setOpen] = useState<"map" | "search" | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const shownRoute = useRef<Route | null>(null);
  const shownTheme = useRef(theme);

  useEffect(() => {
    shownRoute.current = route;
    shownTheme.current = theme;
  }, [route, theme]);

  useEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext("2d", { alpha: false })!;
    const marks = buildMarks();
    let dpr = 0;
    let remPx = 0;
    let zoom = ZOOM_CAR;
    let down = PLAYER_DOWN;
    let last = 0;
    let mounted = true;

    let names: Names | null = null;
    let namesOf = "";
    let namedRoute: Route | null = null;
    let namesAt = -Infinity;
    /** Asks for the names again when the cells around, the event or the size have changed. */
    const refreshNames = (now: number) => {
      if (now - namesAt < NAMES_EVERY) return;
      namesAt = now;
      const position = whereabouts();
      const cells = cellsNear(position[0], position[2], NAMES_REACH);
      const themeId = shownTheme.current.id;
      const wanted = `${themeId} ${cells.join(" ")} ${remPx * dpr}`;
      const wantedRoute = shownRoute.current;
      if (cells.length === 0 || (wanted === namesOf && wantedRoute === namedRoute)) return;
      namesOf = wanted;
      namedRoute = wantedRoute;
      requestNames({
        cells,
        theme: themeId,
        // Spaced for a brisk pace: at full speed they nearly touch, on foot they are sparse.
        scale: 1.2 * ZOOM_FAST * remPx * dpr,
        fontPx: 0.74 * remPx * dpr,
        route: wantedRoute?.points ?? null,
        buildings: false,
      }).then(
        (sheet) => {
          if (!mounted || wanted !== namesOf || wantedRoute !== namedRoute) {
            sheet.image.close();
            return;
          }
          names?.image.close();
          names = sheet;
        },
        () => {
          namesOf = "";
        },
      );
    };

    const draw = () => drawMinimap(ctx, shownTheme.current, marks, names, shownRoute.current, zoom, down, dpr, remPx);
    const resize = () => {
      const nextDpr = window.devicePixelRatio;
      const nextRemPx = rem();
      if (dpr === nextDpr && remPx === nextRemPx) return;
      dpr = nextDpr;
      remPx = nextRemPx;
      element.width = Math.round(17 * remPx * dpr);
      element.height = Math.round(11.5 * remPx * dpr);
      ctx.font = mapFont((12 * remPx * dpr) / 16);
      draw();
    };
    resize();
    window.addEventListener("resize", resize);
    // Behind the menu, each tile that arrives asks for the next ones, so the plan is whole when play starts.
    const stopTiles = onTile(() => {
      if (useGame.getState().phase === "menu") draw();
    });

    const stop = onFrame((now) => {
      const step = Math.min(0.1, (now - last) / 1000);
      last = now;
      refreshNames(now);
      if (useGame.getState().phase !== "playing") return;
      const { mode, car, drone } = runtime;
      const target =
        mode === "foot"
          ? ZOOM_FOOT
          : mode === "car"
            ? ZOOM_CAR + (ZOOM_FAST - ZOOM_CAR) * Math.min(1, Math.abs(car.speed) / FAST)
            : ZOOM_CAR * (ZOOM_HIGH / ZOOM_CAR) ** clamp(drone.height / HIGH, 0, 1);
      const guided = mode === "car" && useNav.getState().status === "driving";
      const ease = 1 - Math.exp(-2.5 * step);
      zoom += ((guided ? guidedZoom(target) : target) - zoom) * ease;
      down += ((guided ? PLAYER_DOWN_GUIDED : PLAYER_DOWN) - down) * ease;
      draw();
    });
    return () => {
      mounted = false;
      stop();
      stopTiles();
      window.removeEventListener("resize", resize);
      names?.image.close();
    };
  }, []);

  useEffect(() => {
    if (!playing) {
      setOpen(null);
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      const searching = event.code === "KeyT";
      if ((!searching && event.code !== "KeyM") || event.repeat || event.ctrlKey || event.metaKey) return;
      // Or the box, focused at once, would get the letter.
      event.preventDefault();
      setOpen(searching ? "search" : "map");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [playing]);

  usePadPress((button) => {
    if ((button !== "touchpad" && button !== "share") || inMenu()) return false;
    setOpen("map");
    return true;
  });

  const close = useCallback(() => setOpen(null), []);

  return (
    <>
      <div className={`ui minimap ${theme.id}`} hidden={!playing}>
        <canvas ref={canvas} role="img" aria-label="Plano de los alrededores. Pulsa M para abrir el mapa." />
        {loading && (
          <p className="minimap-loading" role="status">
            <svg viewBox="0 0 26 4" aria-hidden="true">
              <path d="M1 2h6M10 2h6M19 2h6" />
            </svg>
            Llegando calles
          </p>
        )}
      </div>
      {open && playing && <FullMap route={route} searching={open === "search"} onClose={close} />}
    </>
  );
}
