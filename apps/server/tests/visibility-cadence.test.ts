import { expect, test } from "bun:test";
import { CarsDecoder, CarsEncoder, type Motion, type Snapshot } from "@arraona/protocol";
import { NearbyCadence } from "../src/domain/visibility";

function car(x: number): Motion {
  return ["vallesa", null, "#123456", [x, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]];
}

test("near updates stay immediate while far poses retain membership and refresh", () => {
  const cadence = new NearbyCadence();
  const encoder = new CarsEncoder();
  const decoder = new CarsDecoder();
  const viewer = { x: 0, z: 0 };
  const near = car(115),
    far = car(200);
  const visible: Snapshot = [
    ["near", near],
    ["far", far],
  ];
  const send = (time: number) => decoder.decode(encoder.encode(cadence.select(visible, viewer, time)))!;
  expect(send(0).map(([id]) => id)).toEqual(["near", "far"]);
  near[3][0] = 116;
  far[3][0] = 201;
  const held = send(50);
  expect(held[0]![1][3][0]).toBe(116);
  expect(held[1]![1][3][0]).toBe(200);
  expect(send(200)[1]![1][3][0]).toBe(201);
  visible.splice(1, 1);
  expect(send(250).map(([id]) => id)).toEqual(["near"]);
  far[3][0] = 202;
  visible.push(["far", far]);
  expect(send(300)[1]![1][3][0]).toBe(202);
  far[2] = "#abcdef";
  expect(send(350)[1]![1][2]).toBe("#abcdef");
  viewer.x = 100;
  far[3][0] = 203;
  expect(send(400)[1]![1][3][0]).toBe(203);
});
