import type { Layer } from "@arraona/world";

export type ThemeId = "day" | "night";

/** Colours of the map and of what is drawn on it. Free of imports with side effects: tools/world/stages/map.ts uses it too. */
export interface MapTheme {
  id: ThemeId;
  layers: Record<Layer, string>;
  /** Main roads, over the road itself. */
  avenue: string;
  roadEdge: string;
  buildingEdge: string;
  /** Beyond the modelled cells. */
  outside: string;
  text: string;
  halo: string;
  landmarkText: string;
  traffic: string;
  /** Lines and discs drawn over the plan, and what is written in them. */
  ink: string;
  paper: string;
}

export const THEMES: Record<ThemeId, MapTheme> = {
  day: {
    id: "day",
    layers: {
      court: "#eceff1",
      green: "#c3e2bd",
      parking: "#e0e5e9",
      sidewalk: "#e3e7ea",
      water: "#a3d0ec",
      road: "#ffffff",
      pedestrian: "#f6f2ea",
      building: "#dde2e6",
      landmark: "#ead9c6",
    },
    avenue: "#fbe08f",
    roadEdge: "#c4ccd3",
    buildingEdge: "#ccd3d9",
    outside: "#d3d9de",
    text: "#3b4752",
    halo: "#ffffff",
    landmarkText: "#7d4a24",
    traffic: "#5b6975",
    ink: "#1f2a33",
    paper: "#ffffff",
  },
  night: {
    id: "night",
    layers: {
      court: "#1e252d",
      green: "#1f3c30",
      parking: "#28313a",
      sidewalk: "#252d36",
      water: "#173a54",
      road: "#3d4853",
      pedestrian: "#30363c",
      building: "#2a333c",
      landmark: "#483a2c",
    },
    avenue: "#77643a",
    roadEdge: "#141a20",
    buildingEdge: "#35404a",
    outside: "#12171c",
    text: "#d3dbe2",
    halo: "#1a2128",
    landmarkText: "#e9c49b",
    traffic: "#aab6c0",
    ink: "#0f1419",
    paper: "#e6ebef",
  },
};

/** What is the same by day and by night, so that it is always recognised. */
export const PLAYER = "#1a73e8";
export const ROUTE = "#7443d8";
export const PIN = "#d6332a";
/** The way that the voice tells, darker than the player's arrow. */
export const GUIDE = "#3f78ea";
export const GUIDE_EDGE = "#163f94";
export const PARKED = "#f2b01e";

/** Ways whose traffic crosses the city rather than belonging to the street, by their OpenStreetMap kind. */
export const isAvenue = (highway: string) => /^(motorway|trunk|primary|secondary)/.test(highway);

/** Solar hours: a little after sunset the lamps take over, and a little before sunrise they go. */
export const themeAt = (hour: number): MapTheme => (hour < 5.8 || hour > 18.3 ? THEMES.night : THEMES.day);
