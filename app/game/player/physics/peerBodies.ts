import type RapierModule from "@dimforge/rapier3d-compat";
import { CARS, type CarSize } from "../../contracts";
import { useRace } from "../../multiplayer/client";
import { findMod } from "../../vehicle/mods";
import { GROUPS, type Rapier } from "./colliders";

interface PeerBody {
  body: RapierModule.RigidBody;
  size: CarSize;
  seen: number;
}

/** Kinematic representations of remote cars; the remote player remains authoritative over its pose. */
export class PeerBodies {
  private readonly bodies = new Map<string, PeerBody>();
  private generation = 0;
  private readonly position = { x: 0, y: 0, z: 0 };
  private readonly rotation = { x: 0, y: 0, z: 0, w: 1 };

  constructor(
    private readonly R: Rapier,
    private readonly physics: RapierModule.World,
  ) {}

  /** Call after interpolation and before the simulation's physics steps. */
  update() {
    const generation = ++this.generation;
    for (const peer of useRace.getState().peers) {
      const size = findMod(peer.modId)?.size ?? CARS[peer.carId];
      let slot = this.bodies.get(peer.id);
      if (slot && slot.size !== size) {
        this.physics.removeRigidBody(slot.body);
        this.bodies.delete(peer.id);
        slot = undefined;
      }
      const [x, y, z] = peer.car.position;
      const [qx, qy, qz, qw] = peer.car.quaternion;
      const position = this.position;
      position.x = x;
      position.y = y;
      position.z = z;
      const rotation = this.rotation;
      rotation.x = qx;
      rotation.y = qy;
      rotation.z = qz;
      rotation.w = qw;
      if (!slot) {
        const body = this.physics.createRigidBody(
          this.R.RigidBodyDesc.kinematicPositionBased().setTranslation(x, y, z).setRotation(rotation),
        );
        this.physics.createCollider(
          this.R.ColliderDesc.roundCuboid(size.width / 2 - 0.14, size.height / 2 - 0.2, size.length / 2 - 0.14, 0.12)
            .setTranslation(0, size.height / 2 + 0.06, 0)
            .setFriction(0.05)
            .setFrictionCombineRule(this.R.CoefficientCombineRule.Min)
            .setRestitution(0.12)
            // Traffic membership lets the local car and pedestrian meet it; do not affect city traffic or ground.
            .setCollisionGroups(((GROUPS.traffic & 0xffff0000) | (GROUPS.car >>> 16) | (GROUPS.person >>> 16)) >>> 0),
          body,
        );
        slot = { body, size, seen: generation };
        this.bodies.set(peer.id, slot);
      } else {
        slot.seen = generation;
        slot.body.setNextKinematicTranslation(position);
        slot.body.setNextKinematicRotation(rotation);
      }
    }
    for (const [id, slot] of this.bodies) {
      if (slot.seen === generation) continue;
      this.physics.removeRigidBody(slot.body);
      this.bodies.delete(id);
    }
  }

  /** Remove the bodies before freeing the Rapier world. */
  dispose() {
    for (const { body } of this.bodies.values()) this.physics.removeRigidBody(body);
    this.bodies.clear();
  }
}
