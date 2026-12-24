import type { Room } from "../ports/room";
import { INTERVAL, RANGE, walk, type Walk } from "@arraona/protocol";
import { withinRange } from "../domain/social";

/** A player's current body, independently of the position of their parked car. */
export function registerWalk(room: Room) {
  const players = new Map<string, Walk>();
  room.onMessage("walk", (client, raw: unknown) => {
    const result = walk.safeParse(raw);
    if (result.success) players.set(client.sessionId, result.data);
  });
  room.clock.setInterval(() => {
    for (const client of room.clients) {
      const self = players.get(client.sessionId);
      if (!self) continue;
      const nearby: [string, Walk][] = [];
      for (const [id, state] of players) {
        if (id === client.sessionId) continue;
        if (withinRange(self.position, state.position, RANGE)) nearby.push([id, state]);
      }
      client.send("walk:nearby", nearby);
    }
  }, INTERVAL);
  room.clock.setInterval(() => {
    room.broadcast("walk:map", [...players]);
  }, 500);
  return {
    leave(id: string) {
      players.delete(id);
    },
  };
}
