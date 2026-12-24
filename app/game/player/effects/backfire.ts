import type { CarDynamics } from "../../contracts";

type BackfireSpec = CarDynamics["engine"]["backfire"];

/** Below these revs nothing is left to burn. */
const COLD_REVS = 2200;
const FIRST_POP = [0.05, 0.13] as const;
/** Pops grow further apart along a burst, by up to this many seconds. */
const LIFT_GAP = [0.045, 0.16] as const;
const LIFT_SPREAD = 0.14;
const LIMITER_GAP = [0.045, 0.08] as const;

const between = ([least, most]: readonly [number, number]) => least + (most - least) * Math.random();

/** Decides every pop of the exhaust. Sound and flame both play what it leaves in `pops`. */
export class Backfire {
  /** Strengths of the pops since the last frame. Whoever plays them empties it. */
  readonly pops: number[] = [];
  private left = 0;
  private planned = 1;
  private wait = 0;
  private kind: "lift" | "limiter" = "lift";
  private revs = 1;

  constructor(readonly spec: BackfireSpec) {}

  lift(rpm: number) {
    const { from, chance, pops } = this.spec;
    if (rpm < from || Math.random() > chance) return;
    this.planned = this.left = Math.round(between(pops));
    this.wait = between(FIRST_POP);
    this.kind = "lift";
    this.revs = rpm;
  }

  upshift(rpm: number) {
    const { from, upshift } = this.spec;
    if (upshift === 0 || rpm < from) return;
    this.left = 0;
    this.pops.push(upshift * (0.85 + 0.15 * Math.random()));
  }

  /** The limiter has just cut the ignition. */
  cut() {
    if (this.spec.limiter === 0) return;
    this.planned = this.left = 2 + Math.floor(2 * Math.random());
    this.wait = 0;
    this.kind = "limiter";
  }

  quiet() {
    this.left = 0;
    this.pops.length = 0;
  }

  update(dt: number, rpm: number, throttle: number) {
    if (this.left === 0) return;
    if (this.kind === "lift" && throttle > 0.3) this.left = 0;
    this.wait -= dt;
    if (this.left === 0 || this.wait > 0) return;
    this.left--;
    if (this.kind === "limiter") {
      this.pops.push(this.spec.limiter * (0.6 + 0.4 * Math.random()));
      this.wait = between(LIMITER_GAP);
      return;
    }
    const hot = Math.min(1, Math.max(0, (rpm - COLD_REVS) / (this.revs - COLD_REVS)));
    const strength = between(this.spec.strength) * hot;
    if (strength > 0.04) this.pops.push(strength);
    this.wait = between(LIFT_GAP) + LIFT_SPREAD * (1 - this.left / this.planned) * Math.random();
  }
}
