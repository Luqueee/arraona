import type { Room } from "@colyseus/core";
import { favoriteChange, preferences, profileHello } from "../../app/game/multiplayer/profileProtocol";
import { createSessions } from "./sessions";
import type { openDrivers } from "./database";

export function registerProfiles(
  room: Room,
  store: ReturnType<typeof openDrivers>,
  rename: (sid: string, name: string) => void,
) {
  const sessions = createSessions(store.db);
  const players = new Map<string, string>();
  const distances = new Map<string, number>();
  const playerId = (sid: string) => players.get(sid);
  function sync(id: string) {
    const data = store.snapshot(id);
    for (const client of room.clients) if (players.get(client.sessionId) === id) client.send("profile:data", data);
  }
  room.onMessage("profile:hello", (client, raw: unknown) => {
    const hello = profileHello.safeParse(raw);
    if (!hello.success) return;
    const sid = client.sessionId;
    const current = players.get(sid);
    if (current) {
      sync(current);
      return;
    }
    const { id, token } = sessions.resume(hello.data.token);
    store.migrate(id, hello.data.legacy, hello.data.name);
    players.set(sid, id);
    const data = store.snapshot(id);
    rename(sid, data.name);
    client.send("profile:token", token);
    client.send("profile:data", data);
  });
  room.onMessage("profile:favorite", (client, raw: unknown) => {
    const id = playerId(client.sessionId),
      change = favoriteChange.safeParse(raw);
    if (!id || !change.success) return;
    store.favorite(id, change.data.id, change.data.enabled);
    sync(id);
  });
  room.onMessage("profile:preferences", (client, raw: unknown) => {
    const id = playerId(client.sessionId),
      value = preferences.safeParse(raw);
    if (id && value.success) store.update(id, { preferences: value.data });
  });
  const flush = store.db.transaction(() => {
    for (const [id, meters] of distances) store.distance(id, meters);
    distances.clear();
  });
  room.clock.setInterval(flush, 15000);
  return {
    playerId,
    flush,
    move(sid: string, meters: number) {
      const id = playerId(sid);
      if (id && meters > 0.001 && meters < 10) distances.set(id, (distances.get(id) ?? 0) + meters);
    },
    name(sid: string, name: string) {
      const id = playerId(sid);
      if (!id) return;
      store.update(id, { name });
      for (const [key, owner] of players) if (owner === id && key !== sid) rename(key, name);
      sync(id);
    },
    finish(id: string, course: string, place: number, time: number | null) {
      store.record(id, course, place, time);
      sync(id);
    },
    leave(sid: string) {
      players.delete(sid);
      flush();
    },
  };
}
