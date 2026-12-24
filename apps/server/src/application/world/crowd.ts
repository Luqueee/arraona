import type { WorldHub } from "../../ports/hub";
import type { Output } from "@arraona/protocol";
type CrowdState = Output["crowd:state"];

const LEASE = 1500;
const distance = (a: CrowdState, b: CrowdState) =>
  (a.position[0] - b.position[0]) ** 2 + (a.position[2] - b.position[2]) ** 2;

/** Nearby clients share the first live simulation of each resident. Distant crowds remain independent. */
export function registerCrowd(hub: WorldHub) {
  const states = new Map<string, { sender: string; state: CrowdState; at: number }>();
  const sources = new Map<string, { sender: string; at: number }>();
  const prune = (now: number) => {
    for (const [key, entry] of states) if (now - entry.at > LEASE) states.delete(key);
    for (const [source, entry] of sources) if (now - entry.at > LEASE) sources.delete(source);
  };
  hub.on("crowd:state", (sender, data) => {
    const now = Date.now();
    prune(now);
    residents: for (const state of data) {
      if (!hub.near(sender, state.position[0], state.position[2], 100)) continue;
      const source = sources.get(state.source);
      if (source && source.sender !== sender) continue;
      const key = `${sender}:${state.id}`;
      for (const entry of states.values()) {
        if (entry.sender !== sender && entry.state.id === state.id && distance(entry.state, state) < 120 ** 2)
          continue residents;
      }
      sources.set(state.source, { sender, at: now });
      states.set(key, { sender, state, at: now });
      hub.nearby("crowd:state", state, state.position[0], state.position[2]);
    }
  });
  hub.on("crowd:impact", (sender, data) => {
    const now = Date.now();
    prune(now);
    for (const { state } of states.values()) {
      if (state.source !== data.source || state.id !== data.id) continue;
      const [x, , z] = data.vehicle;
      if (!hub.near(sender, state.position[0], state.position[2], 100)) return;
      if ((x - state.position[0]) ** 2 + (z - state.position[2]) ** 2 > 15 ** 2) return;
      hub.nearby("crowd:impact", data, x, z);
      return;
    }
  });
}
