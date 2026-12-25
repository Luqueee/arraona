import { useRef } from "react";
import type { RefObject, Dispatch, SetStateAction } from "react";

import { cellAt, type DrivingEvent, type Placed } from "@arraona/shared";
import { leaveEvent, startEvent } from "~/entities/event";
import * as CityMap from "~/entities/map";
import * as Navigation from "~/shared/navigation";
import { cells } from "~/shared/world";

import type { Preview } from "../ui/address-search";
import type { MapActions, Picked } from "./map-types";
import { MAX_SCALE, clamp } from "./viewport";
const EVENT_REACH = 18;
interface Options {
  view: RefObject<CityMap.View>;
  target: RefObject<CityMap.View>;
  strayed: RefObject<boolean>;
  picks: RefObject<number>;
  preview: RefObject<Preview | null>;
  events: readonly DrivingEvent[];
  picked: Picked | null;
  setPicked: Dispatch<SetStateAction<Picked | null>>;
  route: CityMap.Route | null;
  way: ReturnType<typeof Navigation.useNav.getState>["preview"];
  placed(): boolean;
  fit(): number;
  aim(x: number, z: number, scale: number, snap: boolean): void;
  centre(snap: boolean): void;
  showWay(to: Navigation.Destination): void;
  jump(place: Placed): void;
  onClose(): void;
}
/** Ignore a parking reply once a newer point has been selected. */
function pickAt({ view, picks, strayed, preview, setPicked, route, events }: Options, right: number, down: number) {
  const { x: viewX, z: viewZ, scale } = view.current;
  const x = viewX + right / scale;
  const z = viewZ + down / scale;
  const pick = ++picks.current;
  strayed.current = false;
  preview.current = null;
  setPicked(null);
  Navigation.previewRoute(null);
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
  CityMap.ask("park", { cells: CityMap.cellsNear(x, z), x, z, street: "" }).then(
    (parking) => {
      if (pick !== picks.current) return;
      preview.current = { x, z, parking };
      setPicked({ kind: "place", door: { x, z }, parking });
    },
    () => {
      if (pick === picks.current) preview.current = null;
    },
  );
}
/** Resolve the primary command against the currently displayed panel. */
function acceptSelection({ way, route, onClose, picked, showWay }: Options) {
  if (way) {
    if (!way.plan) return;
    if (route) leaveEvent();
    Navigation.startRoute(way.to);
    onClose();
  } else if (picked?.kind === "event") {
    startEvent(picked.event.id);
    onClose();
  } else if (picked?.parking) {
    const { door, parking } = picked;
    showWay({ name: parking.street || "el punto elegido", goal: parking, pin: door });
  }
}
/** Provide shared actions to keyboard, controller and pointer handlers. */
export function useMapActions(input: Omit<Options, "picks">) {
  const picks = useRef(0);
  const options = { ...input, picks };
  const clearPick = () => {
    picks.current++;
    input.setPicked(null);
  };
  const { placed, view, target, strayed, aim, fit, way, jump, picked, showWay, centre, onClose } = options;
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
      pickAt(options, right, down);
    },
    accept() {
      acceptSelection(options);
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
  return { actions, clearPick };
}
