import { BunWebSockets } from "@colyseus/bun-websockets";
import { type Client, matchMaker, Room, Server } from "@colyseus/core";
import type { Placed, WorldData } from "../../app/game/contracts";
import { CAPACITY, CITY, CITY_PORT, INTERVAL, incoming, motion, type Marker, type Motion, type Snapshot } from "../../app/game/multiplayer/cityProtocol";
import { RANGE } from "../../app/game/multiplayer/protocol";
import { chooseStart, fillBays } from "../../app/game/player/spawn";
import { registerCrowd } from "./crowd";
import { registerDamage } from "./damage";
import type { Send, WorldHub } from "./hub";
import { registerTraffic } from "./traffic";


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
    if (bays.every(p => distance(p, bay) > 31) && occupied.every(p => distance(p, bay) > 8)) bays.push(bay);
    if (bays.length >= CAPACITY) break;
  }
  return bays;
}

type Driver = { x: number; z: number; motion?: Motion; spawn?: Placed };
const bucket = (x: number, z: number) => x * 1024 + z;

class Sabadell extends Room {
  maxClients = CAPACITY;
  autoDispose = false;
  private readonly drivers = new Map<string, Driver>();
  private readonly replay: ((send: Send) => void)[] = [];
  private markerTime = 0;

  onCreate({ bays }: { bays: Placed[] }) {
    this.roomId = CITY;
    this.maxMessagesPerSecond = 90;
    const near = (id: string, x: number, z: number, radius: number) => {
      const p = this.drivers.get(id);
      return !!p && (p.x - x) ** 2 + (p.z - z) ** 2 <= radius ** 2;
    };
    const hub: WorldHub = {
      near,
      join: callback => this.replay.push(callback),
      on: (topic, handler) => {
        const schema = incoming[topic];
        this.onMessage(topic, (client, data: unknown) => {
          const result = schema.safeParse(data);
          if (result.success) handler(client.sessionId, result.data);
        });
      },
      broadcast: (topic, data) => this.broadcast(topic, data),
      nearby: (topic, data, x, z) => {
        for (const c of this.clients) if (near(c.sessionId, x, z, RANGE)) c.send(topic, data);
      },
    };
    registerDamage(hub);
    registerTraffic(hub);
    registerCrowd(hub);
    this.onMessage("motion", (client, raw: unknown) => {
      const result = motion.safeParse(raw);
      if (!result.success) return;
      const id = client.sessionId;
      const x = result.data[3][0], z = result.data[3][2];
      let p = this.drivers.get(id);
      if (!p) {
        const free = (b: Placed) => {
          for (const other of this.drivers.values()) if ((other.x - b.x) ** 2 + (other.z - b.z) ** 2 < 30) return false;
          return true;
        };
        const spawn = !free({ x, z, heading: 0 }) ? bays.find(free) : undefined;
        p = { x: spawn?.x ?? x, z: spawn?.z ?? z, spawn };
        this.drivers.set(id, p);
        if (spawn) client.send("spawn", spawn);
      }
      if (p.spawn && (p.x - x) ** 2 + (p.z - z) ** 2 > 9) return;
      p.spawn = undefined;
      p.x = x; p.z = z; p.motion = result.data;
    });
    this.setSimulationInterval(() => this.publishCars(), INTERVAL);
  }

  onJoin(client: Client) {
    client.send("clock", performance.now());
    for (const replay of this.replay) replay((topic, data) => client.send(topic, data));
  }
  onDrop(client: Client) { this.allowReconnection(client, 15); }
  onReconnect(client: Client) {
    this.onJoin(client);
    const pending = this.drivers.get(client.sessionId)?.spawn;
    if (pending) client.send("spawn", pending);
  }
  onLeave(client: Client) { this.drivers.delete(client.sessionId); }

  private publishCars() {
    if (!this.clients.length) return;
    const grid = new Map<number, Snapshot>();
    const now = performance.now();
    const markers: Marker[] | null = now >= this.markerTime ? [] : null;
    for (const [id, p] of this.drivers) {
      if (!p.motion) continue;
      const key = bucket(Math.floor(p.x / RANGE), Math.floor(p.z / RANGE));
      let group = grid.get(key);
      if (!group) grid.set(key, group = []);
      group.push([id, p.motion]);
      if (markers) {
        const [, , , x, y, z, w] = p.motion[3];
        const heading = Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y));
        markers.push([id, Math.round(p.x), Math.round(p.z), heading]);
      }
    }
    if (markers) {
      this.markerTime = now + 500;
      this.broadcast("map", markers);
    }
    for (const c of this.clients) {
      const p = this.drivers.get(c.sessionId);
      if (!p?.motion) continue;
      const i = Math.floor(p.x / RANGE), j = Math.floor(p.z / RANGE);
      const visible: Snapshot = [];
      for (let x = i - 1; x <= i + 1; x++) for (let z = j - 1; z <= j + 1; z++) {
        const group = grid.get(bucket(x, z));
        if (!group) continue;
        for (const entry of group) {
          if (entry[0] === c.sessionId) continue;
          const v = entry[1][3];
          if ((v[0]! - p.x) ** 2 + (v[2]! - p.z) ** 2 <= RANGE ** 2) visible.push(entry);
        }
      }
      c.send("cars", visible);
    }
  }
}

export async function serveCity(root: string, port = CITY_PORT) {
  const bays = await parking(root);
  const transport = new BunWebSockets({ maxPayloadLength: 16384, beforeUpgrade: (_, context) => {
    const origin = context.headers.get("origin");
    if (origin && !/^https?:\/\/localhost(:\d+)?$/.test(origin)) return new Response("Invalid origin", { status: 403 });
  } });
  const server = new Server({ transport, greet: false });
  matchMaker.controller.exposedMethods = ["joinById", "reconnect"];
  server.define(CITY, Sabadell, { bays });
  await server.listen(port, "localhost");
  await matchMaker.createRoom(CITY, {});
  console.log(`Sabadell: ws://localhost:${port}`);
  return server;
}

if (import.meta.main) await serveCity(process.argv[2] ?? "public");
