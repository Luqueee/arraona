import type { StreetDamage } from "@arraona/simulation";
import type { DamageLog } from "../../ports/damage-log";
import type { Send, WorldHub } from "../../ports/hub";
const BATCH = 256;

export function registerDamage(hub: WorldHub, log: DamageLog): void {
  const damage = new Map<string, StreetDamage>();
  const key = (item: StreetDamage) => `${item.cell}:${item.prop}`;
  for (const item of log.read()) {
    const old = damage.get(key(item));
    if (!old || old.stage < item.stage) damage.set(key(item), item);
  }

  const replay = (send: Send) => {
    let batch: StreetDamage[] = [];
    for (const item of damage.values()) {
      batch.push(item);
      if (batch.length === BATCH) {
        send("damage:batch", batch);
        batch = [];
      }
    }
    if (batch.length) send("damage:batch", batch);
  };
  hub.join(replay);
  hub.on("damage", (sender, item: StreetDamage) => {
    if (!hub.near(sender, item.x, item.z, 20)) return;
    const id = key(item);
    const old = damage.get(id);
    if (old && old.stage >= item.stage) return;
    log.append(item);
    damage.set(id, item);
    hub.broadcast("damage", item);
  });
}
