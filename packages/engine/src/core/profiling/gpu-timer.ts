import { distribution, type Distribution } from "./frame-stats";

export type GpuReport = {
  available: boolean;
  pending: number;
  discarded: number;
  omitted: number;
  ms: Distribution;
};

const MAX_QUERIES = 8;

type TimerExtension = {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
};

export class GpuTimer {
  private readonly extension: TimerExtension | null;
  private readonly queries: WebGLQuery[] = [];
  private readonly pending: WebGLQuery[] = [];
  private readonly free: WebGLQuery[] = [];
  private readonly samples: number[] = [];
  private active: WebGLQuery | null = null;
  private discarded = 0;
  private omitted = 0;
  private finished = false;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.extension = gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExtension | null;
  }

  begin(): void {
    if (!this.extension || this.finished || this.active) return;
    if (!this.poll()) {
      this.omitted++;
      return;
    }
    let query = this.free.pop();
    if (!query && this.queries.length < MAX_QUERIES) {
      query = this.gl.createQuery() ?? undefined;
      if (query) this.queries.push(query);
    }
    if (!query) {
      this.omitted++;
      return;
    }
    this.gl.beginQuery(this.extension.TIME_ELAPSED_EXT, query);
    this.active = query;
  }

  end(): void {
    if (!this.extension || !this.active || this.finished) return;
    this.gl.endQuery(this.extension.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  finish(): GpuReport {
    if (!this.finished) {
      this.end();
      if (this.extension) this.poll();
      for (const query of this.queries) this.gl.deleteQuery(query);
      this.finished = true;
    }
    return {
      available: this.queries.length > 0,
      pending: this.pending.length,
      discarded: this.discarded,
      omitted: this.omitted,
      ms: distribution(this.samples),
    };
  }

  private poll(): boolean {
    const extension = this.extension!;
    if (this.gl.getParameter(extension.GPU_DISJOINT_EXT)) {
      this.discarded += this.pending.length;
      this.free.push(...this.pending);
      this.pending.length = 0;
      return false;
    }
    for (let i = this.pending.length - 1; i >= 0; i--) {
      const query = this.pending[i]!;
      if (!this.gl.getQueryParameter(query, this.gl.QUERY_RESULT_AVAILABLE)) continue;
      this.samples.push(this.gl.getQueryParameter(query, this.gl.QUERY_RESULT) / 1_000_000);
      this.pending.splice(i, 1);
      this.free.push(query);
    }
    return true;
  }
}
