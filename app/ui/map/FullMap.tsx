import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { cellAt, type CellId, cellCentre, type DrivingEvent, HALF, type Placed } from "../../game/contracts";
import { useRace } from "../../game/multiplayer/client";
import { drawOnline } from "./onlineMap";
import { prepareRoutes, previewRoute, startRoute, stopRoute } from "../../game/nav/guide";
import { live } from "../../game/nav/live";
import { type Destination, useNav } from "../../game/nav/store";
import { runtime, useGame, whereabouts } from "../../game/state";
import { cells, useCells } from "../../game/world/cells";
import { AddressSearch, type Preview } from "./AddressSearch";
import type { Parking } from "./addresses";
import { mapFont, type View } from "./cityMap";
import { ATTRIBUTION } from "../Credits";
import { Dialog, usePointerRelease } from "../Dialog";
import { formatClock, formatLength, formatMinutes, leaveEvent, startEvent } from "../events";
import { onFrame } from "../frame";
import { ask, cellsIn, cellsNear, drawPlan, onTile } from "./mapClient";
import { drawNames, type Names, requestNames } from "./mapNames";
import { PARKED, PIN, ROUTE, themeAt } from "./mapTheme";
import { buildMarks, carHeading, drawMark, drawPlayer, drawTraffic, type Route, strokeRoute } from "../marks";
import { Prompt } from "../pad/PadGlyph";
import { usePad, usePadMap, usePadPress } from "../pad/pad";
import { strokeGap, strokePlan } from "./routeLine";

const MAX_SCALE = 14;
const PAN_STEP = 140;
const ZOOM_STEP = 1.5;
/** Closest enough to tell one door from the next, pixels per metre. */
const DOOR_SCALE = 4;
/** Where the map opens, pixels per metre. */
const OPEN_SCALE = 2.4;
const RULER_METRES = [10, 20, 50, 100, 200, 500, 1000, 2000];
/** A pointer that moves less than this between down and up was a click, pixels. */
const CLICK_SLOP = 5;
/** From here on the events carry their name, pixels per metre. */
const EVENT_NAMES = 1.2;
/** Names are left out below this share of the scale they were set for. */
const NAMES_SHRINK = 0.8;
/** How close to an event's button counts as on it, pixels. */
const EVENT_REACH = 18;
/** Share of the screen that a whole route may take, clear of the panels. */
const ROUTE_SHARE = { width: 0.72, height: 0.46 };
const CROSS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;

/** What the player pointed at on the map itself. */
type Picked =
  | { kind: "event"; event: DrivingEvent }
  | { kind: "place"; door: { x: number; z: number }; parking: Parking | null };

/** Everything the map can do. The mouse, the keys and any other control go through here; distances in pixels. */
export interface MapActions {
  /** Moves the view. `snap` leaves out the glide, for movement that is already continuous. */
  pan(right: number, down: number, snap: boolean): void;
  /** Around a point of the canvas, from its middle. */
  zoom(factor: number, snap: boolean, right?: number, down?: number): void;
  /** Takes what lies at a point of the canvas, from its middle: an event or a street. */
  pick(right?: number, down?: number): void;
  /** Does what the panel offers first: starts the event, shows the way or sets off. */
  accept(): void;
  /** What it offers second: appears there at once, or shows the way to the start of the event. */
  other(): void;
  /** For controls without a pointer: picks what is in the middle, and once picked takes it. */
  press(): void;
  centre(): void;
  close(): void;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface FullMapProps {
  route: Route | null;
  /** Opens ready to type an address. */
  searching: boolean;
  onClose: () => void;
}

/** Clamped to a stretch shortened by `inset` at both ends, or to its middle when nothing is left of it. */
const within = (value: number, min: number, max: number, inset: number) =>
  max - min > 2 * inset ? clamp(value, min + inset, max - inset) : (min + max) / 2;

/** Outer limits of the cells that exist. */
function boundsOf(known: readonly CellId[]) {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const id of known) {
    const { x, z } = cellCentre(id);
    minX = Math.min(minX, x - HALF);
    minZ = Math.min(minZ, z - HALF);
    maxX = Math.max(maxX, x + HALF);
    maxZ = Math.max(maxZ, z + HALF);
  }
  return { minX, minZ, maxX, maxZ };
}

export function FullMap({ route, searching, onClose }: FullMapProps) {
  const streetName = useGame((state) => state.streetName);
  const status = useRace((state) => state.status);
  const known = useCells((state) => state.known);
  const events = useCells((state) => state.events);
  const theme = useGame((state) => themeAt(state.timeOfDay));
  const [picked, setPicked] = useState<Picked | null>(null);
  const [focused, setFocused] = useState(false);
  const way = useNav((state) => state.preview);
  const destination = useNav((state) => state.destination);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const rulerText = useRef<HTMLSpanElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const preview = useRef<Preview | null>(null);
  const picks = useRef(0);
  /** The middle of the canvas is marked while the map is moved without a pointer. */
  const crosshair = useRef(false);
  /** The view has moved since the last pick. */
  const strayed = useRef(false);
  const drag = useRef({ x: 0, y: 0, moved: 0 });
  const view = useRef<View>({ x: 0, z: 0, scale: 0 });
  const target = useRef<View>({ x: 0, z: 0, scale: 0 });
  /** Of the canvas, in CSS pixels. */
  const size = useRef({ width: 0, height: 0 });
  const bounds = useMemo(() => boundsOf(known), [known]);
  usePointerRelease();

  /** Scale at which the whole map fits. */
  const fit = () =>
    Math.min(size.current.width / (bounds.maxX - bounds.minX), size.current.height / (bounds.maxZ - bounds.minZ)) *
    0.94;

  const aim = (x: number, z: number, scale: number, snap: boolean) => {
    const goal = target.current;
    const whole = fit();
    goal.scale = clamp(scale, whole, MAX_SCALE);
    // Up close the middle reaches every corner; from afar the map settles in the middle of the screen.
    const settled = clamp((2 * whole) / goal.scale - 1, 0, 1);
    goal.x = within(x, bounds.minX, bounds.maxX, (settled * size.current.width) / 2 / goal.scale);
    goal.z = within(z, bounds.minZ, bounds.maxZ, (settled * size.current.height) / 2 / goal.scale);
    if (snap || window.matchMedia("(prefers-reduced-motion: reduce)").matches) Object.assign(view.current, goal);
  };

  /** Until the canvas has a size there is no view to move, and moving it would keep it from opening on the player. */
  const placed = () => view.current.scale > 0;

  const centre = (snap: boolean) => {
    const [x, , z] = whereabouts();
    aim(x, z, Math.max(OPEN_SCALE, fit()), snap);
  };

  const showWay = (to: Destination) => {
    strayed.current = false;
    previewRoute(to);
  };

  const jump = ({ x, z, heading }: Placed) => {
    useGame.setState({ jump: { x, z, heading } });
    onClose();
  };

  const clearPick = () => {
    picks.current++;
    setPicked(null);
  };

  const actions: MapActions = {
    pan(right, down, snap) {
      if (!placed()) return;
      strayed.current = true;
      const { x, z, scale } = snap ? view.current : target.current;
      aim(x + right / scale, z + down / scale, snap ? scale : target.current.scale, snap);
    },
    zoom(factor, snap, right = 0, down = 0) {
      if (!placed()) return;
      const { x, z, scale } = snap ? view.current : target.current;
      const next = clamp(scale * factor, fit(), MAX_SCALE);
      aim(x + right / scale - right / next, z + down / scale - down / next, next, snap);
    },
    pick(right = 0, down = 0) {
      const { x: viewX, z: viewZ, scale } = view.current;
      const x = viewX + right / scale;
      const z = viewZ + down / scale;
      const pick = ++picks.current;
      strayed.current = false;
      preview.current = null;
      setPicked(null);
      previewRoute(null);
      if (!route) {
        const event = events
          .map((event) => ({ event, distance: Math.hypot(event.start.x - x, event.start.z - z) * scale }))
          .filter(({ distance }) => distance < EVENT_REACH)
          .sort((a, b) => a.distance - b.distance)[0]?.event;
        if (event) {
          setPicked({ kind: "event", event });
          return;
        }
      }
      if (!cells.exists(cellAt(x, z))) return;
      preview.current = { x, z, parking: null };
      ask("park", { cells: cellsNear(x, z), x, z, street: "" }).then(
        (parking) => {
          if (pick !== picks.current) return;
          preview.current = { x, z, parking };
          setPicked({ kind: "place", door: { x, z }, parking });
        },
        () => {
          if (pick === picks.current) preview.current = null;
        },
      );
    },
    accept() {
      if (way) {
        if (!way.plan) return;
        if (route) leaveEvent();
        startRoute(way.to);
        onClose();
      } else if (picked?.kind === "event") {
        startEvent(picked.event.id);
        onClose();
      } else if (picked?.parking) {
        const { door, parking } = picked;
        showWay({ name: parking.street || "el punto elegido", goal: parking, pin: door });
      }
    },
    other() {
      if (way) jump(way.to.goal);
      else if (picked?.kind === "event") {
        const { name, start } = picked.event;
        showWay({ name, goal: start, pin: start });
      } else if (picked?.parking) jump(picked.parking);
    },
    press() {
      if ((picked || way) && !strayed.current) actions.accept();
      else actions.pick();
    },
    centre() {
      strayed.current = true;
      centre(false);
    },
    close: onClose,
  };

  usePadMap(focused, {
    move(right, down, zoom) {
      actions.pan(right, down, true);
      if (zoom !== 1) actions.zoom(zoom, true);
    },
    pick: actions.press,
    centre: picked || way ? actions.other : actions.centre,
    search: () => search.current!.focus(),
  });
  usePadPress((button) => {
    if (button !== "l1" || !focused || !destination) return false;
    stopRoute();
    return true;
  });

  useEffect(() => {
    prepareRoutes();
    return () => previewRoute(null);
  }, []);

  const shownPlan = way?.plan;
  useEffect(() => {
    if (!shownPlan || !placed()) return;
    let [minX, minZ, maxX, maxZ] = [Infinity, Infinity, -Infinity, -Infinity];
    const { line } = shownPlan;
    for (let i = 0; i < line.length; i += 2) {
      minX = Math.min(minX, line[i]!);
      maxX = Math.max(maxX, line[i]!);
      minZ = Math.min(minZ, line[i + 1]!);
      maxZ = Math.max(maxZ, line[i + 1]!);
    }
    const { width, height } = size.current;
    const scale = Math.min(
      (width * ROUTE_SHARE.width) / Math.max(1, maxX - minX),
      (height * ROUTE_SHARE.height) / Math.max(1, maxZ - minZ),
      DOOR_SCALE,
    );
    // A little above the middle: the panel below is the taller one.
    aim((minX + maxX) / 2, (minZ + maxZ) / 2 + (0.06 * height) / scale, scale, false);
    // The view moves only when there is another way to look at.
  }, [shownPlan]);

  /** One step back: the pin first, then the search box, then the map itself. */
  const dismiss = () => {
    if (way) previewRoute(null);
    else if (picked) {
      preview.current = null;
      clearPick();
    } else if (searching || document.activeElement !== search.current) {
      onClose();
      return;
    }
    canvas.current!.focus();
  };

  const showPreview = (place: Preview | null) => {
    clearPick();
    preview.current = place;
    if (!place) return;
    previewRoute(null);
    const scale = Math.max(DOOR_SCALE, target.current.scale);
    // Below the middle, clear of the suggestions.
    aim(place.x, place.z - (size.current.height * 0.12) / scale, scale, false);
  };

  // As a layout effect it stops together with the elements: a later frame would find them gone.
  useLayoutEffect(() => {
    const element = canvas.current!;
    const ctx = element.getContext("2d", { alpha: false })!;
    const top = overlay.current!;
    const topCtx = top.getContext("2d")!;
    const marks = buildMarks();
    const remPx = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const fontPx = 0.86 * remPx;
    let dpr = 1;
    let dirty = true;
    let names: Names | null = null;
    let mounted = true;
    let namesScale = 1;
    let namesOf = "";
    let asking = false;
    let last = performance.now();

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
      if (route) strokeRoute(ctx, route, scale, width);
      const { preview: looking, plan } = useNav.getState();
      const shown = looking?.plan ?? plan;
      if (!shown) return;
      const { line, before, after, length } = shown;
      const { x, z } = (looking?.to ?? useNav.getState().destination!).pin;
      const end = line.length - 2;
      if (after > 6) strokeGap(ctx, line[end]!, line[end + 1]!, x, z, scale, 0.6 * width);
      if (looking?.plan) {
        const [meX, , meZ] = whereabouts();
        if (before > 6) strokeGap(ctx, meX, meZ, line[0]!, line[1]!, scale, 0.6 * width);
        strokePlan(ctx, shown, scale, width);
      } else if (live.along < length) strokePlan(ctx, shown, scale, width, live.along, live.point);
    };
    const drawn: View = { x: 0, z: 0, scale: 0 };

    /** Asks for the names of where the view is heading, so that they are ready when a zoom comes to rest. */
    const refreshNames = () => {
      if (asking) return;
      const { x, z, scale } = target.current;
      const reachX = size.current.width / 2 / scale;
      const reachZ = size.current.height / 2 / scale;
      const ids = cellsIn(x - reachX, z - reachZ, x + reachX, z + reachZ);
      const key = `${scale * dpr} ${ids.join(" ")}`;
      if (key === namesOf) return;
      namesOf = key;
      asking = true;
      requestNames({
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
      drawPlan(ctx, theme, view.current, dpr, paintRoute);
      // Names set for a closer look would pile up by the thousand while the view moves away.
      if (names && scale > namesScale * NAMES_SHRINK) {
        const { width, height } = element;
        const s = scale * dpr;
        drawNames(ctx, names, x, z, 0, s, width / 2, height / 2, Math.hypot(width, height) / 2 / s);
      }
      const metres = RULER_METRES.find((length) => length * scale >= 90) ?? RULER_METRES.at(-1)!;
      ruler.current!.style.width = `${metres * scale}px`;
      rulerText.current!.textContent = metres < 1000 ? `${metres} m` : `${metres / 1000} km`;
    };

    /** Whatever moves, on its own canvas so that the plan is only redrawn when the view changes. */
    const drawTop = () => {
      const { x, z, scale } = view.current;
      const s = scale * dpr;
      const cx = top.width / 2;
      const cy = top.height / 2;
      const mark = (1.15 * remPx * dpr) / 16;
      topCtx.setTransform(1, 0, 0, 1, 0, 0);
      topCtx.clearRect(0, 0, top.width, top.height);
      drawTraffic(topCtx, theme, x, z, 0, s, cx, cy, 9 * mark);
      drawOnline(topCtx, marks, x, z, 0, s, cx, cy, mark, false);
      if (route) {
        const { checkpoints } = route.event;
        const { next } = runtime.run;
        topCtx.font = mapFont(11);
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
        topCtx.font = mapFont(0.86 * remPx * dpr);
        topCtx.textAlign = "center";
        topCtx.textBaseline = "top";
        topCtx.lineJoin = "round";
        topCtx.lineWidth = 0.32 * remPx * dpr;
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
        drawMark(topCtx, marks.car, left, down, -carHeading(), mark * 1.15, PARKED, "#fff");
        drawPlayer(topCtx, shape, cx + (position[0] - x) * s, cy + (position[2] - z) * s, -heading, mark);
      } else drawPlayer(topCtx, marks.arrow, left, down, -carHeading(), mark * 1.15);
      const { preview: looking, destination: bound } = useNav.getState();
      for (const to of [looking?.to, bound])
        if (to)
          drawMark(topCtx, marks.pin, cx + (to.pin.x - x) * s, cy + (to.pin.z - z) * s, 0, mark * 1.3, PIN, "#fff");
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
    };

    const stopTiles = onTile(() => {
      dirty = true;
    });
    const stopWay = useNav.subscribe(() => {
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
      drawTop();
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
    // The actions used here only touch refs and the bounds.
  }, [route, events, bounds, theme]);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target === search.current) return;
    const onCanvas = event.target === canvas.current;
    switch (event.key) {
      case "ArrowLeft":
        actions.pan(-PAN_STEP, 0, false);
        break;
      case "ArrowRight":
        actions.pan(PAN_STEP, 0, false);
        break;
      case "ArrowUp":
        actions.pan(0, -PAN_STEP, false);
        break;
      case "ArrowDown":
        actions.pan(0, PAN_STEP, false);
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
        if (destination) stopRoute();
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
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, moved: 0 };
    crosshair.current = false;
  };
  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const { x, y, moved } = drag.current;
    const right = event.clientX - x;
    const down = event.clientY - y;
    actions.pan(-right, -down, true);
    drag.current = { x: event.clientX, y: event.clientY, moved: moved + Math.hypot(right, down) };
  };
  const onClick = ({ nativeEvent: { offsetX, offsetY } }: MouseEvent<HTMLCanvasElement>) => {
    if (drag.current.moved > CLICK_SLOP) return;
    actions.pick(offsetX - size.current.width / 2, offsetY - size.current.height / 2);
  };

  return (
    <Dialog label="Mapa" className={`ui map ${theme.id}`} onClose={dismiss} onKeyDown={onKeyDown}>
      <canvas
        ref={canvas}
        tabIndex={0}
        data-autofocus={!searching || undefined}
        role="img"
        aria-label={`Mapa de Sabadell con el norte arriba. ${streetName ? `Estás en ${streetName}.` : ""} Flechas para moverte, más y menos para acercar o alejar, Intro para elegir lo que hay en el centro.`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onClick={onClick}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
      />
      <canvas ref={overlay} className="map-overlay" aria-hidden="true" />

      <header className="map-head swatch">
        <h2>{route ? route.event.name : status || "Sabadell"}</h2>
        {route && status && <p>{status}</p>}
        {(route || streetName) && (
          <p>{[streetName, route && formatLength(route.event.length)].filter(Boolean).join(" · ")}</p>
        )}
      </header>
      <AddressSearch
        input={search}
        autoFocus={searching}
        onPreview={showPreview}
        onRoute={(name, pin, goal) => {
          showWay({ name, goal, pin });
          canvas.current!.focus();
        }}
        onJump={jump}
      />
      <div className="map-tools swatch">
        <button type="button" className="button" aria-label="Acercar" onClick={() => actions.zoom(ZOOM_STEP, false)}>
          +
        </button>
        <button type="button" className="button" aria-label="Alejar" onClick={() => actions.zoom(1 / ZOOM_STEP, false)}>
          −
        </button>
        <button type="button" className="button" onClick={actions.centre}>
          Centrar <Prompt keys="0" pad={picked || way ? [] : "triangle"} />
        </button>
        <button type="button" className="button" onClick={actions.close}>
          Cerrar <Prompt keys="M" pad="circle" />
        </button>
      </div>
      {way ? (
        <div className="map-pick swatch" role="status">
          <p>
            <b>
              {way.plan
                ? `${formatMinutes(way.plan.seconds)} (${formatLength(way.plan.length)})`
                : way.failed
                  ? "Ninguna calle lleva allí"
                  : "Buscando el camino"}
            </b>
            <span>
              A {way.to.name}
              {way.plan?.via && `, por ${way.plan.via}`}.
              {way.plan && ` Llegas a las ${formatClock(useGame.getState().timeOfDay + way.plan.seconds / 3600)}.`}
              {route && " Abandonas la prueba."}
            </span>
          </p>
          {way.plan && (
            <button type="button" className="button button-main" onClick={actions.accept}>
              Empezar ruta <Prompt keys="Intro" pad="cross" />
            </button>
          )}
          <button type="button" className="button" onClick={actions.other}>
            Aparecer allí <Prompt pad="triangle" />
          </button>
        </div>
      ) : destination && !picked ? (
        <div className="map-pick swatch">
          <p>
            <b>Ruta a {destination.name}</b>
            <span>
              Quedan {formatLength(live.metresLeft)}, {formatMinutes(live.secondsLeft)}.
            </span>
          </p>
          <button type="button" className="button" onClick={stopRoute}>
            Quitar ruta <Prompt keys="G" pad="l1" />
          </button>
        </div>
      ) : null}
      {picked && !way && (
        <div className="map-pick swatch" role="status">
          <p>
            {picked.kind === "event" ? (
              <>
                <b>{picked.event.name}</b>
                <span>Prueba de {formatLength(picked.event.length * picked.event.laps)}</span>
              </>
            ) : picked.parking ? (
              <>
                <b>{picked.parking.street || "Calle sin nombre"}</b>
                <span>
                  Te deja a {Math.round(picked.parking.distance)} m del punto.{route && " Abandonas la prueba."}
                </span>
              </>
            ) : (
              <span>No hay ninguna calle con coches cerca.</span>
            )}
          </p>
          {(picked.kind === "event" || picked.parking) && (
            <>
              <button type="button" className="button button-main" onClick={actions.accept}>
                {picked.kind === "event" ? "Empezar" : "Cómo llegar"} <Prompt keys="Intro" pad="cross" />
              </button>
              <button type="button" className="button" onClick={actions.other}>
                {picked.kind === "event" ? "Cómo llegar" : "Aparecer allí"} <Prompt pad="triangle" />
              </button>
            </>
          )}
        </div>
      )}
      <div className="map-legend swatch">
        <div ref={ruler} className="ruler">
          <span ref={rulerText} />
        </div>
        <ul>
          {route ? <li className="key-route">Recorrido</li> : <li className="key-event">Prueba</li>}
          <li className="key-road">Calzada</li>
          <li className="key-avenue">Vía principal</li>
          <li className="key-pedestrian">Peatonal</li>
          <li className="key-green">Parque</li>
          <li className="key-water">Agua</li>
          <li className="key-landmark">Edificio destacado</li>
          <li className="key-traffic">Tráfico</li>
        </ul>
      </div>
      <p className="attribution map-attribution">{ATTRIBUTION}</p>
    </Dialog>
  );
}
