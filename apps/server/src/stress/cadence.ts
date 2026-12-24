// Fixed 0.1 ms bins keep client memory independent of test duration.
export class Cadence {
  private readonly bins = new Uint32Array(10001);
  private count = 0;
  private maximum = 0;

  record(ms: number) {
    const index = Math.min(this.bins.length - 1, Math.round(ms * 10));
    this.bins[index] = this.bins[index]! + 1;
    this.maximum = Math.max(this.maximum, ms);
    this.count++;
  }

  private percentile(p: number) {
    let target = Math.ceil(this.count * p);
    if (!target) return "n/a";
    for (let i = 0; i < this.bins.length - 1; i++) {
      target -= this.bins[i]!;
      if (target <= 0) return (i / 10).toFixed(1);
    }
    return ">=1000";
  }

  summary() {
    return `${this.count} intervals · p50 ${this.percentile(0.5)} ms · p95 ${this.percentile(0.95)} ms · p99 ${this.percentile(0.99)} ms · max ${this.maximum.toFixed(1)} ms`;
  }

  reset() {
    this.bins.fill(0);
    this.count = this.maximum = 0;
  }
}
