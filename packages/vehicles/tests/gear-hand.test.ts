import { expect, test } from "bun:test";
import { Drivetrain, specOf } from "@arraona/vehicles";

const { engine, gearbox } = specOf("vallesa", null);

function change(hand: Drivetrain["hand"], gear: number, duration: number) {
  hand.begin(gear);
  const path = [];
  for (let i = 1; i <= 100; i++) {
    hand.update(0.01, Math.min(1, i / (duration * 100)), 0, Infinity);
    path.push({ ...hand.shift });
  }
  return path;
}

test("automatic holds D during upshifts and kickdown, but reaches for reverse", () => {
  const { hand } = new Drivetrain(engine, { ...gearbox, selector: "automatic" });
  hand.place(1);
  hand.update(0.2, 1, 0, 0.1);
  for (const gear of [2, 3, 1]) {
    const path = change(hand, gear, 0.4);
    expect(path.every((p) => p.hand === 0 && p.along === -1 && p.across === 0)).toBe(true);
  }
  const reverse = change(hand, -1, 0.12);
  expect(reverse.some((p) => p.hand === 1 && Math.abs(p.along) < 0.5)).toBe(true);
  expect(hand.shift).toMatchObject({ along: 1, hand: 0 });
  change(hand, 0, 0.12);
  expect(hand.shift.along).toBe(0);
});

test("a six-speed reverse gate sits beyond first, not on top of it", () => {
  const { hand } = new Drivetrain(engine, { ...gearbox, gears: [3.166, 2.05, 1.481, 1.166, 0.916, 0.725] });
  hand.place(1);
  const first = hand.shift.across;
  const path = change(hand, -1, 0.12);
  expect(path.some((p) => p.along === 0 && p.across < first)).toBe(true);
  expect(hand.shift.across).toBeLessThan(first);
  expect(hand.shift.hand).toBe(0);
});

test("a fast manual shift crosses the gate in neutral with the hand on the knob", () => {
  const { hand } = new Drivetrain(engine, gearbox);
  hand.place(2);
  const path = change(hand, 3, 0.12);
  expect(path.some((p) => p.across > -1 && p.across < 0 && p.along === 0)).toBe(true);
  for (let i = 1; i < path.length; i++) {
    const p = path[i]!,
      previous = path[i - 1]!;
    if (p.along !== previous.along || p.across !== previous.across) expect(p.hand).toBe(1);
  }
  expect(hand.shift).toMatchObject({ across: 0, along: 1, hand: 0 });
});
