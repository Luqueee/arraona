import { create } from "zustand";
import type { CarId, Placed, Runtime } from "../data";

export type Quality = "low" | "medium" | "high" | "ultra";

export interface EventResult {
  eventId: string;
  time: number;
  collisions: number;
  medal: "gold" | "silver" | "bronze" | null;
  record: boolean;
}

export interface GameState {
  phase: "loading" | "menu" | "playing" | "paused";
  quickGarage: boolean;
  /** null while driving freely. Setting an id together with eventPhase "countdown" starts that event. */
  eventId: string | null;
  eventPhase: "none" | "countdown" | "running" | "finished";
  result: EventResult | null;
  transmission: "auto" | "manual";
  /** The player's car. Changed in the menus; Gameplay swaps the car where it stands. */
  carId: CarId;
  /** The player's own car (CarMod.id) shown in place of carId, whose dynamics it takes. null for a built-in car. */
  modId: string | null;
  /** The person the player is, on foot and at the wheel. Changed in the menus; CharacterVisual loads only that one. */
  personId: string;
  /** "real" has only the help the car itself had, such as anti-lock brakes; "easy" also holds slides for the player. */
  handling: "real" | "easy";
  /** Set to move the player's car there; Gameplay performs the jump and clears it. */
  jump: Placed | null;
  progress: number;
  progressLabel: string;
  error: string | null;
  /** Contextual action, e.g. "Entrar al coche". */
  hint: string | null;
  streetName: string;
  quality: Quality;
  automaticQuality: boolean;
  recommendedQuality: Quality;
  /** Local solar hours, 0-24. */
  timeOfDay: number;
  volume: number;
  showFps: boolean;
  /** The gamepad shakes while driving. */
  vibration: boolean;
}

/** Low-frequency state for React. Anything that changes every frame belongs in `runtime`. */
export const useGame = create<GameState>()(() => ({
  phase: "loading",
  quickGarage: false,
  eventId: null,
  eventPhase: "none",
  result: null,
  transmission: "auto",
  carId: "vallesa",
  modId: null,
  personId: "nuria",
  handling: "real",
  jump: null,
  progress: 0,
  progressLabel: "",
  error: null,
  hint: null,
  streetName: "",
  quality: "medium",
  automaticQuality: true,
  recommendedQuality: "medium",
  timeOfDay: 17.5,
  volume: 0.7,
  showFps: false,
  vibration: true,
}));

export const runtime: Runtime = {
  mode: "car",
  car: {
    position: [0, 0, 0],
    quaternion: [0, 0, 0, 1],
    wheels: Array.from({ length: 4 }, () => ({ drop: 0, spin: 0, steer: 0 })),
    handbrake: false,
    speed: 0,
    throttle: 0,
    brake: 0,
    rpm: 850,
    boost: 0,
    gear: 1,
    shift: { hand: 0, clutch: 0, across: -1, along: 1 },
    headlights: false,
    highBeams: false,
    fogLights: false,
    signalLeft: false,
    signalRight: false,
    paint: "#8c1d18",
  },
  person: { position: [0, 0, 0], heading: 0, speed: 0, gait: "idle", visible: true },
  drone: { position: [0, 0, 0], velocity: [0, 0, 0], heading: 0, pitch: 0, height: 0 },
  traffic: [],
  displaced: [],
  run: { countdown: 0, time: 0, lap: 1, next: 0, distance: 0, delta: null, collisions: 0 },
  viewHeading: 0,
};

/** Where the player is: the car, the person or the drone, whichever moves. */
export function whereabouts(): readonly [number, number, number] {
  const { mode, car, person, drone } = runtime;
  return (mode === "car" ? car : mode === "foot" ? person : drone).position;
}
