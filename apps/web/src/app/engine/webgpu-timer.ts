import type { Backend } from "three/webgpu";
import { distribution, type GpuReport } from "@arraona/engine";

// Three r187 invokes this hook on the actual render and compute descriptors.
// A separate queue submission is not a GPU fence: Metal can overlap its markers.
interface TimestampBackend {
  device: GPUDevice;
  initTimestampQuery(
    type: string,
    uid: unknown,
    descriptor: { timestampWrites?: GPURenderPassTimestampWrites | undefined },
  ): void;
}
const MAX_QUERIES = 256;
const BYTE_SIZE = MAX_QUERIES * 8;

interface Pair {
  queries: GPUQuerySet;
  resolve: GPUBuffer;
  read: GPUBuffer;
}

/** Measure the span of real passes, never summing overlapping GPU times. */
export class WebGpuTimer {
  private readonly free: Pair[] = [];
  private readonly samples: number[] = [];
  private readonly backend?: TimestampBackend;
  private readonly original?: TimestampBackend["initTimestampQuery"];
  private active?: Pair;
  private count = 0;
  private pending = 0;
  private omitted = 0;
  private discarded = 0;
  private finished = false;

  constructor(backend: Backend) {
    if (!("device" in backend && "initTimestampQuery" in backend) || typeof backend.initTimestampQuery !== "function")
      return;
    const source = backend as unknown as TimestampBackend;
    if (!source.device.features.has("timestamp-query")) return;
    this.backend = source;
    this.original = source.initTimestampQuery;
  }

  private readonly stamp: TimestampBackend["initTimestampQuery"] = (_, __, descriptor) => {
    const offset = this.count;
    this.count += 2;
    descriptor.timestampWrites =
      offset >= MAX_QUERIES
        ? undefined
        : {
            querySet: this.active!.queries,
            beginningOfPassWriteIndex: offset,
            endOfPassWriteIndex: offset + 1,
          };
  };

  begin() {
    if (!this.backend || this.finished || this.active) return;
    if (this.pending >= 8) {
      this.omitted++;
      return;
    }
    const { device } = this.backend;
    this.active = this.free.pop() ?? {
      queries: device.createQuerySet({ type: "timestamp", count: MAX_QUERIES }),
      resolve: device.createBuffer({
        size: BYTE_SIZE,
        usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
      }),
      read: device.createBuffer({
        size: BYTE_SIZE,
        usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
      }),
    };
    this.count = 0;
    this.backend.initTimestampQuery = this.stamp;
  }

  end() {
    const pair = this.active;
    if (!pair || !this.backend) return;
    this.backend.initTimestampQuery = this.original!;
    this.active = undefined;
    const count = this.count;
    if (!count || count > MAX_QUERIES) {
      this.omitted++;
      this.free.push(pair);
      return;
    }
    const { device } = this.backend;
    const encoder = device.createCommandEncoder();
    encoder.resolveQuerySet(pair.queries, 0, count, pair.resolve, 0);
    encoder.copyBufferToBuffer(pair.resolve, 0, pair.read, 0, count * 8);
    device.queue.submit([encoder.finish()]);
    this.pending++;
    void pair.read
      .mapAsync(GPUMapMode.READ)
      .then(
        () => {
          if (!this.finished) this.sample(new BigUint64Array(pair.read.getMappedRange(), 0, count));
          pair.read.unmap();
        },
        () => {
          this.discarded++;
        },
      )
      .finally(() => {
        this.pending--;
        if (this.finished) destroy(pair);
        else this.free.push(pair);
      });
  }

  private sample(times: BigUint64Array) {
    let first = times[0]!;
    let last = times[1]!;
    for (let i = 0; i < times.length; i += 2) {
      const start = times[i]!;
      const end = times[i + 1]!;
      if (start === 0n || end < start) {
        this.discarded++;
        return;
      }
      if (start < first) first = start;
      if (end > last) last = end;
    }
    if (last > first) this.samples.push(Number(last - first) / 1e6);
    else this.discarded++;
  }

  finish(): GpuReport {
    this.finished = true;
    if (this.active && this.backend) {
      this.backend.initTimestampQuery = this.original!;
      destroy(this.active);
      this.active = undefined;
    }
    for (const pair of this.free) destroy(pair);
    this.free.length = 0;
    return {
      available: !!this.backend,
      pending: this.pending,
      omitted: this.omitted,
      discarded: this.discarded,
      ms: distribution(this.samples),
    };
  }
}

function destroy(pair: Pair) {
  pair.queries.destroy();
  pair.resolve.destroy();
  pair.read.destroy();
}
