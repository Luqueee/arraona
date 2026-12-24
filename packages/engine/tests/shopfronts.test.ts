import { expect, test } from "bun:test";
import { surveyedFront } from "../src/world/buildings/shopfronts";
import { makeFrame } from "../src/world/buildings/writers";

const id = "5702028DG2050B.8";
const frame = makeFrame(142.66, 57.51, 143.83, 45.26);
const anchor = (u: number, category: number) => [frame.x + frame.tx * u, frame.z + frame.tz * u, category];

test("shops in the same four-metre bay retain both signs in street order, including slot zero", () => {
  const a = anchor(1, 0),
    b = anchor(3, 22);
  for (const points of [
    [a, b],
    [b, a],
  ]) {
    const front = surveyedFront(id, frame, 3.8, points)!;
    expect(front.bands.map((band) => band.sign)).toEqual([0, 22]);
    expect(front.bands[0]!.end).toBeLessThan(front.bands[1]!.start);
  }
});
test("ambiguous anchors, an unrelated edge or a changed footprint leave the procedural front intact", () => {
  const a = anchor(1, 0);
  for (const points of [[], [a], [a, a], [a, [0, 0, 22]], [a, anchor(3, 4), anchor(10, 22)]])
    expect(surveyedFront(id, frame, 4, points)).toBeUndefined();
  expect(surveyedFront(id, makeFrame(143.83, 45.26, 142.66, 57.51), 4)).toBeUndefined();
  expect(surveyedFront("5802809DG2050B.1", makeFrame(177.88, 4.49, 180.84, 2.75), 4)).toBeUndefined();
  expect(surveyedFront("5802809DG2050B.1", makeFrame(174.17, 2.55, 175, 3), 4)).toBeUndefined();
  expect(
    surveyedFront("5998017DF2959H.4", makeFrame(274.86, 380.95, 277.58, 388.8), 3, [[277.24, 387.8, 27]]),
  ).toBeUndefined();
});
