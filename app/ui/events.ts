import type { DrivingEvent } from "../game/contracts";
import { type EventResult, useGame } from "../game/state";
import { useCells } from "../game/world/cells";

export type Medal = NonNullable<EventResult["medal"]>;

export const MEDALS: readonly Medal[] = ["gold", "silver", "bronze"];
export const MEDAL_NAMES: Record<Medal, string> = { gold: "Oro", silver: "Plata", bronze: "Bronce" };

export function startEvent(eventId: string) {
  useGame.setState({ eventId, eventPhase: "countdown", result: null, phase: "playing" });
}

/** Back to free driving, without touching the phase. */
export function leaveEvent() {
  useGame.setState({ eventId: null, eventPhase: "none", result: null });
}

export function useActiveEvent(): DrivingEvent | null {
  const eventId = useGame((state) => state.eventId);
  return useCells((state) => state.events).find((event) => event.id === eventId) ?? null;
}

export function medalFor(event: DrivingEvent, time: number): Medal | null {
  return MEDALS.find((medal) => time <= event.medals[medal]) ?? null;
}

/** 62.345 -> "1:02,34". Truncated, so a time never reads better than the medal it missed by a hair. */
export function formatTime(seconds: number, decimals: 1 | 2 = 2): string {
  const unit = 10 ** decimals;
  // The nudge undoes binary rounding: 0.29 * 100 is 28.999999999999996.
  const total = Math.floor(seconds * unit + 1e-6);
  const minutes = Math.floor(total / (60 * unit));
  const whole = Math.floor(total / unit) % 60;
  return `${minutes}:${String(whole).padStart(2, "0")},${String(total % unit).padStart(decimals, "0")}`;
}

export function formatSeconds(seconds: number): string {
  return seconds.toFixed(2).replace(".", ",");
}

/** Solar hours as a clock shows them. */
export function formatClock(hours: number): string {
  const minutes = Math.round(hours * 60) % 1440;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function formatMinutes(seconds: number): string {
  return seconds < 60 ? "1 min" : `${Math.round(seconds / 60)} min`;
}

export function formatLength(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(1).replace(".", ",")} km`;
}
