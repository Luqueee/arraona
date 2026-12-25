import { create } from "zustand";

import { type CarMod, CARS, type CarSize, engineProfile, useGame } from "@arraona/shared";

const MODS_URL = "/mods/cars.json";
const RACE_CARS_URL = "/race-cars/cars.json";

interface Mods {
  performance: Record<string, { sprint: number; top: number }>;
  mods: readonly (CarMod & { default?: boolean; paint?: string })[];
  /** True once the request has ended, with or without cars. */
  ready: boolean;
}

/** Cars the player added on their own machine. */
export const useMods = create<Mods>()(() => ({ mods: [], performance: {}, ready: false }));

/** The mod with that id, or null when there is none or the list has not arrived. */
export function findMod(id: string | null): CarMod | null {
  return id === null ? null : (useMods.getState().mods.find((mod) => mod.id === id) ?? null);
}

/** Size of the car the player has chosen. */
export function playerCarSize(): CarSize {
  const { carId, modId } = useGame.getState();
  return findMod(modId)?.size ?? CARS[carId];
}

const SIZE_KEYS = Object.keys(CARS.vallesa) as (keyof CarSize)[];
const CREDIT_KEYS: (keyof CarMod["credit"])[] = ["author", "license", "url", "changes"];

function isComplete(mod: Partial<CarMod> | null): mod is CarMod {
  if (!mod) return false;
  const engine = engineProfile.safeParse(mod.dynamics?.engine);
  if (!engine.success || engine.data.id !== mod.id) {
    console.warn(`${mod.id}: invalid engine`);
    return false;
  }
  return (
    [mod.id, mod.name, mod.description, mod.model].every((text) => typeof text === "string" && text !== "") &&
    typeof mod.base === "string" &&
    Object.hasOwn(CARS, mod.base) &&
    SIZE_KEYS.every((key) => Number(mod.size?.[key]) > 0) &&
    CREDIT_KEYS.every((key) => typeof mod.credit?.[key] === "string")
  );
}

async function load(url: string): Promise<CarMod[]> {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) return [];
  // A static host may answer any path with its index page, which is not JSON.
  const list: unknown = await response.json();
  if (!Array.isArray(list)) return [];
  const mods = (list as (Partial<CarMod> | null)[]).filter(isComplete);
  if (mods.length < list.length) console.warn(`${url}: ${list.length - mods.length} incomplete entries skipped`);
  return mods;
}

async function loadPerformance(url: string) {
  const response = await fetch(url, { cache: "no-cache" });
  if (!response.ok) return;
  const entries = await response.json();
  const measured: Mods["performance"] = {};
  for (const id of Object.keys(entries)) {
    const row = entries[id];
    if (Number.isFinite(row?.sprint) && Number.isFinite(row?.top)) measured[id] = row;
  }
  useMods.setState(({ performance }) => ({ performance: { ...performance, ...measured } }));
}

if (typeof window !== "undefined")
  Promise.all([RACE_CARS_URL, MODS_URL].map((url) => load(url).catch((): CarMod[] => []))).then(([raceCars, mods]) => {
    // A former local mod may now ship with the game. Keep its saved id and show one card.
    const catalog = new Map<string, CarMod>();
    for (const car of raceCars!) catalog.set(car.id, car);
    for (const car of mods!) if (!catalog.has(car.id)) catalog.set(car.id, car);
    useMods.setState({ mods: [...catalog.values()], ready: true });
    void loadPerformance("/race-cars/performance.json").catch(console.warn);
    if (mods!.length) void loadPerformance("/mods/performance.json").catch(console.warn);
  });
