import { describe, expect, test } from "bun:test";
import type { Input, Output } from "@arraona/protocol";
import type { WorldHub } from "../../apps/server/src/ports/hub";
import { registerCrowd } from "../../apps/server/src/application/world/crowd";
import { registerDamage } from "../../apps/server/src/application/world/damage";

function world() {
  const handlers = new Map<string, (sender: string, data: never) => void>();
  const events: { topic: string; data: unknown }[] = [];
  const joins: ((send: WorldHub["broadcast"]) => void)[] = [];
  const hub: WorldHub = {
    on: (topic, handler) => {
      handlers.set(topic, handler as (sender: string, data: never) => void);
    },
    broadcast: (topic, data) => {
      events.push({ topic, data });
    },
    nearby: (topic, data) => {
      events.push({ topic, data });
    },
    join: (handler) => {
      joins.push(handler);
    },
    near: () => true,
  };
  return {
    hub,
    events,
    joins,
    send<K extends keyof Input>(topic: K, sender: string, data: Input[K]) {
      handlers.get(topic)!(sender, data as never);
    },
  };
}

describe("shared world", () => {
  test("rejects an impersonated crowd source and transfers a resident after its lease", () => {
    const w = world();
    registerCrowd(w.hub);
    const original = Date.now;
    let now = 10000;
    Date.now = () => now;
    try {
      const person: Input["crowd:state"][number] = {
        source: "00000000-0000-4000-8000-000000000001",
        id: "resident",
        position: [0, 0, 0],
        heading: 0,
        speed: 0,
        gait: "idle",
      };
      w.send("crowd:state", "owner", [person]);
      w.send("crowd:state", "other", [{ ...person, id: "different" }]);
      expect(w.events).toHaveLength(1);
      now += 1501;
      w.send("crowd:state", "other", [person]);
      expect(w.events).toHaveLength(2);
    } finally {
      Date.now = original;
    }
  });

  test("replays only the latest damage stage to a late joiner", () => {
    const w = world();
    const first: Output["damage"] = { cell: "0_0", prop: 2, stage: 1, x: 0, z: 0, dx: 0, dz: 1 };
    const saved: Output["damage"][] = [first];
    registerDamage(w.hub, {
      read: () => saved,
      append: (item) => {
        saved.push(item);
      },
    });
    w.send("damage", "driver", { ...first, stage: 3 });
    w.send("damage", "driver", { ...first, stage: 2 });
    const replay: unknown[] = [];
    w.joins[0]!((_topic, data) => {
      replay.push(data);
    });
    expect(replay).toEqual([[{ ...first, stage: 3 }]]);
    expect(saved).toHaveLength(2);
  });
});
