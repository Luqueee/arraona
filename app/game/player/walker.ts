import type RapierModule from "@dimforge/rapier3d-compat";
import { PERSON } from "../contracts";
import type { Gait } from "../contracts";
import { GROUPS } from "./physics/colliders";
import type { Rapier } from "./physics/colliders";
import type { Vehicle } from "./vehicle";
import type { WaterLevel } from "./wading";

export interface WalkControls {
  /** Relative to the camera, length up to 1. */
  moveX: number;
  moveY: number;
  run: boolean;
  jump: boolean;
  viewYaw: number;
}

const WALK_SPEED = 1.5;
const RUN_SPEED = 5.2;
const JUMP_SPEED = 3.1;
const G = 9.81;
/** Gap Rapier keeps between the capsule and the world. */
const SKIN = 0.02;
const HALF_CYLINDER = PERSON.height / 2 - PERSON.radius;
const CENTRE = PERSON.height / 2 + SKIN;
const CAR_CLEARANCE = PERSON.radius + 0.03;
/** Tallest ledge taken without jumping, plus the skin. */
const STEP_HEIGHT = 0.35 + SKIN;
/** How far past the edge the ledge has to continue. */
const FOOTHOLD = 0.25;
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 } as const;

/** With this much water over the feet they leave the ground: head and shoulders stay above it, metres. */
const FLOAT = 1.35;
/** Share of the pace that every metre of water takes, and what always remains. */
const WADE_DRAG = 0.6;
const SLOWEST = 0.3;
/** Nobody jumps out of water this deep, metres. */
const TOO_DEEP = 0.6;
/** Steepest bank to walk up, dry and out of the water. */
const SLOPE = Math.PI / 4;
const BANK = (Math.PI * 70) / 180;
/** The edge of a pool is climbed from water at least this deep, to this far above the surface, metres, at this speed, m/s. */
const CLIMB_FROM = 0.3;
const CLIMB_TO = 0.6;
const CLIMB_SPEED = 1.1;

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

export class Walker {
  /** Between the feet, on the ground. */
  readonly position = { x: 0, y: 0, z: 0 };
  heading = 0;
  /** Actual horizontal speed after collisions, m/s. */
  speed = 0;
  grounded = true;
  /** Water over the feet, metres. */
  wade = 0;
  /** Vertical speed at the last touchdown, consumed by the audio. */
  landing = 0;
  private pace = 0;
  private vertical = 0;
  private airTime = 0;
  private jumpHeld = false;
  /** Pulls herself up an edge out of the water. */
  private climbing = false;
  private wet = false;
  /** Of the water she is in or climbs out of. */
  private surface = -Infinity;
  private shoveX = 0;
  private shoveZ = 0;
  private readonly body: RapierModule.RigidBody;
  private readonly collider: RapierModule.Collider;
  private readonly controller: RapierModule.KinematicCharacterController;
  private readonly move = { x: 0, y: 0, z: 0 };
  private readonly moved = { x: 0, y: 0, z: 0 };
  private readonly centre = { x: 0, y: 0, z: 0 };
  private readonly reach = { x: 0, y: 0, z: 0 };
  private readonly shape: RapierModule.Capsule;
  /** Unit direction from the car towards the person and overlap depth, from the last carOverlap(). */
  private readonly push = { x: 0, z: 0, depth: 0 };

  constructor(
    R: Rapier,
    private readonly physics: RapierModule.World,
    private readonly level: WaterLevel,
  ) {
    this.shape = new R.Capsule(HALF_CYLINDER, PERSON.radius);
    this.body = physics.createRigidBody(R.RigidBodyDesc.kinematicPositionBased());
    this.collider = physics.createCollider(
      R.ColliderDesc.capsule(HALF_CYLINDER, PERSON.radius).setCollisionGroups(GROUPS.person),
      this.body,
    );
    const controller = physics.createCharacterController(SKIN);
    controller.enableSnapToGround(0.3);
    controller.setMaxSlopeClimbAngle(SLOPE);
    controller.setMinSlopeSlideAngle(SLOPE);
    controller.setSlideEnabled(true);
    this.controller = controller;
  }

  get gait(): Gait {
    if (this.airTime > 0.12) return "air";
    if (this.speed < 0.15) return "idle";
    return this.speed < 2.6 ? "walk" : "run";
  }

  get floating(): boolean {
    return this.wade > FLOAT - 0.05;
  }

  private feelWater() {
    const { position } = this;
    const level = this.level(position.x, position.z);
    this.wade = Math.max(0, level - position.y);
    if (this.wade > 0) this.surface = level;
    const wet = this.wade > 0.1;
    if (wet === this.wet) return;
    this.wet = wet;
    this.controller.setMaxSlopeClimbAngle(wet ? BANK : SLOPE);
    this.controller.setMinSlopeSlideAngle(wet ? BANK : SLOPE);
  }

  place(x: number, ground: number, z: number, heading: number) {
    const y = Math.max(ground, this.level(x, z) - FLOAT);
    this.climbing = false;
    this.position.x = x;
    this.position.y = y;
    this.position.z = z;
    this.heading = heading;
    this.pace = this.speed = this.vertical = this.airTime = this.shoveX = this.shoveZ = 0;
    this.centre.x = x;
    this.centre.y = y + CENTRE;
    this.centre.z = z;
    this.body.setTranslation(this.centre, true);
    this.feelWater();
  }

  setActive(active: boolean) {
    this.body.setEnabled(active);
  }

  update(dt: number, controls: WalkControls, vehicle: Vehicle) {
    const { position, move, moved, push } = this;
    this.feelWater();
    const { wade, floating } = this;
    const amount = Math.min(1, Math.hypot(controls.moveX, controls.moveY));
    let target = 0;
    if (amount > 0.08) {
      const wanted = controls.viewYaw - Math.atan2(controls.moveX, controls.moveY);
      const turn = wrap(wanted - this.heading);
      // Quick pivot when slow, a wide arc when running.
      const rate = 11 - 5.2 * Math.min(1, this.pace / RUN_SPEED);
      this.heading = wrap(this.heading + Math.sign(turn) * Math.min(Math.abs(turn) * 12 * dt, rate * dt));
      target = amount * (controls.run ? RUN_SPEED : WALK_SPEED) * Math.max(0, Math.cos(turn));
      target *= Math.max(SLOWEST, 1 - WADE_DRAG * wade);
    }
    const airborne = !this.grounded && !floating;
    const rate = airborne ? 1.5 : target > this.pace ? (controls.run ? 7.5 : 5) : 11;
    const change = target - this.pace;
    this.pace += Math.sign(change) * Math.min(Math.abs(change), rate * dt);

    if (this.climbing || floating) {
      this.vertical = this.climbing ? CLIMB_SPEED : Math.min(1, (wade - FLOAT) * 3);
      this.controller.disableSnapToGround();
    } else if (this.grounded && controls.jump && !this.jumpHeld && wade < TOO_DEEP) {
      this.vertical = JUMP_SPEED;
      this.controller.disableSnapToGround();
    } else if (this.grounded && this.vertical <= 0) {
      this.vertical = -0.5;
      this.controller.enableSnapToGround(0.3);
    }
    this.jumpHeld = controls.jump;
    if (!this.climbing && !floating) this.vertical -= G * dt;

    const decay = Math.exp(-dt * 6);
    this.shoveX *= decay;
    this.shoveZ *= decay;
    move.x = (-Math.sin(this.heading) * this.pace + this.shoveX) * dt;
    move.y = this.vertical * dt;
    move.z = (-Math.cos(this.heading) * this.pace + this.shoveZ) * dt;

    // Both move this step, so the test uses where both will be.
    this.carOverlap(
      vehicle,
      position.x + move.x - vehicle.velocity.x * dt,
      position.z + move.z - vehicle.velocity.z * dt,
    );
    if (push.depth > 0) {
      move.x += push.x * push.depth;
      move.z += push.z * push.depth;
      const carSpeed = vehicle.velocity.x * push.x + vehicle.velocity.z * push.z;
      const shoved = this.shoveX * push.x + this.shoveZ * push.z;
      if (carSpeed > 0.4 && carSpeed > shoved) {
        this.shoveX += push.x * (carSpeed - shoved);
        this.shoveZ += push.z * (carSpeed - shoved);
      }
    }

    this.controller.computeColliderMovement(this.collider, move, undefined, GROUPS.person);
    this.controller.computedMovement(moved);
    const wasAirborne = !this.grounded;
    this.grounded = this.controller.computedGrounded() && this.vertical <= 0.01;
    if (this.vertical <= 0 && this.airTime < 0.1 && this.stepUp()) this.grounded = true;
    if (floating || this.climbing) this.airTime = 0;
    else if (this.grounded) {
      if (wasAirborne && this.airTime > 0.12) {
        this.landing = -this.vertical;
        this.pace *= 0.6;
      }
      this.airTime = 0;
    } else {
      this.airTime += dt;
      // Hitting a ceiling ends the jump.
      if (this.vertical > 0 && moved.y < move.y * 0.5) this.vertical = 0;
    }

    position.x += moved.x;
    position.y += moved.y;
    position.z += moved.z;
    this.speed = Math.hypot(moved.x, moved.z) / dt;
    this.climbing =
      amount > 0.08 &&
      (wade > CLIMB_FROM || this.climbing) &&
      position.y < this.surface + CLIMB_TO &&
      this.speed * dt < 0.5 * Math.hypot(move.x, move.z);
    // Walking into a wall bleeds the pace instead of marching on the spot at full speed.
    if (this.pace > this.speed + 0.3) this.pace = Math.max(this.speed, this.pace - 20 * dt);
    this.centre.x = position.x;
    this.centre.y = position.y + CENTRE;
    this.centre.z = position.z;
    this.body.setNextKinematicTranslation(this.centre);

    this.carOverlap(vehicle, position.x, position.z);
    if (push.depth > 0.02) vehicle.arrest(push.x, push.z);
  }

  /**
   * Climbs kerbs and stairs. Rapier's own autostep stalls against them at walking pace, because a capsule meeting a
   * 12 cm edge sees a 53 degree slope. Replaces `moved` and returns true when there is a ledge to stand on.
   */
  private stepUp(): boolean {
    const { move, moved, position, reach, centre } = this;
    const lostX = move.x - moved.x;
    const lostZ = move.z - moved.z;
    const lost = Math.hypot(lostX, lostZ);
    if (lost < 0.03 * Math.hypot(move.x, move.z) || lost < 1e-4) return false;

    // A foothold a little further in has to be clear of obstacles and level enough...
    centre.x = position.x;
    centre.y = position.y + CENTRE + STEP_HEIGHT;
    centre.z = position.z;
    reach.x = (lostX / lost) * FOOTHOLD;
    reach.y = 0;
    reach.z = (lostZ / lost) * FOOTHOLD;
    if (this.cast(reach)) return false;
    centre.x += reach.x;
    centre.z += reach.z;
    reach.x = reach.z = 0;
    reach.y = -2 * STEP_HEIGHT;
    const foothold = this.cast(reach);
    if (!foothold || foothold.time_of_impact < 0.01 || foothold.normal1.y < 0.7) return false;

    // ...and then this step only advances as far as the pace allows, riding up over the edge.
    centre.x = position.x + move.x;
    centre.z = position.z + move.z;
    const landing = this.cast(reach);
    if (!landing || landing.time_of_impact === 0) return false;
    moved.x = move.x;
    moved.y = STEP_HEIGHT - landing.time_of_impact * 2 * STEP_HEIGHT;
    moved.z = move.z;
    return true;
  }

  private cast(motion: { x: number; y: number; z: number }) {
    return this.physics.castShape(this.centre, UPRIGHT, motion, this.shape, SKIN, 1, true, undefined, GROUPS.person);
  }

  /** Overlap between the capsule and the car's outline, both seen from above. */
  private carOverlap(vehicle: Vehicle, x: number, z: number) {
    const { push } = this;
    push.depth = 0;
    const { position: car, right, forward, size } = vehicle;
    const above = this.position.y - car.y;
    if (above > size.height + 0.4 || above < -PERSON.height) return;
    const dx = x - car.x;
    const dz = z - car.z;
    const side = dx * right.x + dz * right.z;
    const along = dx * forward.x + dz * forward.z;
    const halfW = size.width / 2;
    const halfL = size.length / 2;
    const outSide = Math.abs(side) - halfW;
    const outAlong = Math.abs(along) - halfL;
    if (outSide >= CAR_CLEARANCE || outAlong >= CAR_CLEARANCE) return;
    let nSide = 0;
    let nAlong = 0;
    if (outSide > 0 && outAlong > 0) {
      const distance = Math.hypot(outSide, outAlong);
      if (distance >= CAR_CLEARANCE) return;
      nSide = (Math.sign(side) * outSide) / distance;
      nAlong = (Math.sign(along) * outAlong) / distance;
      push.depth = CAR_CLEARANCE - distance;
    } else if (outSide > outAlong) {
      nSide = Math.sign(side) || 1;
      push.depth = CAR_CLEARANCE - outSide;
    } else {
      nAlong = Math.sign(along) || 1;
      push.depth = CAR_CLEARANCE - outAlong;
    }
    push.x = right.x * nSide + forward.x * nAlong;
    push.z = right.z * nSide + forward.z * nAlong;
  }
}
