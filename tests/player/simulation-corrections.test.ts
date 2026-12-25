import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { Reconciliation } from "../../apps/web/src/app/engine/reconciliation";
import { motion, type Correction } from "@arraona/protocol";
import { Authority } from "../../apps/server/src/adapters/rapier/authority";
import { replaySimulation, type ReplayScene } from "../../tools/performance/simulation-replay";

await RAPIER.init();

test("an older server correction arriving after a newer one cannot replace its velocity", () => {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    const corrections = new Reconciliation();
    corrections.reset(0);
    corrections.receive([5, 0, 0, 2, 0, 0, 100]);
    corrections.receive([-5, 0, 0, -3, 0, 0, 90]);
    corrections.apply(body, 110);
    expect(body.linvel().x).toBe(2);
    expect(body.translation().x).toBeGreaterThan(0);
  } finally {
    world.free();
  }
});

function authorityCorrection(x: number, y: number, z: number): Correction {
  const authority = new Authority();
  const proposal = (px: number) =>
    motion.parse(["vallesa", null, "#ffffff", [px, y, z, 0, 0, 0, 1, 0, 0, 0, ...Array(12).fill(0)]]);
  try {
    authority.submit("driver", proposal(x), 900);
    authority.step(() => {});
    authority.submit("driver", proposal(x + 100), 1000);
    let correction: Correction | undefined;
    authority.step((_id, _motion, value) => {
      correction = value;
    });
    if (!correction) throw new Error("Server failed to correct a rejected teleport");
    return correction;
  } finally {
    authority.dispose();
  }
}

function reconcile(scene: ReplayScene, rate: 30 | 60 | 120): number[] {
  const sim = replaySimulation(scene);
  try {
    const body = sim.vehicle.body;
    const start = body.translation();
    const correction = authorityCorrection(start.x - 5, start.y, start.z);
    const reconciliation = new Reconciliation();
    reconciliation.reset(1000);
    correction[6] = 1000;
    reconciliation.receive(correction);
    // A delayed older authoritative packet must not replace the newer correction.
    reconciliation.receive([start.x + 30, start.y, start.z, -3, 0, 0, 900]);
    for (let frame = 1; frame <= rate; frame++) {
      reconciliation.apply(body, 1000 + (frame * 1000) / rate);
      if (frame === 1) {
        expect(body.linvel().x).toBeCloseTo(correction[3], 5);
        reconciliation.receive([start.x + 30, start.y, start.z, -3, 0, 0, 900]);
      }
    }
    const position = body.translation();
    expect(position.x).toBeCloseTo(correction[0], 3);
    return [position.x, position.y, position.z, body.linvel().x];
  } finally {
    sim.dispose();
  }
}

for (const scene of ["track", "city"] as const) {
  test(`${scene}: server corrections converge identically at different display rates`, () => {
    const reference = reconcile(scene, 120);
    for (const rate of [30, 60] as const) {
      const result = reconcile(scene, rate);
      for (let i = 0; i < reference.length; i++) expect(result[i]!).toBeCloseTo(reference[i]!, 4);
    }
  });
}
