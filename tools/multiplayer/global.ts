import { BunWebSockets } from "@colyseus/bun-websockets";
import { type Client, matchMaker, Room, Server } from "@colyseus/core";
import type { Placed, WorldData } from "../../app/game/contracts";
import {
  CAPACITY,
  CITY,
  CITY_PORT,
  INTERVAL,
  incoming,
  motion,
  type Marker,
  type Motion,
  type Snapshot,
} from "../../app/game/multiplayer/cityProtocol";
import { RANGE } from "../../app/game/multiplayer/protocol";
import { chooseStart, fillBays } from "../../app/game/player/spawn";
import { registerCrowd } from "./crowd";
import { registerDamage } from "./damage";
import type { Send, WorldHub } from "./hub";
import { registerTraffic } from "./traffic";
import RAPIER from "@dimforge/rapier3d-compat";
import { Authority } from "./authority";
import { registerSocial } from "./social";
import { registerSprint } from "./sprint";
import { registerWalk } from "./walk";
import { openDrivers } from "./database";
import { registerProfiles } from "./profiles";
import { registerRanking } from "./ranking";
import type { EventsFile } from "../../app/game/contracts";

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

type Driver = { x: number; z: number; motion?: Motion; spawn?: Placed };
const bucket = (x: number, z: number) => x * 1024 + z;

class Sabadell extends Room {
  maxClients = CAPACITY;
  autoDispose = false;
  private readonly drivers = new Map<string, Driver>();
  private readonly replay: ((send: Send) => void)[] = [];
  private markerTime = 0;
  private readonly authority = new Authority();
  private social!: ReturnType<typeof registerSocial>;

  private sprint!: ReturnType<typeof registerSprint>;
  private walk!: ReturnType<typeof registerWalk>;
  private readonly store = openDrivers();
  private profiles!: ReturnType<typeof registerProfiles>;

  onCreate({ bays, courses }: { bays: Placed[]; courses: EventsFile["events"] }) {
    this.roomId = CITY;
    this.maxMessagesPerSecond = 90;
    const near = (id: string, x: number, z: number, radius: number) => {
      const p = this.drivers.get(id);
      return !!p && (p.x - x) ** 2 + (p.z - z) ** 2 <= radius ** 2;
    };
    const hub: WorldHub = {
      near,
      join: (callback) => this.replay.push(callback),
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
    this.social = registerSocial(
      this,
      (id) => this.sprint.busy(id),
      (sid, name) => this.profiles.name(sid, name),
    );
    this.profiles = registerProfiles(this, this.store, this.social.rename);
    registerRanking(this, this.store.db, this.profiles.playerId);
    this.sprint = registerSprint(this, courses, this.social, this.profiles);
    this.walk = registerWalk(this);
    const submit = (client: Client, raw: unknown, relocate: boolean) => {
      const result = motion.safeParse(raw);
      if (!result.success) return;
      const id = client.sessionId;
      const x = result.data[3][0],
        z = result.data[3][2];
      let p = this.drivers.get(id);
      if (relocate && p?.motion && !p.spawn && Math.abs(result.data[3][7]) < 3) {
        this.social.forfeit(id);
        this.authority.remove(id);
        this.drivers.delete(id);
        p = undefined;
      }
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
      if (relocate) this.sprint.relocate(id, x, z);
      this.authority.submit(id, result.data, performance.now());
    };
    this.onMessage("motion", (client, raw: unknown) => submit(client, raw, false));
    this.onMessage("relocate", (client, raw: unknown) => submit(client, raw, true));
    this.setSimulationInterval(() => this.publishCars(), INTERVAL);
  }

  onJoin(client: Client) {
    client.send("clock", performance.now());
    this.social.join(client);
    for (const replay of this.replay) replay((topic, data) => client.send(topic, data));
  }
  onDrop(client: Client) {
    this.social.drop(client.sessionId);
    this.allowReconnection(client, 15);
  }
  onReconnect(client: Client) {
    this.onJoin(client);
    const pending = this.drivers.get(client.sessionId)?.spawn;
    if (pending) client.send("spawn", pending);
  }
  onLeave(client: Client) {
    this.walk.leave(client.sessionId);
    this.sprint.leave(client.sessionId);
    this.profiles.leave(client.sessionId);
    this.social.leave(client);
    this.authority.remove(client.sessionId);
    this.drivers.delete(client.sessionId);
  }
  onDispose() {
    this.profiles.flush();
    this.store.db.close();
    this.authority.dispose();
  }

  private publishCars() {
    const now = performance.now();
    this.sprint.tick(now);
    if (!this.clients.length) return;
    this.authority.step((id, motion, correction) => {
      const p = this.drivers.get(id)!;
      if (p.motion) this.profiles.move(id, Math.hypot(motion[3][0] - p.x, motion[3][2] - p.z));
      p.motion = motion;
      p.x = motion[3][0];
      p.z = motion[3][2];
      this.social.advance(id, p.x, p.z);
      this.sprint.advance(id, p.x, p.z, now);
      if (correction) this.clients.getById(id)?.send("correction", correction);
    });
    const grid = new Map<number, Snapshot>();
    const markers: Marker[] | null = now >= this.markerTime ? [] : null;
    for (const [id, p] of this.drivers) {
      if (!p.motion) continue;
      const key = bucket(Math.floor(p.x / RANGE), Math.floor(p.z / RANGE));
      let group = grid.get(key);
      if (!group) grid.set(key, (group = []));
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
      const i = Math.floor(p.x / RANGE),
        j = Math.floor(p.z / RANGE);
      const visible: Snapshot = [];
      for (let x = i - 1; x <= i + 1; x++)
        for (let z = j - 1; z <= j + 1; z++) {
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
  server.define(CITY, Sabadell, { bays, courses: events.filter((event) => event.kind === "sprint") });
  await server.listen(port, "localhost");
  await matchMaker.createRoom(CITY, {});
  console.log(`Sabadell: ws://localhost:${port}`);
  return server;
}

if (import.meta.main) await serveCity(process.argv[2] ?? "public");
