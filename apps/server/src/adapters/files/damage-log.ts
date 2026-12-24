import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { DamageLog } from "../../ports/damage-log";
import { damage as damageSchema } from "@arraona/protocol";
const FILE = resolve("data/multiplayer/street-damage.jsonl");
export const damageLog: DamageLog = {
  *read() {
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
      yield result.data;
    }
  },
  append(item) {
    appendFileSync(FILE, JSON.stringify(item) + "\n");
  },
};
