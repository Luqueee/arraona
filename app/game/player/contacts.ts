import type RapierModule from "@dimforge/rapier3d-compat";
import { Quaternion, Vector3 } from "three";
import { PROP_KINDS } from "./cellPhysics";
import { GROUPS } from "./colliders";
import { LEAST_HIT, emitHit, hit, setSide } from "./hits";
import type { HitMaterial, HitSide } from "./hits";
import type { ParkedBodies } from "./parkedBodies";
import type { StaticWorld } from "./staticWorld";
import type { SurfaceMap } from "./surfaceMap";
import type { TrafficBodies } from "./trafficBodies";
import type { Vehicle } from "./vehicle";

/** While two keep touching they are told of again after this long, seconds. */
const AGAIN = 0.1;
/** Pairs remembered for that. */
const MEMORY = 16;
/** Loose pieces only count from this speed on, m/s: every push of a bin would sound otherwise. */
const LEAST_DEBRIS = 3;
const CAR_FRONT = 0.9;
const WALL = 2;
/** The normal of a wall leans up or down less than this. */
const UPRIGHT = 0.3;

/** What each kind of prop is made of and half its width, metres. */
const PROPS: Record<(typeof PROP_KINDS)[number], [HitMaterial, number]> = {
  tree: ["tree", 0.2],
  lamp_wall: ["steel", 0.1],
  sign_wall: ["steel", 0.1],
  lamp_post: ["steel", 0.1],
  bench: ["wood", 0.9],
  bin: ["steel", 0.22],
  bollard: ["iron", 0.09],
  container: ["plastic", 0.9],
  signal: ["steel", 0.09],
  sign: ["steel", 0.04],
  bus_shelter: ["glass", 0.6],
  bus_pole: ["steel", 0.06],
  planter: ["concrete", 0.55],
  fountain: ["iron", 0.3],
  hydrant: ["iron", 0.17],
  manhole: ["iron", 0.3],
  terrace_set: ["steel", 0.6],
};

type Velocity = { x: number; y: number; z: number };

/** Turns what the solver has done to the cars in a step into hits. Costs nothing in a step without a knock. */
export class Contacts {
  private readonly pairs = new Float64Array(MEMORY * 2);
  private readonly told = new Float64Array(MEMORY).fill(-Infinity);
  private oldest = 0;
  private now = 0;
  private vehicle: Vehicle | null = null;
  /** The car at hand: its collider, its velocity before the step and what the step has changed. */
  private own!: RapierModule.Collider;
  private before!: Velocity;
  private readonly change: Velocity = { x: 0, y: 0, z: 0 };
  /** Over all points of a pair. */
  private impulse = 0;
  /**
   * When continuous collision detection ends a step early, the solver runs again after the knock and the contacts
   * read zero. Then the change of the car's own velocity has to do, shared out by how squarely each contact faces it.
   */
  private guessing = false;
  private found = false;
  private readonly rotation = new Quaternion();
  private readonly corner = new Vector3();
  private readonly point = { x: 0, y: 0, z: 0 };
  private readonly normal = { x: 0, y: 0, z: 0 };
  private readonly spot = { x: 0, y: 0, z: 0 };
  private readonly side = { x: 0, y: 0, z: 0 };
  private readonly after = { x: 0, y: 0, z: 0 };
  private readonly still: Velocity = { x: 0, y: 0, z: 0 };

  constructor(
    private readonly physics: RapierModule.World,
    private readonly ground: StaticWorld,
    private readonly surfaces: SurfaceMap,
    private readonly traffic: TrafficBodies | null,
    private readonly parked: ParkedBodies,
  ) {}

  /** Runs after the physics step and after all bodies have been read. */
  report(dt: number, vehicle: Vehicle) {
    this.now += dt;
    this.vehicle = vehicle;
    if (vehicle.impact >= LEAST_HIT) {
      for (let i = 0; i < vehicle.body.numColliders(); i++)
        this.look(vehicle.body, vehicle.body.collider(i), vehicle.expected);
    }
    for (const { body, collider, before, jolt } of this.traffic?.slots ?? [])
      if (jolt >= LEAST_HIT) this.look(body, collider, before);
    for (const { body, collider, before, jolt, car } of this.parked.loose)
      if (car && jolt >= LEAST_HIT) this.look(body, collider, before);
  }

  private look(body: RapierModule.RigidBody, collider: RapierModule.Collider, before: Velocity) {
    this.own = collider;
    this.before = before;
    const { after, change } = this;
    body.linvel(after);
    change.x = after.x - before.x;
    change.y = after.y - before.y;
    change.z = after.z - before.z;
    this.guessing = this.found = false;
    this.physics.contactPairsWith(collider, this.meet);
    if (this.found) return;
    this.guessing = true;
    this.physics.contactPairsWith(collider, this.meet);
  }

  private readonly meet = (other: RapierModule.Collider) => {
    this.impulse = 0;
    const { point, normal } = this;
    point.x = point.y = point.z = normal.x = normal.y = normal.z = 0;
    this.physics.contactPair(this.own, other, this.weigh);
    const { impulse } = this;
    const length = Math.hypot(normal.x, normal.y, normal.z);
    if (impulse <= 0 || length < 1e-6) return;
    // Away from the other one, which is where the car went.
    const { change, before } = this;
    const sign = (normal.x * change.x + normal.y * change.y + normal.z * change.z < 0 ? -1 : 1) / length;
    hit.nx = normal.x * sign;
    hit.ny = normal.y * sign;
    hit.nz = normal.z * sign;
    hit.x = point.x / impulse;
    hit.y = point.y / impulse;
    hit.z = point.z / impulse;
    // A guess weighs points by velocity, which the mass turns into an impulse.
    hit.impulse = this.guessing
      ? this.own.parent()!.mass() * Math.abs(change.x * hit.nx + change.y * hit.ny + change.z * hit.nz)
      : impulse;
    const theirs = this.velocityOf(other);
    hit.speed = -(
      (before.x - theirs.x) * hit.nx +
      (before.y - theirs.y) * hit.ny +
      (before.z - theirs.z) * hit.nz
    );
    if (hit.speed < LEAST_HIT) return;
    this.found = true;
    if (!this.describe(hit.a, this.own) || !this.describe(hit.b, other) || this.wasTold(other)) return;
    const faster = Math.hypot(theirs.x, theirs.y, theirs.z) > Math.hypot(before.x, before.y, before.z);
    if (hit.b.body === "player" || (hit.a.body !== "player" && faster)) {
      [hit.a, hit.b] = [hit.b, hit.a];
      hit.nx = -hit.nx;
      hit.ny = -hit.ny;
      hit.nz = -hit.nz;
    }
    emitHit(hit);
  };

  private readonly weigh = (manifold: RapierModule.TempContactManifold, flipped: boolean) => {
    const { point, normal, spot, side } = this;
    if (this.guessing) return this.guess(manifold, flipped);
    let total = 0;
    for (let i = 0; i < manifold.numContacts(); i++) total += manifold.contactImpulse(i);
    const points = manifold.numSolverContacts();
    if (total <= 0 || points === 0) return;
    for (let i = 0; i < points; i++) {
      manifold.solverContactPoint(i, spot);
      point.x += (spot.x * total) / points;
      point.y += (spot.y * total) / points;
      point.z += (spot.z * total) / points;
    }
    manifold.normal(side);
    normal.x += side.x * total;
    normal.y += side.y * total;
    normal.z += side.z * total;
    this.impulse += total;
  };

  private guess(manifold: RapierModule.TempContactManifold, flipped: boolean) {
    const { point, normal, spot, side, change, own, corner } = this;
    const count = manifold.numContacts();
    if (count === 0) return;
    manifold.normal(side);
    const weight = Math.abs(side.x * change.x + side.y * change.y + side.z * change.z);
    this.rotation.copy(own.rotation());
    own.translation(this.after);
    for (let i = 0; i < count; i++) {
      if (flipped) manifold.localContactPoint2(i, spot);
      else manifold.localContactPoint1(i, spot);
      corner.copy(spot).applyQuaternion(this.rotation);
      point.x += ((corner.x + this.after.x) * weight) / count;
      point.y += ((corner.y + this.after.y) * weight) / count;
      point.z += ((corner.z + this.after.z) * weight) / count;
    }
    normal.x += side.x * weight;
    normal.y += side.y * weight;
    normal.z += side.z * weight;
    this.impulse += weight;
  }

  /** How fast the other one was before the step. */
  private velocityOf(other: RapierModule.Collider): Velocity {
    const { vehicle } = this;
    const body = other.parent();
    if (!body) return this.still;
    if (vehicle && body.handle === vehicle.body.handle) return vehicle.expected;
    for (const slot of this.traffic?.slots ?? []) if (slot.collider.handle === other.handle) return slot.before;
    for (const slot of this.parked.loose) if (slot.collider.handle === other.handle) return slot.before;
    body.linvel(this.after);
    return this.after;
  }

  /** @returns false for what makes no hits: the end of the map and people. */
  private describe(to: HitSide, collider: RapierModule.Collider): boolean {
    const owner = this.ground.ownerOf(collider);
    if (owner) {
      if (owner.body === "parked") setSide(to, "parked", "car", CAR_FRONT, -1, null, owner.parked);
      else if (owner.body === "wall") setSide(to, "wall", "masonry", WALL);
      else if (owner.body === "ground") {
        setSide(to, "ground", this.surfaces.at(hit.x, hit.z).loose ? "soil" : "concrete", WALL);
        // A parapet or a pillar.
        if (Math.abs(hit.ny) < UPRIGHT) setSide(to, "wall", "concrete", WALL);
      } else {
        const [material, radius] = PROPS[this.ground.kindOf(owner.cell, owner.index)];
        setSide(to, "prop", material, radius, owner.index, owner.cell);
      }
      return true;
    }
    if (collider.parent()?.handle === this.vehicle?.body.handle) {
      setSide(to, "player", "car", CAR_FRONT);
      return true;
    }
    const slots = this.traffic?.slots ?? [];
    for (let i = 0; i < slots.length; i++) {
      if (slots[i]!.collider.handle !== collider.handle) continue;
      setSide(to, "traffic", "car", CAR_FRONT, i);
      return true;
    }
    for (const slot of this.parked.loose) {
      if (slot.collider.handle !== collider.handle) continue;
      setSide(to, "parked", "car", CAR_FRONT, -1, null, slot.car);
      return true;
    }
    if (collider.collisionGroups() !== GROUPS.debris || hit.speed < LEAST_DEBRIS) return false;
    setSide(to, "prop", "steel", 0.1);
    return true;
  }

  /** Whether this pair has only just been told of; remembers it if not. The hulls of a car count as one. */
  private wasTold(other: RapierModule.Collider): boolean {
    const { pairs, told, now } = this;
    const a = this.own.parent()?.handle ?? this.own.handle;
    // Handles are minute numbers. The sign keeps those of colliders apart from those of bodies.
    const b = other.parent()?.handle ?? -other.handle;
    for (let i = 0; i < MEMORY; i++) {
      const same = (pairs[2 * i] === a && pairs[2 * i + 1] === b) || (pairs[2 * i] === b && pairs[2 * i + 1] === a);
      if (same && now - told[i]! < AGAIN) return true;
    }
    const i = this.oldest;
    this.oldest = (i + 1) % MEMORY;
    pairs[2 * i] = a;
    pairs[2 * i + 1] = b;
    told[i] = now;
    return false;
  }
}
