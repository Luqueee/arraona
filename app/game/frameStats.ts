export interface Distribution {
  samples: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

/** Takes ownership of the sample order. Nearest-rank percentiles, in milliseconds. */
export function distribution(values: number[]): Distribution {
  values.sort((a, b) => a - b);
  const samples = values.length;
  const rank = (percent: number) => values[Math.ceil((samples * percent) / 100) - 1] ?? null;
  return { samples, p50: rank(50), p95: rank(95), p99: rank(99) };
}

export class FrameWindow {
  private readonly intervals: number[] = [];
  private previous: number | undefined;
  private slow = 0;

  push(now: number) {
    if (this.previous !== undefined) {
      const elapsed = now - this.previous;
      this.intervals.push(elapsed);
      if (elapsed > 1000 / 60) this.slow++;
    }
    this.previous = now;
    return this.intervals.length;
  }

  finish() {
    return {
      intervals: distribution(this.intervals),
      overBudgetRatio: this.slow / (this.intervals.length || 1),
    };
  }
}
