import RAPIER from "@dimforge/rapier3d-compat";
import { Quaternion } from "three";
import { CAR, PERSON, type PersonState, type TrafficCar } from "@arraona/shared";
import { GROUPS, headingQuaternion, type GroundHeight } from "@arraona/physics";

const HALF = PERSON.height / 2;
const RECOVER = 0.85;
const rotation = new Quaternion();
const upright = new Quaternion();
const location = { x: 0, y: 0, z: 0 };
const velocity = { x: 0, y: 0, z: 0 };

export interface Bystander extends PersonState {
  tumble?: [number, number, number, number];
}

/** Only an actual impact needs a dynamic body. The solver handles the car, ground, walls and subsequent impacts. */
export class Fall {
  private body: RAPIER.RigidBody | null = null;
  private elapsed = 0;
  private still = 0;
  private rising = 0;
  private readonly rest = new Quaternion();
  private readonly centre = { x: 0, y: 0, z: 0 };

  constructor(private readonly person: Bystander) {}

  get active() {
    return this.person.tumble !== undefined;
  }

  check(
    world: RAPIER.World,
    x: number,
    y: number,
    z: number,
    heading: number,
    width: number,
    length: number,
    vx: number,
    vz: number,
  ) {
    const p = this.person;
    if (!p.visible || this.active || vx * vx + vz * vz < 0.04) return;
    const dx = p.position[0] - x;
    const dz = p.position[2] - z;
    const reach = (length + width) * 0.5 + PERSON.radius;
    if (Math.abs(dx) > reach || Math.abs(dz) > reach || Math.abs(p.position[1] + HALF - y) > 1.45) return;
    const s = Math.sin(heading),
      c = Math.cos(heading);
    const across = dx * c - dz * s,
      along = dx * s + dz * c;
    const edgeX = Math.max(0, Math.abs(across) - width / 2);
    const edgeZ = Math.max(0, Math.abs(along) - length / 2);
    if (edgeX * edgeX + edgeZ * edgeZ > PERSON.radius ** 2 || dx * vx + dz * vz <= 0) return;
    const speed = Math.hypot(vx, vz);
    const kick = Math.min(7, speed * 0.55) / speed;
    const spin = Math.min(5, 1 + speed * 0.4) / speed;
    const q = headingQuaternion(p.heading);
    this.body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(p.position[0], p.position[1] + HALF + 0.02, p.position[2])
        .setRotation(q)
        .setLinvel(vx * kick, Math.min(3.2, speed * 0.22), vz * kick)
        .setAngvel({ x: vz * spin, y: 0, z: -vx * spin })
        .setAngularDamping(1.7)
        .setLinearDamping(0.65)
        .setCcdEnabled(true),
    );
    world.createCollider(
      RAPIER.ColliderDesc.capsule(HALF - PERSON.radius, PERSON.radius)
        .setMass(70)
        .setFriction(0.85)
        .setRestitution(0.05)
        .setCollisionGroups(GROUPS.debris),
      this.body,
    );
    p.tumble = [q.x, q.y, q.z, q.w];
    p.gait = "air";
    p.speed = 0;
    this.elapsed = this.still = this.rising = 0;
  }

  traffic(world: RAPIER.World, cars: readonly TrafficCar[]) {
    const [x, , z] = this.person.position;
    for (const car of cars) {
      if (!car.active || Math.abs(x - car.x) > 4 || Math.abs(z - car.z) > 4) continue;
      this.check(
        world,
        car.x,
        car.y,
        car.z,
        car.heading,
        CAR.width,
        CAR.length,
        -Math.sin(car.heading) * car.speed,
        -Math.cos(car.heading) * car.speed,
      );
      if (this.active) return;
    }
  }

  update(world: RAPIER.World, dt: number, ground: GroundHeight) {
    const p = this.person;
    if (!p.tumble) return;
    if (this.body) {
      this.body.translation(location);
      this.body.rotation(rotation);
      this.body.linvel(velocity);
      this.elapsed += dt;
      this.still = velocity.x ** 2 + velocity.y ** 2 + velocity.z ** 2 < 0.12 ? this.still + dt : 0;
      if (this.elapsed > 1.4 && this.still > 0.6) {
        this.centre.x = location.x;
        this.centre.y = ground(location.x, location.z, location.y) + HALF;
        this.centre.z = location.z;
        // Never get up through a stopped vehicle or a wall.
        if (
          !world.intersectionWithShape(
            this.centre,
            upright.identity(),
            standing,
            undefined,
            GROUPS.debris,
            undefined,
            this.body,
          )
        ) {
          this.rest.copy(rotation);
          this.centre.y = location.y;
          world.removeRigidBody(this.body);
          this.body = null;
          p.gait = "idle";
        }
      }
    } else {
      this.rising = Math.min(1, this.rising + dt / RECOVER);
      const t = this.rising ** 2 * (3 - 2 * this.rising);
      const { x, y, z } = this.centre;
      location.x = x;
      location.z = z;
      location.y = y + (ground(x, z, y) + HALF - y) * t;
      upright.set(0, Math.sin(p.heading / 2), 0, Math.cos(p.heading / 2));
      rotation.slerpQuaternions(this.rest, upright, t);
    }
    rotation.toArray(p.tumble);
    // Convert centre of mass to the model's origin between the feet.
    const { x, y, z, w } = rotation;
    p.position[0] = location.x - HALF * 2 * (x * y - w * z);
    p.position[1] = location.y - HALF * (1 - 2 * (x * x + z * z));
    p.position[2] = location.z - HALF * 2 * (y * z + w * x);
    if (this.rising === 1) delete p.tumble;
  }

  clear(world: RAPIER.World) {
    if (this.body) world.removeRigidBody(this.body);
    this.body = null;
    delete this.person.tumble;
  }
}

const standing = new RAPIER.Capsule(0.5, PERSON.radius);
