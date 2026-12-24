import type { Room } from "@colyseus/core";
import { INTERVAL } from "../../app/game/multiplayer/cityProtocol";
import { RANGE } from "../../app/game/multiplayer/protocol";
import { walk, type Walk } from "../../app/game/multiplayer/walkProtocol";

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
        if ((state.position[0] - self.position[0]) ** 2 + (state.position[2] - self.position[2]) ** 2 <= RANGE ** 2)
          nearby.push([id, state]);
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
