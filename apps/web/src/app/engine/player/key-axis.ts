/** A tap moves a pedal or steering wheel quickly at first; full travel takes holding the key. */
export class KeyAxis {
  value = 0;
  private held = 0;

  constructor(
    private readonly quickTravel: number,
    private readonly quickRate: number,
    private readonly slowRate: number,
    private readonly releaseRate: number,
  ) {}

  update(dt: number, target: number): number {
    if (this.value * target < 0) this.reset();
    const { value } = this;
    if (target === 0) {
      this.held = 0;
      const step = this.releaseRate * dt;
      this.value = Math.abs(value) <= step ? 0 : value - Math.sign(value) * step;
    } else {
      this.held += dt;
      const rate = Math.abs(value) < this.quickTravel ? this.quickRate : this.slowRate * (1 + 2.5 * this.held);
      this.value = Math.sign(target) * Math.min(Math.abs(target), Math.abs(value) + rate * dt);
    }
    return this.value;
  }

  reset() {
    this.value = this.held = 0;
  }
}
