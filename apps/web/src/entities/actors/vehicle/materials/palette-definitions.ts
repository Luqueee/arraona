import type { Texture } from "three";

import { PAGE } from "../cabin";
import { GRAIN } from "./surface-detail";

export const NEEDLES = ["needle_speed", "needle_rpm", "needle_boost"] as const;

/** Cabin-only trim receives extra daylight to remain visible beside the street. */
export const CABIN = ["dash", "cabin", "leather", "stitch", "fabric", "fabric_light", "carpet", "headliner"];
/** Trim behind painted panels, including cabin-only trim. */
export const UNDER = [...CABIN, "shell"];
export const CABIN_LIGHT = 3.4;
/** Instrument light shed on the cabin when the headlights are on. */
export const BACKLIGHT = 0.02;

/** Lamp colours and initial intensities; animation updates some of them. */
export const GLOW: Record<string, readonly [color: string, intensity: number]> = {
  lamp_head: ["#fff1dc", 0],
  lamp_high: ["#fff5e6", 0],
  lamp_fog: ["#ffe4b2", 0],
  lamp_signal_left: ["#ff6400", 0],
  lamp_signal_right: ["#ff6400", 0],
  lamp_beam: ["#fff1dc", 0],
  lamp_tail: ["#ff1408", 0.1],
  lamp_brake: ["#ff1408", 0],
  lamp_reverse: ["#fff6ea", 0],
  gauge_ink: ["#cdd3da", 0.35],
  gauge_speed: ["#cdd3da", 0.35],
  gauge_rpm: ["#cdd3da", 0.35],
  gauge_boost: ["#cdd3da", 0.35],
  needle: ["#e8500f", 0.5],
  screen: ["#ffffff", 0.7],
};

/** Opacity and reflection strength in inside-to-outside drawing order. */
export const PANES: Record<string, readonly [opacity: number, reflection: number]> = {
  glass_inside: [0.075, 0.32],
  glass: [0.22, 1],
  lens_clear: [0.1, 0.45],
  lens_diffuser: [0.4, 0.55],
  lens_red: [0.62, 0.45],
};
export const LIT_INK = Object.keys(GLOW).filter((name) => name.startsWith("gauge_"));
export const PANE_ORDER = Object.keys(PANES);

/** Assign a shader surface code, registering texture maps once. */
export function surface(name: string, map: Texture | null, decals: Texture[]) {
  if (name in PAGE) return -1;
  if (!map) return GRAIN[name] ?? (name.endsWith("_carbon") ? 1 : 0);
  let index = decals.indexOf(map);
  if (index < 0) {
    map.anisotropy = 8;
    index = decals.push(map) - 1;
  }
  return -2 - index;
}

/** Remove Blender duplicate suffixes only from recognised material names. */
export function trimName(name: string) {
  const base = name.replace(/\.\d{3}$/, "");
  return base in PAGE || base in GLOW || UNDER.includes(base) || base === "mirror" ? base : name;
}
