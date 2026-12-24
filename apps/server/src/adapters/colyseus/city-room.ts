import { Room, type Client } from "@colyseus/core";
import { CITY, CAPACITY, INTERVAL } from "@arraona/protocol";
import type { City } from "../../application/city";
import type { Room as Transport } from "../../ports/room";
export function cityRoom(create: (room: Transport) => { city: City; close: () => void }) {
  return class Sabadell extends Room {
    maxClients = CAPACITY;
    autoDispose = false;
    private session!: ReturnType<typeof create>;
    onCreate() {
      this.roomId = CITY;
      this.maxMessagesPerSecond = 90;
      this.session = create(this);
      this.setSimulationInterval(() => this.session.city.publishCars(), INTERVAL);
    }
    onJoin(client: Client) {
      this.session.city.onJoin(client);
    }
    onDrop(client: Client) {
      this.session.city.onDrop(client);
      this.allowReconnection(client, 15);
    }
    onReconnect(client: Client) {
      this.session.city.onReconnect(client);
    }
    onLeave(client: Client) {
      this.session.city.onLeave(client);
    }
    onDispose() {
      this.session?.close();
    }
  };
}
