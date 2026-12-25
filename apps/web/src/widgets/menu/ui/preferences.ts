import { PEOPLE, useMods } from "~/entities/actors";
import { type GameState, type Quality, useGame } from "@arraona/shared";
import { CAR_IDS, PAINTS, type Paints, usePaints } from "~/entities/vehicle";

export const QUALITIES: readonly Quality[] = ["low", "medium", "high", "ultra"];
export const TRANSMISSIONS: readonly GameState["transmission"][] = ["auto", "manual"];
export const HANDLINGS: readonly GameState["handling"][] = ["real", "easy"];

const KEY = "arraona.preferences";
type Preferences = Pick<
  GameState,
  | "quality"
  | "automaticQuality"
  | "transmission"
  | "handling"
  | "timeOfDay"
  | "volume"
  | "showFps"
  | "vibration"
  | "carId"
  | "modId"
  | "personId"
>;
type Stored = Preferences & { paints: Paints };

const inRange = (value: unknown, max: number): value is number =>
  typeof value === "number" && value >= 0 && value <= max;

function savedCar(stored: Record<keyof Stored, unknown>, valid: Partial<Preferences>) {
  if (typeof stored.modId === "string" && stored.modId) return stored.modId;
  const carId = CAR_IDS.find((id) => id === stored.carId);
  if (!carId) return;
  valid.carId = carId;
  return null;
}

function restoreQuality(stored: Record<keyof Stored, unknown>): Partial<Preferences> {
  const quality = QUALITIES.find((option) => option === stored.quality);
  // Older saves wrote "high" even when the player never opened settings.
  const automatic = stored.automaticQuality ?? quality === "high";
  return quality && automatic === false ? { quality, automaticQuality: false } : {};
}

/** A mod id needs the catalog. Null means a saved built-in car; undefined means no choice yet. */
function restore(text: string): string | null | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return;
  }
  if (typeof raw !== "object" || raw === null) return;
  const stored = raw as Record<keyof Stored, unknown>;
  const valid = restoreQuality(stored);
  const transmission = TRANSMISSIONS.find((option) => option === stored.transmission);
  if (transmission) valid.transmission = transmission;
  const handling = HANDLINGS.find((option) => option === stored.handling);
  if (handling) valid.handling = handling;
  if (inRange(stored.timeOfDay, 24)) valid.timeOfDay = stored.timeOfDay;
  if (inRange(stored.volume, 1)) valid.volume = stored.volume;
  if (typeof stored.showFps === "boolean") valid.showFps = stored.showFps;
  if (typeof stored.vibration === "boolean") valid.vibration = stored.vibration;

  // Someone no longer in the list gives way to whoever the game starts with.
  if (PEOPLE.some(({ id }) => id === stored.personId)) valid.personId = stored.personId as string;

  if (typeof stored.paints === "object" && stored.paints !== null)
    usePaints.setState(
      Object.fromEntries(
        Object.entries(stored.paints).filter(([, paint]) => PAINTS.some(({ color }) => color === paint)),
      ),
    );

  const modId = savedCar(stored, valid);
  useGame.setState(valid);
  return modId;
}

/** Null when prerendering, or when the browser blocks site data. */
function openStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function saveChanges(storage: Storage, saved: string | null) {
  const save = () => {
    const { quality, transmission, handling, timeOfDay, volume, showFps, vibration, carId, modId, personId } =
      useGame.getState();
    const next = JSON.stringify({
      quality,
      automaticQuality: useGame.getState().automaticQuality,
      transmission,
      handling,
      timeOfDay,
      volume,
      showFps,
      vibration,
      carId,
      modId,
      personId,
      paints: usePaints.getState(),
    } satisfies Stored);
    if (next === saved) return;
    saved = next;
    storage.setItem(KEY, next);
  };
  useGame.subscribe(save);
  usePaints.subscribe(save);
}

function applyFactoryPaints(mods: ReturnType<typeof useMods.getState>["mods"]) {
  const paints = usePaints.getState();
  const defaults: Paints = {};
  for (const { id, paint } of mods) {
    if (paint && !paints[id] && PAINTS.some(({ color }) => color === paint)) defaults[id] = paint;
  }
  if (Object.keys(defaults).length) usePaints.setState(defaults);
}

// Runs on import, so the stored values are in place before React renders anything.
const storage = openStorage();
if (typeof window !== "undefined") {
  const text = storage?.getItem(KEY) ?? null;
  const modId = text ? restore(text) : undefined;
  const initial = useGame.getState();
  // Never save a temporary base car or overwrite a profile loaded while the catalog was pending.
  const settle = ({ mods, ready }: ReturnType<typeof useMods.getState>) => {
    if (!ready) return;
    stop();
    applyFactoryPaints(mods);
    const { carId, modId: current } = useGame.getState();
    if (modId !== null && carId === initial.carId && current === initial.modId) {
      const mod = mods.find(({ id }) => id === modId) ?? mods.find((car) => car.default === true);
      if (mod) useGame.setState({ carId: mod.base, modId: mod.id });
    }
    if (storage) saveChanges(storage, text);
  };
  const stop = useMods.subscribe(settle);
  settle(useMods.getState());
}
