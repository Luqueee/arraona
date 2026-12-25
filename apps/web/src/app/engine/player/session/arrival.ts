import type { CellId } from "@arraona/shared";
import { requestCells } from "~/shared/world";

import { JUMP_FADE, areLoaded, type Trip } from "./common";
import type { Session } from "./session";

/** Requests missing cells and keeps the veil drawn until the destination is visible. */
export function reach(session: Session, to: Trip["to"], ids: readonly CellId[]): boolean {
  if (session.trip?.to !== to) {
    session.trip?.request.release();
    session.trip = null;
    if (areLoaded(ids)) return true;
    const trip: Trip = { to, request: requestCells(ids), arrived: false };
    session.trip = trip;
    void trip.request.visible.then(() => (trip.arrived = true));
    session.canvas.animate([{ opacity: 1 }, { opacity: 0 }], { duration: JUMP_FADE, fill: "forwards" });
  }
  return session.trip.arrived;
}

/** Lifts the veil and releases the arrival request. */
export function arrive(session: Session) {
  session.trip?.request.release();
  session.trip = null;
  session.canvas.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: JUMP_FADE,
    easing: "ease-out",
    fill: "forwards",
  });
}
