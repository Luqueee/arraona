import { expect, test } from "bun:test";
import { Observatory } from "../src/application/observatory";

const sample = { kind: "profile", fps: 60, p95: 22, gpuP95: null, ping: 38, heapMiB: null };

test("reports reject identifying fields, retain the first sample during bursts and expire on leave", () => {
  const monitor = new Observatory();
  monitor.join("private-id");
  monitor.accept("private-id", { ...sample, name: "Pilot" });
  monitor.accept("private-id", { ...sample, ping: -1 });
  expect(monitor.snapshot().reports).toEqual([]);
  monitor.accept("private-id", sample);
  monitor.accept("private-id", { ...sample, fps: 1 });
  expect(monitor.snapshot().reports[0]?.fps).toBe(60);
  monitor.connection("private-id", "drop");
  monitor.connection("private-id", "reconnect");
  expect(monitor.snapshot()).toMatchObject({ drops: 1, recoveries: 1 });
  expect(JSON.stringify(monitor.snapshot())).not.toContain("private-id");
  monitor.connection("private-id", "leave");
  expect(monitor.snapshot().reports).toEqual([]);
});

test("incident bursts cannot evict other players' history and event retention is bounded", () => {
  const monitor = new Observatory();
  for (let i = 0; i < 60; i++) {
    monitor.join(String(i));
    monitor.connection(String(i), "leave");
  }
  monitor.join("current");
  for (let i = 0; i < 100; i++) monitor.accept("current", { kind: "webglcontextlost" });
  const { events, errors } = monitor.snapshot();
  expect(errors).toBe(1);
  expect(events).toHaveLength(50);
  expect(events[0]?.kind).toBe("webglcontextlost");
});
