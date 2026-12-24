import type { Room } from "@colyseus/sdk";
import { create } from "zustand";
import { PEOPLE } from "../character/people";
import { useGame } from "../state";
import { usePaints } from "../../ui/garage";
import { validated } from "./cityProtocol";
import { driverSnapshot, personalStats, type DriverSnapshot } from "./profileProtocol";
import { saveSession, sessionToken, withSessionLock } from "./session";
import { useSocial } from "./social";
import { socialName } from "./socialProtocol";

export const useDriverProfile = create<DriverSnapshot["stats"] & { ready: boolean }>(() => ({
  races: 0,
  finishes: 0,
  victories: 0,
  bestTimes: {},
  favorites: [],
  ready: false,
}));
let connection: Room | undefined;
export function toggleFavorite(id: string) {
  connection?.send("profile:favorite", { id, enabled: !useDriverProfile.getState().favorites.includes(id) });
}

function localProgress() {
  try {
    const name = socialName.safeParse(localStorage.getItem("arraona-name"));
    const legacy = personalStats.safeParse(JSON.parse(localStorage.getItem("arraona-driver-profile") ?? "null"));
    return { ...(name.success ? { name: name.data } : {}), ...(legacy.success ? { legacy: legacy.data } : {}) };
  } catch {
    return {};
  }
}

export function connectProfile(room: Room) {
  let closed = false,
    initialized = false;
  let unlock: (() => void) | undefined;
  const offToken = room.onMessage("profile:token", saveSession);
  const offData = room.onMessage(
    "profile:data",
    validated(driverSnapshot, (data) => {
      useSocial.setState({ name: data.name });
      useDriverProfile.setState({ ...data.stats, ready: true });
      if (initialized) return;
      if (data.preferences) {
        const { personId, carId, modId, paints } = data.preferences;
        usePaints.setState(paints, true);
        useGame.setState({ carId, modId, ...(PEOPLE.some((p) => p.id === personId) ? { personId } : {}) });
      }
      initialized = true;
      connection = room;
      if (sessionToken()) {
        try {
          localStorage.removeItem("arraona-name");
          localStorage.removeItem("arraona-driver-profile");
        } catch {
          /* Storage is optional. */
        }
      }
      unlock?.();
    }),
  );
  void withSessionLock(async () => {
    if (closed) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 5000);
      unlock = () => {
        clearTimeout(timer);
        resolve();
      };
      const token = sessionToken();
      room.send("profile:hello", { ...(token ? { token } : {}), ...localProgress() });
    });
  });
  function update() {
    if (!initialized) return;
    const { personId, carId, modId } = useGame.getState();
    room.send("profile:preferences", { personId, carId, modId, paints: usePaints.getState() });
  }
  const offGame = useGame.subscribe((a, b) => {
    if (a.personId !== b.personId || a.carId !== b.carId || a.modId !== b.modId) update();
  });
  const offPaint = usePaints.subscribe(update);
  return () => {
    closed = true;
    unlock?.();
    offToken();
    offData();
    offPaint();
    offGame();
    if (connection === room) {
      connection = undefined;
      useDriverProfile.setState({ ready: false });
    }
  };
}
