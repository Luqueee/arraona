/** Switching worlds reloads the document so no city workers, GPU resources or pending trips survive. */
export const onTrack = typeof window !== "undefined" && new URLSearchParams(window.location.search).has("pista");
export const START_Z = 390;
export const LANES = [
  { x: 0, name: "Recta · 800 m" },
  { x: -24, name: "Eslalon" },
  { x: 24, name: "Mobiliario" },
  { x: 48, name: "Choques" },
] as const;
export const launch = (x: number) => ({ x, z: START_Z, heading: 0 });
