import { consola } from "consola";
import { BunWebSockets } from "@colyseus/bun-websockets";
import { matchMaker, Server } from "@colyseus/core";
import type { Placed, WorldData, EventsFile } from "@arraona/shared";
import { CAPACITY, CITY, CITY_PORT } from "@arraona/protocol";
import { chooseStart, fillBays } from "@arraona/simulation";
import RAPIER from "@dimforge/rapier3d-compat";
import { openDrivers } from "@arraona/database";
import { City } from "./application/city";
import { cityRoom } from "./adapters/colyseus/city-room";
import { Authority } from "./adapters/rapier/authority";
import { damageLog } from "./adapters/files/damage-log";
import { createSqliteDrivers, createSqliteRanking } from "./adapters/sqlite/drivers";
// Use unoccupied parking bays from the same deterministic layout as the city client.
async function parking(root: string) {
  const dir = `${root}/world/cells/0_0`;
  const streets: WorldData["streets"] = await Bun.file(`${dir}/streets.json`).json();
  const buildings: WorldData["buildings"] = await Bun.file(`${dir}/buildings.json`).json();
  const start = chooseStart({ streets, buildings });
  const occupied = fillBays({ streets }, start, () => 0);
  const bays = [start];
  const distance = (a: Placed, b: Placed) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
  for (const bay of streets.parking.sort((a, b) => distance(a, start) - distance(b, start))) {
    if (bays.every((p) => distance(p, bay) > 31) && occupied.every((p) => distance(p, bay) > 8)) bays.push(bay);
    if (bays.length >= CAPACITY) break;
  }
  return bays;
}

export async function serveCity(root: string, port = CITY_PORT) {
  const [bays] = await Promise.all([parking(root), RAPIER.init()]);
  const transport = new BunWebSockets({
    maxPayloadLength: 16384,
    beforeUpgrade: (_, context) => {
      const origin = context.headers.get("origin");
      if (origin && !/^https?:\/\/localhost(:\d+)?$/.test(origin))
        return new Response("Invalid origin", { status: 403 });
    },
  });
  const server = new Server({ transport, greet: false });
  matchMaker.controller.exposedMethods = ["joinById", "reconnect"];
  const { events }: EventsFile = await Bun.file(`${root}/world/events.json`).json();

  const courses = events.filter((event) => event.kind === "sprint");
  server.define(
    CITY,
    cityRoom((room) => {
      const store = openDrivers();
      const movement = new Authority();
      try {
        const city = new City(room, {
          bays,
          courses,
          movement,
          damage: damageLog,
          drivers: createSqliteDrivers(store),
          ranking: createSqliteRanking(store.db),
        });
        return {
          city,
          close() {
            try {
              city.onDispose();
            } finally {
              store.db.close();
            }
          },
        };
      } catch (error) {
        movement.dispose();
        store.db.close();
        throw error;
      }
    }),
  );
  await server.listen(port, "localhost");
  await matchMaker.createRoom(CITY, {});
  consola.withTag("city").success(`Sabadell listening on ws://localhost:${port}`);
  return server;
}

if (import.meta.main) await serveCity(process.argv[2] ?? "public");
