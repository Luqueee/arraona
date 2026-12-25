import { Vector3 } from "three";
import type { Vehicle } from "@arraona/physics";

// Critically damped neck response. Filter velocity changes before limiting travel so
// the same physics tick sampled twice by the renderer does not produce a second kick.
const RATE = 15;

export class HeadMotion {
  readonly offset = new Vector3();
  private readonly last = new Vector3();
  private readonly impulse = new Vector3();
  private readonly load = new Vector3();
  private tracking = false;

  reset() {
    this.tracking = false;
  }

  update(dt: number, { velocity, forward, right, up }: Vehicle) {
    if (!this.tracking || dt > 0.2) {
      this.tracking = true;
      this.last.copy(velocity);
      this.impulse.set(0, 0, 0);
      this.load.set(0, 0, 0);
      return this.offset.set(0, 0, 0);
    }
    if (dt <= 0) return this.offset;
    // Exact two-pole filter for constant acceleration over this frame. Keep history
    // in world space so a steady-speed bend still produces lateral acceleration.
    const t = RATE * dt;
    const decay = Math.exp(-t);
    const acceleration = this.last.sub(velocity).multiplyScalar(1 / dt);
    this.load
      .multiplyScalar(decay)
      .addScaledVector(this.impulse, t * decay)
      .addScaledVector(acceleration, 1 - (1 + t) * decay);
    this.impulse.multiplyScalar(decay).addScaledVector(acceleration, 1 - decay);
    this.last.copy(velocity);
    // Stay inside the seat and mirror activation radius even under combined loads.
    return this.offset.set(
      0.042 * Math.tanh(this.load.dot(right) / 9.81),
      0.018 * Math.tanh(this.load.dot(up) / 9.81),
      -0.038 * Math.tanh(this.load.dot(forward) / 9.81),
    );
  }
}
