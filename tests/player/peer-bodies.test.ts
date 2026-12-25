import { expect, test } from "bun:test";
import RAPIER from "@dimforge/rapier3d-compat";
import { runtime } from "@arraona/shared";
import { useRace } from "../../apps/web/src/shared/network";
import { PeerBodies } from "../../apps/web/src/app/engine/player/peer-bodies";

await RAPIER.init();

test("remote collider teleports without sweeping and is removed on disconnect", () => {
  const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
  const bodies = new PeerBodies(RAPIER, world);
  const car = structuredClone(runtime.car);
  car.position = [0, 0, 0];
  useRace.setState({ peers: [{ id: "peer", carId: "vallesa", modId: null, car }] });
  try {
    bodies.update();
    const body = world.getRigidBody(world.bodies.getAll()[0]!.handle);
    car.position = [50, 0, 0];
    bodies.update();
    expect(body.translation().x).toBe(50);
    world.step();
    // A sweep would be 3000 m/s; single-precision rounding can leave a fraction of a millimetre per second.
    expect(body.linvel().x).toBeCloseTo(0, 2);
    useRace.setState({ peers: [] });
    bodies.update();
    expect(world.bodies.len()).toBe(0);
  } finally {
    bodies.dispose();
    useRace.setState({ peers: [] });
    world.free();
  }
});
