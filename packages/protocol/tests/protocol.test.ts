import { expect, test } from "bun:test";
import { socialName, socialText } from "@arraona/protocol";

test("Chat trims names and rejects empty or oversized messages", () => {
  expect(socialName.parse("  Aina  ")).toBe("Aina");
  expect(socialText.safeParse("  ").success).toBe(false);
  expect(socialText.safeParse("a".repeat(200)).success).toBe(true);
  expect(socialText.safeParse("a".repeat(201)).success).toBe(false);
});
