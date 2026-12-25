import { Euler, Quaternion } from "three";
import type { PerspectiveCamera } from "three";
import type { Vehicle } from "@arraona/physics";

/** Shake at full effect, radians. Trauma builds up with knocks and counts squared. */
const SPEED_SHAKE = 0.0016;
const RUMBLE_SHAKE = 0.0026;
const TRAUMA_SHAKE = 0.045;

/** Smooth noise in [-1, 1] from sines that never line up. */
const wobble = (t: number) => (Math.sin(t * 2.1) + Math.sin(t * 3.7 + 1.3) + Math.sin(t * 6.3 + 0.7)) / 3;

export class CameraShake {
  private trauma = 0;
  private time = 0;
  private beat = 0;
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly rotation = new Quaternion();

  jolt(impact: number) {
    if (impact > 0.6) this.trauma = Math.min(1, this.trauma + impact / 11);
  }

  update(dt: number, camera: PerspectiveCamera, vehicle: Vehicle | null, mounted: boolean) {
    this.time += dt;
    this.trauma = Math.max(0, this.trauma - dt * 1.7);
    // Above some 12 Hz a frame rate of 60 would alias, so fast surfaces shake at their limit.
    this.beat += Math.min(12, vehicle?.rumbleRate ?? 0) * 2 * Math.PI * dt;
    const pace = vehicle ? Math.min(1, Math.abs(vehicle.speed) / 44) : 0;
    const share = mounted ? 0.6 : 1;
    const speed = SPEED_SHAKE * pace * pace * share;
    const rumble = RUMBLE_SHAKE * (vehicle?.rumble ?? 0) * share;
    const knock = TRAUMA_SHAKE * this.trauma * this.trauma;
    if (speed + rumble + knock < 1e-5) return;
    const { time: t, beat } = this;
    const x = speed * wobble(t * 7.3) + rumble * Math.sin(beat) + knock * wobble(t * 11 + 40);
    const y = speed * wobble(t * 6.1 + 9) + rumble * 0.4 * Math.sin(beat * 0.73 + 1) + knock * wobble(t * 10 + 80);
    const z =
      speed * 0.7 * wobble(t * 5.2 + 21) + rumble * 0.6 * Math.sin(beat * 0.61 + 2) + knock * 0.8 * wobble(t * 9 + 5);
    camera.quaternion.multiply(this.rotation.setFromEuler(this.euler.set(x, y, z)));
  }
}
