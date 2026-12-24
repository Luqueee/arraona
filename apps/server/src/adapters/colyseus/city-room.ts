import { Room, type Client } from "@colyseus/core";
import { CITY, CAPACITY, INTERVAL } from "@arraona/protocol";
import type { City } from "../../application/city";
import type { Room as Transport } from "../../ports/room";
import type { Observatory } from "../../application/observatory";
export function cityRoom(monitor: Observatory, create: (room: Transport) => { city: City; close: () => void }) {
  return class Sabadell extends Room {
    maxClients = CAPACITY;
    autoDispose = false;
    private session!: ReturnType<typeof create>;
    onCreate() {
      this.roomId = CITY;
      this.maxMessagesPerSecond = 90;
      this.session = create(this);
      this.onMessage("telemetry", (client, data: unknown) => monitor.accept(client.sessionId, data));
      this.setSimulationInterval(() => this.session.city.publishCars(), INTERVAL);
    }
    onJoin(client: Client) {
      this.session.city.onJoin(client);
      monitor.join(client.sessionId);
    }
    onDrop(client: Client) {
      this.session.city.onDrop(client);
      monitor.connection(client.sessionId, "drop");
      this.allowReconnection(client, 15);
    }
    onReconnect(client: Client) {
      this.session.city.onReconnect(client);
      monitor.connection(client.sessionId, "reconnect");
    }
    onLeave(client: Client) {
      this.session.city.onLeave(client);
      monitor.connection(client.sessionId, "leave");
    }
    onDispose() {
      this.session?.close();
    }
  };
}
