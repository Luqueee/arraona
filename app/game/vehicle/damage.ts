import { type Matrix4, Vector3 } from "three";
import type { ParkedCar } from "../player/spawn";
import { type Hit, type HitSide, onHit } from "../player/hits";
import type { Knock } from "./bodywork";

const repairs = new Set<() => void>();

/** Puts the bodywork of the player's car right. */
export function repairPlayerCar(): void {
  for (const repair of repairs) repair();
}

export function onRepairPlayerCar(repair: () => void): () => void {
  repairs.add(repair);
  return () => repairs.delete(repair);
}

/** Knocks one listener can note down between two frames. */
const ROOM = 16;
/** Half the width over half the height of the front of a car, and of whatever is taller than a car. */
const LOW = 1.3;
const TALL = 0.2;

/** A knock on one car, in map coordinates. */
interface Note extends Knock {
  /** Traffic slot. */
  index: number;
  parked: ParkedCar | null;
}

/** Notes down inside the physics step what happened to some cars, for the frame to deal with. */
export class HitLog {
  private readonly notes: Note[] = Array.from({ length: ROOM }, () => ({
    x: 0,
    y: 0,
    z: 0,
    dx: 0,
    dy: 0,
    dz: 0,
    radius: 0,
    flatness: 1,
    speed: 0,
    index: -1,
    parked: null,
  }));
  private count = 0;

  /** @param mass of these cars, kg. */
  constructor(
    private readonly body: HitSide["body"],
    private readonly mass: number,
  ) {}

  /** @returns how to stop listening. */
  listen(): () => void {
    return onHit((hit) => {
      if (hit.a.body === this.body) this.note(hit, hit.a, hit.b, 1);
      if (hit.b.body === this.body) this.note(hit, hit.b, hit.a, -1);
    });
  }

  private note(hit: Hit, mine: HitSide, other: HitSide, sign: 1 | -1) {
    // The road under a car does not dent its sides.
    if (this.count === ROOM || (other.body === "ground" && Math.abs(hit.ny) > 0.5)) return;
    const note = this.notes[this.count++]!;
    note.x = hit.x;
    note.y = hit.y;
    note.z = hit.z;
    note.dx = hit.nx * sign;
    note.dy = hit.ny * sign;
    note.dz = hit.nz * sign;
    note.radius = Math.max(0.05, other.radius);
    note.flatness = other.material === "car" ? LOW : TALL;
    note.speed = Math.min(hit.speed, hit.impulse / this.mass);
    note.index = mine.index;
    note.parked = mine.parked;
  }

  drain(visit: (note: Readonly<Note>) => void) {
    for (let i = 0; i < this.count; i++) {
      visit(this.notes[i]!);
      this.notes[i]!.parked = null;
    }
    this.count = 0;
  }
}

const point = new Vector3();
const way = new Vector3();
const knock: Knock = { x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0, radius: 0, flatness: 1, speed: 0 };

/** The knock in the frame of a car, given the inverse of its pose. The same object every time. */
export function inCarFrame(note: Readonly<Knock>, inverse: Matrix4): Knock {
  point.set(note.x, note.y, note.z).applyMatrix4(inverse);
  way.set(note.dx, note.dy, note.dz).transformDirection(inverse);
  knock.x = point.x;
  knock.y = point.y;
  knock.z = point.z;
  knock.dx = way.x;
  knock.dy = way.y;
  knock.dz = way.z;
  knock.radius = note.radius;
  knock.flatness = note.flatness;
  knock.speed = note.speed;
  return knock;
}
