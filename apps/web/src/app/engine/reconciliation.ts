import type { Vehicle } from "@arraona/physics";
import type { Correction } from "@arraona/protocol";
import { Vector3 } from "three";

// The local simulation keeps integrating controls. Only the residual position
// error is spread over frames; collision impulses take effect immediately.
export class Reconciliation {
  private readonly residual = new Vector3();
  private readonly target = new Vector3();
  private pending?: Correction;
  private latest = 0;
  private previous = 0;

  reset(now: number) {
    this.latest = this.previous = now;
    this.pending = undefined;
    this.residual.setScalar(0);
  }

  receive(packet: Correction) {
    const sent = packet[6];
    if (sent !== undefined && sent < this.latest) return;
    if (sent !== undefined) this.latest = sent;
    this.pending = packet;
  }

  apply(body: Vehicle["body"], now: number) {
    const dt = now - this.previous;
    this.previous = now;
    if (!this.pending && !this.residual.lengthSq()) return;
    const position = body.translation();
    if (this.pending) {
      const [x, y, z, vx, vy, vz, sent] = this.pending;
      this.pending = undefined;
      // Rapier owns suspension and gravity locally. Predict only on the road plane.
      const age = Math.min(0.2, Math.max(0, now - (sent ?? now)) / 1000);
      const lead = age / Math.max(1, (Math.hypot(vx, vz) * age) / 4);
      this.residual.set(x + vx * lead, y, z + vz * lead).sub(position);
      body.setLinvel(this.target.set(vx, vy, vz), true);
    }
    const squared = this.residual.lengthSq();
    const blend = squared >= 1 || squared < 0.000001 ? 1 : 1 - Math.exp(-dt / 45);
    body.setTranslation(this.target.copy(position).addScaledVector(this.residual, blend), true);
    this.residual.multiplyScalar(1 - blend);
  }
}
