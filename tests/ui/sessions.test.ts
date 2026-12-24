import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createSessions } from "../../tools/multiplayer/sessions";

describe("guest sessions", () => {
  test("resumes a player without storing the bearer token", () => {
    const db = new Database(":memory:");
    try {
      db.exec("CREATE TABLE players (id TEXT PRIMARY KEY, name TEXT NOT NULL)");
      const sessions = createSessions(db);
      const guest = sessions.resume(undefined);
      expect(sessions.resume(guest.token)).toEqual(guest);
      expect(db.query<{ token_hash: string }, []>("SELECT token_hash FROM sessions").get()?.token_hash).not.toBe(
        guest.token,
      );
      db.query("UPDATE players SET name = ? WHERE id = ?").run("Ada", guest.id);
      expect(sessions.resume(guest.token).name).toBe("Ada");
    } finally {
      db.close();
    }
  });

  test("expired and malformed credentials create distinct guests", () => {
    const db = new Database(":memory:");
    try {
      db.exec("CREATE TABLE players (id TEXT PRIMARY KEY, name TEXT NOT NULL)");
      const sessions = createSessions(db);
      const guest = sessions.resume(null);
      db.query("UPDATE sessions SET expires_at = 0").run();
      expect(sessions.resume(guest.token).id).not.toBe(guest.id);
      expect(sessions.resume({ token: guest.token }).id).not.toBe(guest.id);
      expect(sessions.resume("x".repeat(10000)).id).not.toBe(guest.id);
    } finally {
      db.close();
    }
  });
});
