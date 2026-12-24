import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Database } from "bun:sqlite";
import { z } from "zod";

const tokenSchema = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]{43}$/);
const lifetime = 30 * 24 * 60 * 60 * 1000;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function createSessions(db: Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  )`);
  const lookup = db.query<{ id: string; name: string }, [string, number]>(
    `SELECT players.id, players.name FROM sessions JOIN players ON players.id = sessions.player_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
  );
  const refresh = db.query("UPDATE sessions SET expires_at = ? WHERE token_hash = ?");
  const insertPlayer = db.query("INSERT INTO players (id, name) VALUES (?, ?)");
  const insertSession = db.query("INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, ?)");
  const removeExpired = db.query("DELETE FROM sessions WHERE expires_at <= ?");

  const resume = db.transaction((value: unknown) => {
    const now = Date.now();
    const parsed = tokenSchema.safeParse(value);
    if (parsed.success) {
      const tokenHash = hash(parsed.data);
      const player = lookup.get(tokenHash, now);
      if (player) {
        refresh.run(now + lifetime, tokenHash);
        return { ...player, token: parsed.data };
      }
    }
    removeExpired.run(now);
    const id = randomUUID();
    const name = `Conductor ${id.slice(0, 8)}`;
    const token = randomBytes(32).toString("base64url");
    insertPlayer.run(id, name);
    insertSession.run(hash(token), id, now + lifetime);
    return { id, token, name };
  });

  return { resume };
}
