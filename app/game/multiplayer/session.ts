import { z } from "zod";

const KEY = "arraona-guest-session";
const tokenSchema = z
  .string()
  .length(43)
  .regex(/^[A-Za-z0-9_-]{43}$/);

export function sessionToken(): string | undefined {
  try {
    if (typeof localStorage === "undefined") return undefined;
    const token = tokenSchema.safeParse(localStorage.getItem(KEY));
    return token.success ? token.data : undefined;
  } catch {
    return undefined;
  }
}

export function saveSession(token: unknown): void {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) return;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(KEY, parsed.data);
  } catch {
    /* Storage may be unavailable or full. */
  }
}

export function withSessionLock<T>(fn: () => Promise<T>): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.locks) {
    return navigator.locks.request(KEY, fn).then((value) => value);
  }
  return fn();
}
