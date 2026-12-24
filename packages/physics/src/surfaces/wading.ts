import type { CarSize } from "@arraona/shared";

/** Height of the water at a point of the map, or -Infinity where there is none. */
export type WaterLevel = (x: number, z: number) => number;

interface Vec {
  x: number;
  y: number;
  z: number;
}

const G = 9.81;
const DENSITY = 1000;
/** Share of its box with which a car displaces water before any gets in. */
const FILL = 0.45;
/** What is left of that once the cabin is full. */
const FLOODED_FILL = 0.12;
/** Seconds for the cabin to fill, and to drain again. */
const FLOODING = 18;
const DRAINING = 6;
/** Water stands this high at the doors before it comes in, metres above the floor. */
const SILL = 0.2;
/** Of the box under water, metres at most. */
const BOX = 1.1;
/** Drag coefficients of the body ahead and sideways, and of the wheels below it. */
const DRAG_AHEAD = 0.8;
const DRAG_ASIDE = 1.2;
const DRAG_WHEELS = 0.8;
/** Tread of both front wheels, metres: the rear ones follow in their track. */
const TREADS = 0.4;
/** The nose rides up before it brakes harder than this, m/s2. */
const HARDEST = 25;
/** How fast water calms rising and turning, 1/s with the floor well below the surface. */
const CALMING = 3;
/** Water this high over the ground at the nose reaches the air intake, metres, and below this one it is free again. */
const INTAKE = 0.62;
const INTAKE_FREE = 0.45;
/** Seconds under water before the engine dies, and out of it before it runs again. */
const GASPS = 0.4;
const DRIES = 2.5;

const CORNERS = [
  [-1, 1],
  [1, 1],
  [-1, -1],
  [1, -1],
] as const;

/** What water does to one car: it brakes, floats and floods it, and kills the engine. */
export class Wading {
  /** Water over the bottom of the tyres, metres: the mean of the four corners. */
  depth = 0;
  /** The engine has swallowed water. */
  drowned = false;
  private flooded = 0;
  private timer = 0;

  constructor(
    private readonly level: WaterLevel,
    private readonly size: CarSize,
    private readonly clearance: number,
    private readonly mass: number,
    /** About the car's right, up and forward axes, kg m2. */
    private readonly inertia: Vec,
  ) {}

  /** As the car was before it met any water. */
  dry() {
    this.depth = this.flooded = this.timer = 0;
    this.drowned = false;
  }

  /** Changes velocity `v` and spin `w` of the car at `p`, whose centre of mass is at `com`. */
  update(dt: number, p: Vec, com: Vec, right: Vec, up: Vec, forward: Vec, v: Vec, w: Vec) {
    const { size, clearance, mass, inertia } = this;
    const quarter = (size.width * size.length) / 4;
    const fill = FILL + (FLOODED_FILL - FILL) * this.flooded;
    let depth = 0;
    let nose = 0;
    let immersed = 0;
    let lift = 0;
    let tx = 0;
    let tz = 0;
    for (const [side, ahead] of CORNERS) {
      const across = side * size.width * 0.35;
      const along = ahead * size.length * 0.35;
      const x = p.x + right.x * across + forward.x * along;
      const y = p.y + right.y * across + forward.y * along;
      const z = p.z + right.z * across + forward.z * along;
      const over = Math.max(0, this.level(x, z) - y);
      if (over === 0) continue;
      depth += over / 4;
      if (ahead > 0) nose += over / 2;
      const under = Math.min(BOX, Math.max(0, over - clearance));
      immersed += under / 4;
      const push = DENSITY * G * quarter * under * fill;
      lift += push;
      tx -= (z - com.z) * push;
      tz += (x - com.x) * push;
    }
    this.depth = depth;
    this.flood(dt, immersed);
    this.choke(dt, nose);
    if (depth === 0) return;

    v.y += (lift / mass) * dt;
    const pitch = ((tx * right.x + tz * right.z) / inertia.x) * dt;
    const yaw = ((tx * up.x + tz * up.z) / inertia.y) * dt;
    const roll = (-(tx * forward.x + tz * forward.z) / inertia.z) * dt;
    const calm = Math.exp(-CALMING * Math.min(1, immersed / 0.3) * dt);
    w.x = (w.x + right.x * pitch + up.x * yaw - forward.x * roll) * calm;
    w.y = (w.y + right.y * pitch + up.y * yaw - forward.y * roll) * calm;
    w.z = (w.z + right.z * pitch + up.z * yaw - forward.z * roll) * calm;
    v.y *= calm;

    const ahead = v.x * forward.x + v.z * forward.z;
    const aside = v.x * right.x + v.z * right.z;
    const wheels = DRAG_WHEELS * TREADS * Math.min(depth, clearance);
    const slowed = this.slowing(dt, ahead, DRAG_AHEAD * size.width * immersed + wheels);
    const held = this.slowing(dt, aside, DRAG_ASIDE * size.length * immersed + wheels);
    v.x -= forward.x * slowed + right.x * held;
    v.z -= forward.z * slowed + right.z * held;
  }

  /** Speed lost to the drag of `area` in this step. */
  private slowing(dt: number, speed: number, area: number): number {
    const rate = (DENSITY * area * Math.abs(speed)) / (2 * this.mass);
    const lost = (speed * rate * dt) / (1 + rate * dt);
    return Math.max(-HARDEST * dt, Math.min(HARDEST * dt, lost));
  }

  private flood(dt: number, immersed: number) {
    if (immersed > SILL) this.flooded = Math.min(1, this.flooded + dt / FLOODING);
    else if (immersed === 0) this.flooded = Math.max(0, this.flooded - dt / DRAINING);
  }

  private choke(dt: number, nose: number) {
    const turning = this.drowned ? nose < INTAKE_FREE : nose > INTAKE;
    this.timer = turning ? this.timer + dt : 0;
    if (this.timer < (this.drowned ? DRIES : GASPS)) return;
    this.drowned = !this.drowned;
    this.timer = 0;
  }
}
