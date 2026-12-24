import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Station } from "./directory";

export interface RadioState {
  on: boolean;
  /** 0-1, on top of the volume of the game. */
  volume: number;
  /** The one on the dial, whether or not it is heard. */
  station: Station | null;
  favourites: Station[];
  /** idle: off, or on and out of earshot. blocked: the browser wants a key press or a click first. */
  status: "idle" | "tuning" | "playing" | "blocked" | "failed";
  /** Song playing, for the stations that tell. */
  title: string;
  /** Last thing worth telling the player; a new object every time. */
  notice: { title: string; detail: string } | null;
}

/** Written by the player in `player.ts`; only `favourites` changes from anywhere else. */
export const useRadio = create<RadioState>()(
  persist(
    (): RadioState => ({
      on: false,
      volume: 0.7,
      station: null,
      favourites: [],
      status: "idle",
      title: "",
      notice: null,
    }),
    {
      name: "arraona.radio",
      partialize: ({ on, volume, station, favourites }) => ({ on, volume, station, favourites }),
    },
  ),
);

export function toggleFavourite(station: Station) {
  useRadio.setState(({ favourites }) => {
    const others = favourites.filter(({ id }) => id !== station.id);
    return { favourites: others.length < favourites.length ? others : [...favourites, station] };
  });
}
