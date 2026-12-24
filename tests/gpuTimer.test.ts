import { expect, test } from "bun:test";
import { GpuTimer } from "../app/game/gpuTimer";

function context(supported = true, canCreate = true) {
  const queries: Array<{ available: boolean; result: number; deleted: boolean }> = [];
  let disjoint = false;
  let active: (typeof queries)[number] | undefined;
  const gl = {
    QUERY_RESULT_AVAILABLE: 1,
    QUERY_RESULT: 2,
    getExtension: () => (supported ? { TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 } : null),
    getParameter: () => disjoint,
    createQuery: () => {
      if (!canCreate) return null;
      const query = { available: false, result: 0, deleted: false };
      queries.push(query);
      return query;
    },
    beginQuery: (_target: number, query: (typeof queries)[number]) => {
      query.available = false;
      active = query;
    },
    endQuery: () => {
      active = undefined;
    },
    getQueryParameter: (query: (typeof queries)[number], parameter: number) =>
      parameter === 1 ? query.available : query.result,
    deleteQuery: (query: (typeof queries)[number]) => {
      query.deleted = true;
    },
  };
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    queries,
    setDisjoint: (value: boolean) => {
      disjoint = value;
    },
    get active() {
      return active;
    },
  };
}

test("reports unavailable GPU timing without the extension or usable queries", () => {
  for (const ctx of [context(false), context(true, false)]) {
    const timer = new GpuTimer(ctx.gl);
    timer.begin();
    timer.end();
    expect(timer.finish()).toMatchObject({ available: false, pending: 0, ms: { samples: 0, p50: null } });
  }
});

test("collects only available GPU results and releases pending queries", () => {
  const ctx = context();
  const timer = new GpuTimer(ctx.gl);
  timer.begin();
  timer.end();
  ctx.queries[0]!.available = true;
  ctx.queries[0]!.result = 2_500_000;
  timer.begin();
  timer.end();
  const report = timer.finish();
  expect(report).toEqual({
    available: true,
    pending: 1,
    discarded: 0,
    omitted: 0,
    ms: { samples: 1, p50: 2.5, p95: 2.5, p99: 2.5 },
  });
  expect(ctx.queries.every((query) => query.deleted)).toBe(true);
  expect(timer.finish()).toEqual(report);
});

test("bounds outstanding queries and counts omitted frames", () => {
  const ctx = context();
  const timer = new GpuTimer(ctx.gl);
  for (let i = 0; i < 10; i++) {
    timer.begin();
    timer.end();
  }
  expect(timer.finish()).toMatchObject({ available: true, pending: 8, omitted: 2 });
  expect(ctx.queries).toHaveLength(8);
});

test("discards disjoint pending results before reusing queries", () => {
  const ctx = context();
  const timer = new GpuTimer(ctx.gl);
  timer.begin();
  timer.end();
  ctx.queries[0]!.available = true;
  ctx.queries[0]!.result = 9_000_000;
  ctx.setDisjoint(true);
  timer.begin();
  timer.end();
  ctx.setDisjoint(false);
  timer.begin();
  timer.end();
  ctx.queries[0]!.available = true;
  ctx.queries[0]!.result = 1_000_000;
  expect(timer.finish()).toMatchObject({ discarded: 1, pending: 0, ms: { samples: 1, p50: 1 } });
});

test("ends and releases an active query when a capture aborts", () => {
  const ctx = context();
  const timer = new GpuTimer(ctx.gl);
  timer.begin();
  expect(ctx.active).toBeDefined();
  expect(timer.finish()).toMatchObject({ pending: 1 });
  expect(ctx.active).toBeUndefined();
  expect(ctx.queries[0]!.deleted).toBe(true);
});
