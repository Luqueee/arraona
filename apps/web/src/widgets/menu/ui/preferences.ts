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

function restoreQuality(stored: Record<keyof Stored, unknown>): Partial<Preferences> {
  const quality = QUALITIES.find((option) => option === stored.quality);
  // Older saves wrote "high" even when the player never opened settings.
  const automatic = stored.automaticQuality ?? quality === "high";
  return quality && automatic === false ? { quality, automaticQuality: false } : {};
}

/** Applies what is still valid and returns the mod last driven, which can only be looked up once the list is in. */
function restore(text: string): string | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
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

  const modId = typeof stored.modId === "string" ? stored.modId : null;
  const carId = CAR_IDS.find((id) => id === stored.carId);
  // The base of a mod is not a choice of its own: should the mod be gone, the first car takes its place.
  if (carId && !modId) valid.carId = carId;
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

// Runs on import, so the stored values are in place before React renders anything.
const storage = openStorage();
if (storage) {
  const text = storage.getItem(KEY);
  const modId = text && restore(text);
  if (modId) {
    // Nothing is saved until then, or the mod would be forgotten while its list loads.
    const settle = () => {
      const { mods, ready } = useMods.getState();
      if (!ready) return;
      stop();
      const mod = mods.find(({ id }) => id === modId);
      if (mod) useGame.setState({ carId: mod.base, modId });
      saveChanges(storage, text);
    };
    const stop = useMods.subscribe(settle);
    settle();
  } else saveChanges(storage, text);
}
