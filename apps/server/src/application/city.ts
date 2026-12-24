import type { Client, Room } from "../ports/room";
import type { Movement } from "../ports/movement";
import type { Drivers, Ranking } from "../ports/drivers";
import type { DamageLog } from "../ports/damage-log";
import { type Driver, groupCars, nearbyCars, NearbyCadence } from "../domain/visibility";
import { canRelocate, placeDriver } from "../domain/spawn";
import type { Placed, EventsFile } from "@arraona/shared";
import { CarsEncoder, clock, incoming, motion, RANGE, type Marker, type Motion } from "@arraona/protocol";
import { registerCrowd } from "./world/crowd";
import { registerDamage } from "./world/damage";
import type { Send, WorldHub } from "../ports/hub";
import { registerTraffic } from "./world/traffic";
import { registerSocial } from "./social";
import { registerSprint } from "./sprint";
import { registerWalk } from "./walk";
import { registerProfiles } from "./profiles";
import { registerRanking } from "./ranking";

interface CityOptions {
  bays: Placed[];
  courses: EventsFile["events"];
  drivers: Drivers;
  ranking: Ranking;
  damage: DamageLog;
  movement: Movement;
}
export class City {
  private readonly authority: Movement;
  private readonly drivers = new Map<string, Driver>();
  private readonly replay: ((send: Send) => void)[] = [];
  private markerTime = 0;
  private lastTick = 0;
  private tickInterval = 0;
  private tickCost = 0;
  private readonly viewingCars = new Set<string>();
  private readonly binaryCars = new Map<string, CarsEncoder>();
  private readonly cadence = new Map<string, NearbyCadence>();
  private readonly sentAt = new Map<string, number>();
  private social!: ReturnType<typeof registerSocial>;

  private sprint!: ReturnType<typeof registerSprint>;
  private walk!: ReturnType<typeof registerWalk>;
  private profiles!: ReturnType<typeof registerProfiles>;

  constructor(
    private readonly room: Room,
    options: CityOptions,
  ) {
    const { bays, courses } = options;
    this.authority = options.movement;
    const near = (id: string, x: number, z: number, radius: number) => {
      const p = this.drivers.get(id);
      return !!p && (p.x - x) ** 2 + (p.z - z) ** 2 <= radius ** 2;
    };
    const hub: WorldHub = {
      near,
      join: (callback) => this.replay.push(callback),
      on: (topic, handler) => {
        const schema = incoming[topic];
        this.room.onMessage(topic, (client, data: unknown) => {
          const result = schema.safeParse(data);
          if (result.success) handler(client.sessionId, result.data);
        });
      },
      broadcast: (topic, data) => this.room.broadcast(topic, data),
      nearby: (topic, data, x, z) => {
        for (const c of this.room.clients) if (near(c.sessionId, x, z, RANGE)) c.send(topic, data);
      },
    };
    registerDamage(hub, options.damage);
    registerTraffic(hub);
    registerCrowd(hub);
    this.social = registerSocial(
      room,
      (id) => this.sprint.busy(id),
      (sid, name) => this.profiles.name(sid, name),
    );
    this.profiles = registerProfiles(room, options.drivers, this.social.rename);
    registerRanking(room, options.ranking, this.profiles.playerId);
    this.sprint = registerSprint(room, courses, this.social, this.profiles);
    this.walk = registerWalk(room);
    room.onMessage("probe", (client, raw) => {
      const stamp = clock.safeParse(raw);
      if (stamp.success && this.tickInterval > 0) client.send("probe", [stamp.data, this.tickInterval, this.tickCost]);
    });
    room.onMessage("cars-binary", (client, raw) => {
      if (raw === 1) {
        this.binaryCars.set(client.sessionId, new CarsEncoder());
        this.cadence.delete(client.sessionId);
      }
    });
    room.onMessage("motion", (client, raw) => this.submit(client, raw, false, bays));
    room.onMessage("relocate", (client, raw) => this.submit(client, raw, true, bays));
  }

  private allowRelocation(id: string, driver: Driver, values: Motion[3]) {
    return (
      this.sprint.expectsGrid(id, values[0], values[2]) ||
      (canRelocate(driver, values[7]) && this.authority.canRelocate(id))
    );
  }

  private submit(client: Client, raw: unknown, relocate: boolean, bays: Placed[]) {
    const result = motion.safeParse(raw);
    if (result.success) this.place(client, result.data, relocate, bays);
  }

  private place(client: Client, proposal: Motion, relocate: boolean, bays: Placed[]) {
    const id = client.sessionId;
    const [x, , z] = proposal[3];
    let p = this.drivers.get(id);
    if (relocate && p && !p.spawn) {
      if (!this.allowRelocation(id, p, proposal[3])) return;
      this.social.forfeit(id);
      this.authority.remove(id);
      this.drivers.delete(id);
      p = undefined;
    }
    if (!p) {
      p = placeDriver(this.drivers, bays, x, z);
      this.drivers.set(id, p);
      if (p.spawn) client.send("spawn", p.spawn);
    }
    if (p.spawn && (p.x - x) ** 2 + (p.z - z) ** 2 > 9) return;
    p.spawn = undefined;
    if (relocate) this.sprint.relocate(id, x, z);
    this.submitMotion(id, proposal);
  }

  private submitMotion(id: string, proposal: Motion) {
    const sent = proposal[4];
    if (sent !== undefined) {
      this.sentAt.set(id, sent);
      proposal.pop();
    } else this.sentAt.delete(id);
    this.authority.submit(id, proposal, performance.now());
  }
  onJoin(client: Client) {
    client.send("clock", performance.now());
    this.social.join(client);
    for (const replay of this.replay) replay((topic, data) => client.send(topic, data));
  }
  onDrop(client: Client) {
    this.binaryCars.delete(client.sessionId);
    this.cadence.delete(client.sessionId);
    this.social.drop(client.sessionId);
  }
  onReconnect(client: Client) {
    this.onJoin(client);
    const driver = this.drivers.get(client.sessionId);
    if (driver?.spawn) client.send("spawn", driver.spawn);
    else if (driver?.motion) {
      // The server holds the car still while the connection is unavailable.
      const [x, y, z] = driver.motion[3];
      client.send("correction", [x, y, z, 0, 0, 0]);
    }
  }
  onLeave(client: Client) {
    this.walk.leave(client.sessionId);
    this.sprint.leave(client.sessionId);
    this.profiles.leave(client.sessionId);
    this.social.leave(client);
    this.authority.remove(client.sessionId);
    this.drivers.delete(client.sessionId);
    this.viewingCars.delete(client.sessionId);
    this.binaryCars.delete(client.sessionId);
    this.cadence.delete(client.sessionId);
    this.sentAt.delete(client.sessionId);
  }
  onDispose() {
    try {
      this.profiles.flush();
    } finally {
      this.authority.dispose();
    }
  }

  private sendCars(client: Client, visible: ReturnType<typeof nearbyCars>, viewer: Driver, now: number) {
    const encoder = this.binaryCars.get(client.sessionId);
    if (!encoder) return client.send("cars", visible);
    let cadence = this.cadence.get(client.sessionId);
    if (!cadence) this.cadence.set(client.sessionId, (cadence = new NearbyCadence()));
    client.send("cars-bin", encoder.encode(cadence.select(visible, viewer, now)));
  }

  publishCars() {
    const now = performance.now();
    this.sprint.tick(now);
    if (!this.room.clients.length) {
      this.lastTick = 0;
      return;
    }
    if (this.lastTick) this.tickInterval = now - this.lastTick;
    this.lastTick = now;
    this.authority.step((id, motion, correction) => {
      const p = this.drivers.get(id)!;
      if (p.motion) this.profiles.move(id, Math.hypot(motion[3][0] - p.x, motion[3][2] - p.z));
      p.motion = motion;
      p.x = motion[3][0];
      p.z = motion[3][2];
      this.social.advance(id, p.x, p.z);
      this.sprint.advance(id, p.x, p.z, now);
      if (correction) {
        const sent = this.sentAt.get(id);
        if (sent !== undefined) correction[6] = sent;
        this.room.clients.getById(id)?.send("correction", correction);
      }
    });

    const markers: Marker[] | null = now >= this.markerTime ? [] : null;
    const grid = groupCars(this.drivers, markers);
    if (markers) {
      this.markerTime = now + 500;
      this.room.broadcast("map", markers);
    }
    for (const c of this.room.clients) {
      const p = this.drivers.get(c.sessionId);
      if (!p?.motion) continue;

      const visible = nearbyCars(grid, c.sessionId, p);
      // Send one empty snapshot to remove the last remote collider, then stay silent.
      if (visible.length) this.viewingCars.add(c.sessionId);
      else if (!this.viewingCars.delete(c.sessionId)) continue;
      this.sendCars(c, visible, p, now);
    }
    this.tickCost = performance.now() - now;
  }
}
