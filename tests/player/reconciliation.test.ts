import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { Reconciliation } from "../../apps/web/src/app/engine/reconciliation";

await RAPIER.init();

test("smooths a large collision correction while applying the impulse immediately", () => {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  try {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic());
    const reconciliation = new Reconciliation();
    reconciliation.reset(0);
    reconciliation.receive([4, 0, 0, 1, 0, 0, 0]);
    reconciliation.apply(body, 16);
    const first = body.translation().x;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(4);
    expect(body.linvel().x).toBe(1);
    reconciliation.apply(body, 32);
    expect(body.translation().x).toBeGreaterThan(first);
    expect(body.translation().x).toBeLessThan(4.016);
  } finally {
    world.free();
  }
});
