import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";

import { type Placed, useGame, whereabouts } from "@arraona/shared";
import { formatLength } from "~/entities/event";
import * as CityMap from "~/entities/map";
import { ATTRIBUTION, Dialog, usePointerRelease, usePadMap, usePadPress } from "~/features/game-controls";
import { themeAt } from "~/shared/map-theme";
import * as Navigation from "~/shared/navigation";
import { useRace } from "~/shared/network";
import { useCells } from "~/shared/world";

import { useMapCanvas } from "../canvas/map-canvas";
import { useMapActions } from "../controls/map-actions";
import { useMapControls } from "../controls/map-controls";
import { routeBounds } from "../controls/route-bounds";
import { MAX_SCALE, clamp } from "../controls/viewport";
import { MapTools, MapLegend } from "../panels/map-chrome";
import { MapPanels } from "../panels/map-panels";
import { AddressSearch, type Preview } from "./address-search";
import { boundsOf } from "./bounds";

/** Closest enough to tell one door from the next, pixels per metre. */
const DOOR_SCALE = 4;
/** Where the map opens, pixels per metre. */
const OPEN_SCALE = 2.4;
/** Share of the screen that a whole route may take, clear of the panels. */
const ROUTE_SHARE = { width: 0.72, height: 0.46 };

export type { MapActions } from "../controls/map-types";
import type { Picked } from "../controls/map-types";

interface FullMapProps {
  route: CityMap.Route | null;
  /** Opens ready to type an address. */
  searching: boolean;
  onClose: () => void;
}

/** Clamped to a stretch shortened by `inset` at both ends, or to its middle when nothing is left of it. */
const within = (value: number, min: number, max: number, inset: number) =>
  max - min > 2 * inset ? clamp(value, min + inset, max - inset) : (min + max) / 2;

export function FullMap({ route, searching, onClose }: FullMapProps) {
  const streetName = useGame((state) => state.streetName);
  const status = useRace((state) => state.status);
  const known = useCells((state) => state.known);
  const events = useCells((state) => state.events);
  const theme = useGame((state) => themeAt(state.timeOfDay));
  const [picked, setPicked] = useState<Picked | null>(null);
  const [focused, setFocused] = useState(false);
  const way = Navigation.useNav((state) => state.preview);
  const destination = Navigation.useNav((state) => state.destination);
  const canvas = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const rulerText = useRef<HTMLSpanElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const preview = useRef<Preview | null>(null);
  /** The middle of the canvas is marked while the map is moved without a pointer. */

  /** The view has moved since the last pick. */
  const strayed = useRef(false);
  const view = useRef<CityMap.View>({ x: 0, z: 0, scale: 0 });
  const target = useRef<CityMap.View>({ x: 0, z: 0, scale: 0 });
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

  const showWay = (to: Navigation.Destination) => {
    strayed.current = false;
    Navigation.previewRoute(to);
  };

  const jump = ({ x, z, heading }: Placed) => {
    useGame.setState({ jump: { x, z, heading } });
    onClose();
  };

  const { actions, clearPick } = useMapActions({
    view,
    target,
    strayed,
    preview,
    events,
    picked,
    setPicked,
    route,
    way,
    placed,
    fit,
    aim,
    centre,
    showWay,
    jump,
    onClose,
  });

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
    Navigation.stopRoute();
    return true;
  });

  useEffect(() => {
    Navigation.prepareRoutes();
    return () => Navigation.previewRoute(null);
  }, []);

  const shownPlan = way?.plan;
  const fitPreview = useEffectEvent(() => {
    if (!shownPlan || !placed()) return;
    const { minX, minZ, maxX, maxZ } = routeBounds(shownPlan.line);
    const { width, height } = size.current;
    const scale = Math.min(
      (width * ROUTE_SHARE.width) / Math.max(1, maxX - minX),
      (height * ROUTE_SHARE.height) / Math.max(1, maxZ - minZ),
      DOOR_SCALE,
    );
    // A little above the middle: the panel below is the taller one.
    aim((minX + maxX) / 2, (minZ + maxZ) / 2 + (0.06 * height) / scale, scale, false);
    // The view moves only when there is another way to look at.
  });
  useEffect(() => fitPreview(), [shownPlan]);

  /** One step back: the pin first, then the search box, then the map itself. */
  const dismiss = () => {
    if (way) Navigation.previewRoute(null);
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
    Navigation.previewRoute(null);
    const scale = Math.max(DOOR_SCALE, target.current.scale);
    // Below the middle, clear of the suggestions.
    aim(place.x, place.z - (size.current.height * 0.12) / scale, scale, false);
  };

  const { crosshair, onKeyDown, onPointerDown, onPointerMove, onClick } = useMapControls({
    search,
    canvas,
    size,
    actions,
    destination,
    onClose,
  });

  useMapCanvas({
    canvas,
    overlay,
    ruler,
    rulerText,
    view,
    target,
    size,
    bounds,
    actions,
    centre,
    aim,
    route,
    events,
    theme,
    preview,
    crosshair,
  });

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
      <MapTools actions={actions} picked={!!picked || !!way} />
      <MapPanels way={way} destination={destination} picked={picked} route={route} actions={actions} />
      <MapLegend route={route} ruler={ruler} rulerText={rulerText} />
      <p className="attribution map-attribution">{ATTRIBUTION}</p>
    </Dialog>
  );
}
