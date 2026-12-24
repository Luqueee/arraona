import { INTERVAL, type Motion } from "@arraona/protocol";
import type { CarState } from "@arraona/shared";
import { Quaternion } from "three";

export function pack(c: CarState): Motion[3] {
  const [a, b, d, e] = c.wheels;
  return [
    ...c.position,
    ...c.quaternion,
    c.speed,
    c.brake,
    c.headlights ? 1 : 0,
    a!.drop,
    a!.spin,
    a!.steer,
    b!.drop,
    b!.spin,
    b!.steer,
    d!.drop,
    d!.spin,
    d!.steer,
    e!.drop,
    e!.spin,
    e!.steer,
  ];
}

export interface MotionSample {
  before: number[];
  after: number[];
  received: number;
}

export function advanceMotion(sample: MotionSample, next: number[], now: number) {
  const { before, after, received } = sample;
  const elapsed = now - received;
  const distanceSquared = (after[0]! - next[0]!) ** 2 + (after[1]! - next[1]!) ** 2 + (after[2]! - next[2]!) ** 2;
  // Never sweep a remote collider across a teleport or a stalled connection.
  if (elapsed > 300 || distanceSquared > 144) {
    for (let i = 0; i < next.length; i++) before[i] = next[i]!;
  } else if (elapsed >= INTERVAL) {
    sample.before = after;
  } else {
    // Early packets start at the current pose, not at the unreached target.
    const t = elapsed / INTERVAL;
    Quaternion.slerpFlat(before, 3, before, 3, after, 3, t);
    for (let i = 0; i < 3; i++) before[i] = before[i]! + t * (after[i]! - before[i]!);
    for (let i = 10; i < after.length; i++) before[i] = before[i]! + t * (after[i]! - before[i]!);
  }
  sample.after = next;
  sample.received = now;
}
