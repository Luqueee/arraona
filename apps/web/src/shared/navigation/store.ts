import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Placed } from "@arraona/shared";
import type { Place, Plan } from "@arraona/navigation";

export interface Destination {
  name: string;
  /** Where the car can stop. */
  goal: Placed;
  /** What the player asked for, marked with a pin. */
  pin: Place;
}

export interface NavState {
  /** Where the player is being taken, null without a route. */
  destination: Destination | null;
  /** The way there, null until the first answer. A new one after every detour. */
  plan: Plan | null;
  /** Index of the step to tell next, as in `live`, for whatever is drawn only when it changes. */
  step: number;
  /** arrived: the panel says so for a moment. lost: no street leads there. */
  status: "off" | "planning" | "driving" | "arrived" | "lost";
  /** Looked at on the map before setting off. */
  preview: { to: Destination; plan: Plan | null; failed: boolean } | null;
  voice: boolean;
  /** 0-1, on top of the volume of the game. */
  volume: number;
}

/** Written by `guide.ts`; only `voice` and `volume` change from anywhere else. */
export const useNav = create<NavState>()(
  persist(
    (): NavState => ({
      destination: null,
      plan: null,
      step: 0,
      status: "off",
      preview: null,
      voice: true,
      volume: 1,
    }),
    { name: "arraona.route", partialize: ({ voice, volume }) => ({ voice, volume }) },
  ),
);
