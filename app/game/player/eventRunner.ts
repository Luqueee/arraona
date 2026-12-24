import type { Checkpoint, DrivingEvent, EventRun, Placed } from "../contracts";
import type { EventResult } from "../state";
import type { EventRecord } from "./records";

export const COUNTDOWN = 3;
/** Delivery stops: how near and how slow. */
export const STOP_RADIUS = 6;
const STOP_SPEED = 3 / 3.6;
/** The gate forgives this much beyond each post. */
const GATE_MARGIN = 0.9;
/** Velocity lost in a knock before it counts, m/s, and the pause before the next one counts. */
const COLLISION_IMPACT = 1.5;
const COLLISION_PAUSE = 1;

/** What just happened, for sound and markers. */
export type EventSignal = "tick" | "go" | "checkpoint" | "lap" | "finish";

interface Point {
  x: number;
  z: number;
}

/** A place to put the car back on, and how high it was there. */
type Station = Placed & { y: number };

/**
 * Where the move from a to b crosses the gate, as a fraction of the move, or -1.
 * Only crossings in the direction the gate faces count.
 */
export function gateCrossing(gate: Checkpoint, a: Point, b: Point): number {
  // Signed distance past the gate line, and position along it.
  const fx = -Math.sin(gate.heading);
  const fz = -Math.cos(gate.heading);
  const before = (a.x - gate.x) * fx + (a.z - gate.z) * fz;
  const after = (b.x - gate.x) * fx + (b.z - gate.z) * fz;
  if (before > 0 || after <= 0) return -1;
  const t = before / (before - after);
  const x = a.x + (b.x - a.x) * t - gate.x;
  const z = a.z + (b.z - a.z) * t - gate.z;
  const along = x * -fz + z * fx;
  return Math.abs(along) <= gate.width / 2 + GATE_MARGIN ? t : -1;
}

/** One attempt at an event. Advances once per physics step and writes its numbers into `run`. */
export class EventRunner {
  phase: "countdown" | "running" | "finished" = "countdown";
  readonly splits: number[] = [];
  private collisionPause = 0;
  /** Height at which the last checkpoint was passed: a course may go over a bridge and under it. */
  private level = Infinity;

  constructor(
    readonly event: DrivingEvent,
    private readonly run: EventRun,
    private readonly best: EventRecord | null,
  ) {
    run.countdown = COUNTDOWN;
    run.time = 0;
    run.lap = 1;
    run.next = 0;
    run.distance = 0;
    run.delta = null;
    run.collisions = 0;
  }

  /** Call after every step with where the car was and is. */
  step(dt: number, from: Point, to: Point & { y: number }, speed: number, impact: number): EventSignal | null {
    const { run, event } = this;
    if (this.phase === "finished") return null;
    const target = event.checkpoints[run.next]!;
    run.distance = Math.hypot(target.x - to.x, target.z - to.z);
    if (this.phase === "countdown") {
      const shown = Math.ceil(run.countdown);
      run.countdown = Math.max(0, run.countdown - dt);
      if (run.countdown === 0) {
        this.phase = "running";
        return "go";
      }
      return Math.ceil(run.countdown) < shown || run.countdown === COUNTDOWN - dt ? "tick" : null;
    }

    this.collisionPause -= dt;
    if (impact > COLLISION_IMPACT && this.collisionPause <= 0) {
      run.collisions++;
      this.collisionPause = COLLISION_PAUSE;
    }

    let fraction = -1;
    if (event.kind !== "delivery") fraction = gateCrossing(target, from, to);
    else if (run.distance <= STOP_RADIUS && Math.abs(speed) < STOP_SPEED) fraction = 1;
    if (fraction < 0) {
      run.time += dt;
      return null;
    }

    const crossedAt = run.time + dt * fraction;
    this.splits.push(crossedAt);
    this.level = to.y;
    const reference = this.best?.splits[this.splits.length - 1];
    run.delta =
      this.best?.splits.length === event.laps * event.checkpoints.length && reference !== undefined
        ? crossedAt - reference
        : null;
    const lapDone = run.next === event.checkpoints.length - 1;
    if (lapDone && run.lap >= event.laps) {
      run.time = crossedAt;
      this.phase = "finished";
      return "finish";
    }
    run.time += dt;
    run.next = lapDone ? 0 : run.next + 1;
    if (lapDone) run.lap++;
    const next = event.checkpoints[run.next]!;
    run.distance = Math.hypot(next.x - to.x, next.z - to.z);
    return lapDone ? "lap" : "checkpoint";
  }

  /** Where to put the car back: the last checkpoint passed, or the start. */
  get lastCheckpoint(): Station {
    const { event, run, level } = this;
    const last = event.checkpoints.at(run.next - 1)!;
    const { x, z, heading } = run.next > 0 || run.lap > 1 ? last : event.start;
    return { x, y: level, z, heading };
  }

  result(record: boolean): EventResult {
    const { event, run } = this;
    const { gold, silver, bronze } = event.medals;
    const medal = run.time <= gold ? "gold" : run.time <= silver ? "silver" : run.time <= bronze ? "bronze" : null;
    return { eventId: event.id, time: run.time, collisions: run.collisions, medal, record };
  }
}
