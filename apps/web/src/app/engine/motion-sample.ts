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
    Number(c.headlights) |
      (Number(c.highBeams) << 1) |
      (Number(c.fogLights) << 2) |
      (Number(c.signalLeft) << 3) |
      (Number(c.signalRight) << 4),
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
  duration: number;
  jitter: number;
}

export function advanceMotion(sample: MotionSample, next: number[], now: number) {
  const { before, after, received, duration } = sample;
  const elapsed = Math.max(0, now - received);
  const distanceSquared = (after[0]! - next[0]!) ** 2 + (after[1]! - next[1]!) ** 2 + (after[2]! - next[2]!) ** 2;
  // Never sweep a remote collider across a teleport or a stalled connection.
  if (elapsed > 300 || distanceSquared > 144) {
    for (let i = 0; i < next.length; i++) before[i] = next[i]!;
    sample.jitter = 0;
    sample.duration = INTERVAL;
  } else if (elapsed >= duration) {
    sample.before = after;
  } else {
    // Early packets start at the current pose, not at the unreached target.
    const t = elapsed / duration;
    Quaternion.slerpFlat(before, 3, before, 3, after, 3, t);
    for (let i = 0; i < 3; i++) before[i] = before[i]! + t * (after[i]! - before[i]!);
    for (let i = 10; i < after.length; i++) before[i] = before[i]! + t * (after[i]! - before[i]!);
  }
  if (elapsed <= 300 && distanceSquared <= 144) {
    // Smooth packet-spacing variation, bounded to avoid accumulating excessive latency.
    sample.jitter += (Math.abs(elapsed - INTERVAL) - sample.jitter) * 0.2;
    sample.duration = Math.min(250, Math.max(INTERVAL, elapsed) + sample.jitter * 0.25);
  }
  sample.after = next;
  sample.received = now;
}
