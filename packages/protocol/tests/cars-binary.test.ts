import { expect, test } from "bun:test";
import { CarsDecoder, CarsEncoder, type Snapshot } from "@arraona/protocol";

const sample = (): Snapshot => [
  [
    "peer",
    [
      "vallesa",
      null,
      "#123456",
      [123.456, 2, -50, 0, 0, 0, 1, 21.123, 0.1, 1, 0, 2.34, 0, 0, 2.34, 0, 0, 2.34, 0, 0, 2.34, 0],
    ],
  ],
];

test("quantized deltas preserve membership, metadata and changed fields", () => {
  const encoder = new CarsEncoder();
  const decoder = new CarsDecoder();
  const snapshot = sample();
  const first = encoder.encode(snapshot);
  const decoded = decoder.decode(first)!;
  expect(decoded[0]![0]).toBe("peer");
  expect(decoded[0]![1][3][0]).toBeCloseTo(123.456, 2);
  snapshot[0]![1][3][0] += 1;
  snapshot[0]![1][2] = "#abcdef";
  const delta = encoder.encode(snapshot);
  expect(delta.length).toBeLessThan(first.length);
  const updated = decoder.decode(delta)![0]![1];
  expect(updated[2]).toBe("#abcdef");
  expect(updated[3][0]).toBeCloseTo(124.456, 2);
  expect(decoded[0]![1][3][0]).toBeCloseTo(123.456, 2);
  expect(decoder.decode(encoder.encode([]))).toEqual([]);
  expect(decoder.decode(encoder.encode(snapshot))![0]![0]).toBe("peer");
});

test("replacing a peer at constant occupancy forgets its previous delta baseline", () => {
  const encoder = new CarsEncoder();
  const decoder = new CarsDecoder();
  const frame = sample();
  const first = decoder.decode(encoder.encode(frame))!;
  frame[0]![0] = "second";
  expect(decoder.decode(encoder.encode(frame))![0]![0]).toBe("second");
  frame[0]![0] = "peer";
  frame[0]![1][3][21] = -0.5;
  const last = decoder.decode(encoder.encode(frame))!;
  expect(last[0]![1][3][21]).toBe(-0.5);
  expect(first[0]![1][3][21]).toBe(0);
  expect(decoder.decode(encoder.encode([frame[0]!, frame[0]!]))).toBeUndefined();
});

test("invalid, truncated and out-of-order packets reset the decoder", () => {
  const encoder = new CarsEncoder();
  const decoder = new CarsDecoder();
  const first = encoder.encode(sample());
  const second = encoder.encode(sample());
  expect(decoder.decode(second)).toBeUndefined();
  expect(decoder.decode(first)).toBeDefined();
  expect(decoder.decode(second.subarray(0, second.length - 1))).toBeUndefined();
  expect(decoder.decode(first)).toBeDefined();
  const invalid = encoder.encode(sample());
  invalid[4] = 255;
  expect(decoder.decode(invalid)).toBeUndefined();
  decoder.reset();
  expect(decoder.decode(first)).toBeDefined();
});
