import type { WorldHub } from "../../ports/hub";

/** Traffic is simulated by a nearby client; relay bounded snapshots and collision results. */
export function registerTraffic(hub: WorldHub) {
  const identities = new Map<string, { sender: string; received: number }>();
  const frames = new Map<string, number>();
  hub.on("traffic:frame", (sender, data) => {
    if (!hub.near(sender, data.x, data.z, 80)) return;
    const now = Date.now();
    const identity = identities.get(data.id);
    if (identity && identity.sender !== sender && now - identity.received < 5000) return;
    if (now - (frames.get(sender) ?? 0) < 150) return;
    for (const [id, entry] of identities) if (now - entry.received > 5000) identities.delete(id);
    for (const [id, received] of frames) if (now - received > 5000) frames.delete(id);
    identities.set(data.id, { sender, received: now });
    frames.set(sender, now);
    hub.nearby("traffic:frame", data, data.x, data.z);
  });
  hub.on("traffic:impact", (sender, data) => {
    if (!hub.near(sender, data.x, data.z, 80) || Math.hypot(data.car.x - data.x, data.car.z - data.z) > 100) return;
    hub.nearby("traffic:impact", data, data.x, data.z);
  });
}
