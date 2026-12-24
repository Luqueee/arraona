import type { TrafficCar } from "../contracts";
import type { Output } from "../multiplayer/cityProtocol";
import { listen, sendEvent, worldConnected } from "../multiplayer/world";
import { whereabouts } from "../state";
import type { Simulation } from "./traffic";

const PERIOD = 250;
const EXPIRE = 1500;
const RANGE = 120;

type Frame = Output["traffic:frame"];

/** Nearby players elect one simulation; its pooled cars and crash results are shared with the others. */
export function syncTraffic(cars: TrafficCar[], simulation: Simulation) {
  const id = crypto.randomUUID();
  const peers = new Map<string, { frame: Frame; received: number }>();
  let leader: string = id;
  let next = 0;
  let following = false;
  const stopFrames = listen("traffic:frame", (frame: Frame) => {
    if (frame.id === id) return;
    const [x, , z] = whereabouts();
    if (Math.hypot(frame.x - x, frame.z - z) > RANGE + 20) return;
    peers.set(frame.id, { frame, received: performance.now() });
  });
  const stopImpacts = listen("traffic:impact", (impact) => {
    if (impact.leader === id && leader === id) simulation.remoteImpact(impact.slot, impact.car, impact.knock);
  });

  return {
    step(dt: number) {
      const now = performance.now();
      const [x, , z] = whereabouts();
      leader = id;
      if (worldConnected()) {
        for (const [other, peer] of peers) {
          if (now - peer.received > EXPIRE) {
            peers.delete(other);
            continue;
          }
          if (other < leader && Math.hypot(peer.frame.x - x, peer.frame.z - z) <= RANGE) leader = other;
        }
      } else peers.clear();
      const peer = leader !== id ? peers.get(leader) : undefined;
      const remote = peer?.frame.cars;
      if (leader === id) {
        if (following) simulation.takeOver();
        following = false;
        simulation.step(dt);
      } else {
        following = true;
        if (remote && peer) simulation.followTraffic(remote, Math.min((now - peer.received) / 1000, 0.5));
        else simulation.updateLights();
      }
      if (worldConnected() && now >= next) {
        next = now + PERIOD;
        sendEvent("traffic:frame", { id, x, z, cars });
      }
    },
    impact(slot: number, knock: number) {
      if (leader === id || !worldConnected()) return;
      const car = cars[slot];
      if (!car || knock < 0.7) return;
      const [x, , z] = whereabouts();
      sendEvent("traffic:impact", { leader, slot, car, knock, x, z });
    },
    dispose() {
      stopFrames();
      stopImpacts();
    },
  };
}
