import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { StreetDamage } from "../../app/game/destruction/shared";
import { damage as damageSchema } from "../../app/game/multiplayer/cityProtocol";
import type { Send, WorldHub } from "./hub";

const FILE = resolve("data/multiplayer/street-damage.jsonl");
const BATCH = 256;

export function registerDamage(hub: WorldHub): void {
  const damage = new Map<string, StreetDamage>();
  const key = (item: StreetDamage) => `${item.cell}:${item.prop}`;
  mkdirSync(dirname(FILE), { recursive: true });
  let saved = "";
  try {
    saved = readFileSync(FILE, "utf8");
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
  }
  for (const line of saved.split("\n")) {
    if (!line) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      continue;
    }
    const result = damageSchema.safeParse(raw);
    if (!result.success) continue;
    const item = result.data;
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
    appendFileSync(FILE, `${JSON.stringify(item)}\n`);
    damage.set(id, item);
    hub.broadcast("damage", item);
  });
}
