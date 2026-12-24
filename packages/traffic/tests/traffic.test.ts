import { expect, test } from "bun:test";
import { Road, RoadMask } from "@arraona/traffic";

test("Road mask distinguishes adjacent parking and non-road pixels after streaming", () => {
  let loaded = false;
  const mask = new RoadMask((id) => (loaded && id === "0_0" ? Uint8Array.of(0b00001001) : undefined));
  expect(mask.at(-499.7, -499.9)).toBe(Road.Free);
  loaded = true;
  mask.forget();
  expect(mask.at(-499.7, -499.9)).toBe(Road.Bay);
  expect(mask.at(-499.4, -499.9)).toBe(Road.Off);
  expect(mask.at(-500.1, -499.9)).toBe(Road.Free);
});
