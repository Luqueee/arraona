import type { Room } from "@colyseus/sdk";
import { create } from "zustand";
import type { PersonState } from "../contracts";
import { runtime, useGame } from "../state";
import { INTERVAL, validated } from "./cityProtocol";
import { walkSnapshot, type Walk } from "./walkProtocol";

export interface Walker {
  id: string;
  person: string;
  mode: Walk["mode"];
  state: PersonState;
  before: Walk;
  after: Walk;
  received: number;
}
export const useWalk = create<{ walkers: readonly Walker[] }>(() => ({ walkers: [] }));
const nearby = new Map<string, Walker>();
const locations = new Map<string, Walk>();
let connection: Room | undefined;

/** Override a car-derived map location with the player's actual location. */
export function walkMarker(id: string): { x: number; z: number; heading: number } | undefined {
  const state = locations.get(id);
  if (!state || state.mode === "car") return undefined;
  const walker = nearby.get(id);
  return walker
    ? { x: walker.state.position[0], z: walker.state.position[2], heading: walker.state.heading }
    : { x: state.position[0], z: state.position[2], heading: state.heading };
}

export function sendWalk() {
  if (!connection) return;
  const { mode, person, car, drone } = runtime;
  const position = mode === "car" ? car.position : mode === "foot" ? person.position : drone.position;
  const [x, y, z, w] = car.quaternion;
  connection.send("walk", {
    person: useGame.getState().personId,
    mode,
    position,
    heading:
      mode === "car"
        ? Math.atan2(2 * (w * y + x * z), 1 - 2 * (x * x + y * y))
        : mode === "foot"
          ? person.heading
          : drone.heading,
    speed: mode === "foot" ? Math.max(0, person.speed) : 0,
    gait: mode === "foot" ? person.gait : "idle",
  });
}

export function connectWalk(room: Room): () => void {
  connection = room;
  const offNearby = room.onMessage(
    "walk:nearby",
    validated(walkSnapshot, (snapshot) => {
      const now = performance.now();
      const seen = new Set<string>();
      let changed = false;
      for (const [id, value] of snapshot) {
        seen.add(id);
        let peer = nearby.get(id);
        if (!peer) {
          peer = {
            id,
            person: value.person,
            mode: value.mode,
            state: {
              position: [...value.position],
              heading: value.heading,
              speed: value.speed,
              gait: value.gait,
              visible: value.mode === "foot",
            },
            before: value,
            after: value,
            received: now,
          };
          nearby.set(id, peer);
          changed = true;
        }
        if (peer.person !== value.person || peer.mode !== value.mode) changed = true;
        const jump =
          now - peer.received > 300 ||
          Math.hypot(peer.after.position[0] - value.position[0], peer.after.position[2] - value.position[2]) > 12;
        peer.before = jump ? value : peer.after;
        peer.after = value;
        peer.received = now;
        peer.person = value.person;
        peer.mode = value.mode;
      }
      for (const id of nearby.keys())
        if (!seen.has(id)) {
          nearby.delete(id);
          changed = true;
        }
      if (changed) useWalk.setState({ walkers: [...nearby.values()] });
    }),
  );
  const offMap = room.onMessage(
    "walk:map",
    validated(walkSnapshot, (snapshot) => {
      locations.clear();
      for (const [id, value] of snapshot) if (id !== room.sessionId) locations.set(id, value);
    }),
  );
  sendWalk();
  return () => {
    offNearby();
    offMap();
    if (connection !== room) return;
    connection = undefined;
    nearby.clear();
    locations.clear();
    useWalk.setState({ walkers: [] });
  };
}

export function animateWalkers() {
  const now = performance.now();
  for (const peer of nearby.values()) {
    const t = Math.min(1, (now - peer.received) / INTERVAL);
    const { before: a, after: b, state } = peer;
    for (let i = 0; i < 3; i++) state.position[i] = a.position[i]! + (b.position[i]! - a.position[i]!) * t;
    const delta = b.heading - a.heading;
    state.heading = a.heading + Math.atan2(Math.sin(delta), Math.cos(delta)) * t;
    state.speed = b.speed;
    state.gait = b.gait;
    state.visible = b.mode === "foot";
  }
}
