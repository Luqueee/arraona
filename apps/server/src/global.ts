import { consola } from "consola";
import { BunWebSockets } from "@colyseus/bun-websockets";
import { matchMaker, Server } from "@colyseus/core";
import type { Placed, WorldData, EventsFile } from "@arraona/shared";
import { CAPACITY, CITY, CITY_PORT } from "@arraona/protocol";
import { chooseStart, fillBays } from "@arraona/simulation";
import RAPIER from "@dimforge/rapier3d-compat";
import { openDrivers } from "@arraona/database";
import { City } from "./application/city";
import { Observatory } from "./application/observatory";
import { installDashboard } from "./adapters/bun/dashboard";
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

function cityTransport() {
  const allowedOrigins = new Set(
    (process.env.ARRAONA_ORIGINS ?? "")
      .split(",")
      .map((origin) => origin.trim())
      .filter(Boolean),
  );
  let ready = false;
  const transport = new BunWebSockets({
    maxPayloadLength: 16384,
    beforeUpgrade: (_, context) => {
      const origin = context.headers.get("origin");
      if (origin && !/^https?:\/\/localhost(:\d+)?$/.test(origin) && !allowedOrigins.has(origin))
        return new Response("Invalid origin", { status: 403 });
    },
  });
  const app = transport.getExpressApp();
  app.get("/health", (_request, response) => {
    response.status(ready ? 200 : 503).json({ ready });
  });
  app.get("/metrics", (_request, response) => {
    const room = matchMaker.getLocalRoomById(CITY);
    response
      .type("text/plain")
      .send(
        `# HELP arraona_ready Whether the city is ready to accept players.\n` +
          `# TYPE arraona_ready gauge\narraona_ready ${Number(ready)}\n` +
          `# HELP arraona_players Connected players in the city.\n` +
          `# TYPE arraona_players gauge\narraona_players ${room?.clients.length ?? 0}\n`,
      );
  });
  return {
    transport,
    markReady: () => {
      ready = true;
    },
  };
}

export async function serveCity(root: string, port = CITY_PORT) {
  const [bays] = await Promise.all([parking(root), RAPIER.init()]);
  const hostname = process.env.ARRAONA_HOST ?? "localhost";
  const { transport, markReady } = cityTransport();
  const server = new Server({ transport, greet: false });
  const monitor = new Observatory();
  installDashboard(transport, monitor, () => matchMaker.getLocalRoomById(CITY)?.clients.length ?? 0);
  matchMaker.controller.exposedMethods = ["joinById", "reconnect"];
  const { events }: EventsFile = await Bun.file(`${root}/world/events.json`).json();

  const courses = events.filter((event) => event.kind === "sprint");
  server.define(
    CITY,
    cityRoom(monitor, (room) => {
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
  await server.listen(port, hostname);
  await matchMaker.createRoom(CITY, {});
  markReady();
  consola.withTag("city").success(`Sabadell listening on ws://${hostname}:${port}`);
  return server;
}

if (import.meta.main) await serveCity(process.argv[2] ?? "public", Number(process.env.PORT ?? CITY_PORT));
