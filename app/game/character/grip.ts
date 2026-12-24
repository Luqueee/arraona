import { type Bone, MathUtils, Matrix4, Quaternion, type SkinnedMesh, Vector3 } from "three";

/** Signed distance to the thing held, in metres; negative inside. */
export type Surface = (x: number, y: number, z: number) => number;

export type Side = "l" | "r";

/** Where a hand goes and how its joints bend around what it holds. */
export interface HandPose {
  /** Wrist joint and orientation of the hand bone, in the frame of the thing held. */
  position: Vector3;
  rotation: Quaternion;
  /** Local rotations of HandModel.fingerBones. */
  fingers: Quaternion[];
}

/** What every bone of the right hand does to its rest pose. */
export type Shape = Matrix4[];

/** A hold of the right hand, and the hand about to take it. */
export interface Hold {
  closed: Shape;
  open: Shape;
  /** What was found, for the search of a similar hold to start from. */
  found: { depth: number; skew: number; tip: number; fingers: number[][]; thumb: number[] };
}

/** How the right hand approaches: directions in the frame of the thing held. */
export interface Approach {
  /** From the wrist to the knuckles. */
  ahead: Vector3;
  /** Out of the palm. */
  palm: Vector3;
  /** The palm lies on this point. */
  through: Vector3;
  /** Way the thumb should point. */
  thumb: Vector3;
  /** Way the ball of the thumb should face away from the surface. */
  thumbSide: Vector3;
  /** Where along the hand the contact lies: 0 at the wrist, 1 at the knuckles. */
  depths: readonly number[];
  /** Places of the palm that must rest on the surface. */
  pads: readonly PadName[];
  /** Usual turn of the hand in the plane of the palm, radians. */
  skew: number;
}

type PadName = "index" | "middle" | "ring" | "pinky" | "heel" | "web" | "centre";

const FINGERS = ["index", "middle", "ring", "pinky", "thumb"] as const;
const PHALANGES = 3;
const HAND = 0;
const boneOf = (finger: number, joint: number) => 1 + finger * PHALANGES + joint;
const THUMB = 4;
const deg = MathUtils.degToRad;
/** Reach of the knuckle, middle and end joints of a finger. */
const LIMITS: readonly (readonly [number, number])[] = [
  [deg(-12), deg(88)],
  [deg(2), deg(108)],
  [deg(0), deg(72)],
];
const THUMB_LIMITS: readonly (readonly [number, number])[] = [
  [deg(-35), deg(60)],
  [deg(-45), deg(40)],
  [deg(-12), deg(55)],
  [deg(-18), deg(70)],
];
/** Skin gives way this much where it presses. */
const PRESS = 0.0004;
/** Fingers of an open hand about to grasp. */
const OPEN = [deg(2), deg(24), deg(14)] as const;
/** Fingers around a bar, before they adapt to it. */
const WRAPPED = [deg(48), deg(74), deg(44)] as const;

const point = new Vector3();
const turn = new Quaternion();
const spin = new Matrix4();
const shift = new Matrix4();

/** The skin of one hand in the rest pose, and enough of its skeleton to bend it away from the scene. */
export class HandModel {
  readonly bone: Bone;
  readonly fingerBones: Bone[] = [];
  private readonly heads: Vector3[] = [];
  private readonly rest: Quaternion[] = [];
  /** Moves the rest pose to the current one, per bone. */
  private readonly moved: Matrix4[] = [];
  private readonly count: number;
  private readonly points: Float32Array;
  private readonly bones: Uint8Array;
  private readonly weights: Float32Array;
  /** Vertices carried mostly by each bone that can touch what the hand holds: all but the back of the hand. */
  private readonly groups: number[][] = [];
  private readonly ahead = new Vector3();
  private readonly across = new Vector3();
  private readonly palm = new Vector3();
  private readonly reach: number;
  private readonly tips: Vector3[] = [];
  private readonly flexAxes: Vector3[] = [];
  private readonly closeIn: Quaternion[] = [];
  /** Middle of the inner side of every phalanx. */
  private readonly phalanxPads: number[][] = [];
  private readonly pads = new Map<PadName, number[]>();
  /** Skin on the palm's side of hand and finger roots: what can rest on something. */
  private readonly sole: number[] = [];

  constructor(
    mesh: SkinnedMesh,
    private readonly side: Side,
  ) {
    const { skeleton, geometry } = mesh;
    const names = [`hand_${side}`, ...FINGERS.flatMap((f) => [1, 2, 3].map((j) => `${f}_0${j}_${side}`))];
    const slots = new Map<number, number>();
    const scale = new Vector3();
    names.forEach((name, i) => {
      const index = skeleton.bones.findIndex((b) => b.name === name);
      if (index < 0) throw new Error(`character.glb has no bone "${name}"`);
      slots.set(index, i);
      const head = new Vector3();
      const rest = new Quaternion();
      skeleton.boneInverses[index]!.clone().invert().decompose(head, rest, scale);
      this.heads.push(head);
      this.rest.push(rest);
      this.moved.push(new Matrix4());
      this.groups.push([]);
      if (i > 0) this.fingerBones.push(skeleton.bones[index]!);
    });
    this.bone = skeleton.bones.find((b) => b.name === names[HAND])!;

    const position = geometry.getAttribute("position");
    const index = geometry.getAttribute("skinIndex");
    const weight = geometry.getAttribute("skinWeight");
    const normal = geometry.getAttribute("normal");
    const normals: Vector3[] = [];
    const points: number[] = [];
    const bones: number[] = [];
    const weights: number[] = [];
    for (let v = 0; v < position.count; v++) {
      const own: [number, number][] = [];
      let total = 0;
      for (let k = 0; k < 4; k++) {
        const w = weight.getComponent(v, k);
        const slot = slots.get(index.getComponent(v, k));
        if (slot === undefined || w <= 0) continue;
        own.push([slot, w]);
        total += w;
      }
      // The rest belongs to the other hand or to the forearm.
      if (total < 0.98) continue;
      const n = points.length / 3;
      normals.push(new Vector3().fromBufferAttribute(normal, v));
      points.push(position.getX(v), position.getY(v), position.getZ(v));
      own.sort((a, b) => b[1] - a[1]);
      this.groups[own[0]![0]]!.push(n);
      for (let k = 0; k < 4; k++) {
        bones.push(own[k]?.[0] ?? 0);
        weights.push((own[k]?.[1] ?? 0) / total);
      }
    }
    this.points = Float32Array.from(points);
    this.bones = Uint8Array.from(bones);
    this.weights = Float32Array.from(weights);
    this.count = points.length / 3;
    if (this.count === 0) throw new Error("character.glb: the hands have no skin");

    const wrist = this.heads[HAND]!;
    const knuckles = new Vector3();
    for (let f = 0; f < THUMB; f++) knuckles.addScaledVector(this.heads[boneOf(f, 0)]!, 0.25);
    this.ahead.subVectors(knuckles, wrist);
    this.reach = this.ahead.length();
    this.ahead.normalize();
    this.across.subVectors(this.heads[boneOf(0, 0)]!, this.heads[boneOf(3, 0)]!);
    this.across.addScaledVector(this.ahead, -this.across.dot(this.ahead)).normalize();
    this.palm.crossVectors(this.ahead, this.across);
    if (side === "r") this.palm.negate();

    for (let f = 0; f < FINGERS.length; f++) {
      // The far end of a finger is where its skin ends.
      const last = this.heads[boneOf(f, 2)]!;
      const d = new Vector3().subVectors(last, this.heads[boneOf(f, 1)]!).normalize();
      let far = 0;
      for (const v of this.groups[boneOf(f, 2)]!) far = Math.max(far, this.restPoint(v).sub(last).dot(d));
      this.tips.push(last.clone().addScaledVector(d, far));
      const first = new Vector3().subVectors(this.heads[boneOf(f, 1)]!, this.heads[boneOf(f, 0)]!).normalize();
      if (f === THUMB) {
        // It bends towards the other fingers, not towards the palm.
        const inward = this.palm.clone().multiplyScalar(0.75).addScaledVector(this.across, -0.65);
        this.flexAxes.push(new Vector3().crossVectors(d, inward).normalize());
        this.closeIn.push(new Quaternion());
        continue;
      }
      this.flexAxes.push(new Vector3().crossVectors(first, this.palm).normalize());
      // The rest pose spreads the fingers; closed ones lie side by side.
      const together = first.clone().lerp(this.ahead, 0.8).normalize();
      this.closeIn.push(new Quaternion().setFromUnitVectors(first, together));
    }
    this.findPads(normals);
    this.groups.forEach((group, bone) => {
      if (bone <= THUMB * PHALANGES) this.groups[bone] = group.filter((v) => normals[v]!.dot(this.palm) > -0.35);
    });
  }

  /** Marks the places of the palm that take part in a hold. */
  private findPads(normals: readonly Vector3[]) {
    const heads = [0, 1, 2, 3].map((f) => this.heads[boneOf(f, 0)]!);
    const pinky = heads[3]!;
    const near = (centre: Vector3, reach: number, facing: number) => {
      const found: number[] = [];
      for (let v = 0; v < this.count; v++) {
        const off = this.restPoint(v).sub(centre);
        // Distance seen from the palm: how deep the joint lies under the skin does not matter.
        off.addScaledVector(this.palm, -off.dot(this.palm));
        if (off.length() < reach && normals[v]!.dot(this.palm) > facing) found.push(v);
      }
      if (found.length === 0) throw new Error("character.glb: a pad of the palm has no skin");
      return found;
    };
    FINGERS.slice(0, THUMB).forEach((name, f) => this.pads.set(name as PadName, near(heads[f]!, 0.0085, 0.4)));
    this.pads.set("heel", near(pinky.clone().addScaledVector(this.ahead, -0.024), 0.011, 0.4));
    this.pads.set(
      "centre",
      near(heads[1]!.clone().add(heads[2]!).multiplyScalar(0.5).addScaledVector(this.ahead, -0.03), 0.012, 0.4),
    );
    const web = heads[0]!.clone().lerp(this.heads[boneOf(THUMB, 1)]!, 0.45);
    const order = Array.from({ length: this.count }, (_, v) => v).sort(
      (a, b) => this.restPoint(a).distanceToSquared(web) - this.restPoint(b).distanceToSquared(web),
    );
    this.pads.set("web", order.slice(0, 16));
    for (let f = 0; f < THUMB; f++) {
      const chain = [0, 1, 2].map((j) => this.heads[boneOf(f, j)]!).concat(this.tips[f]!);
      for (let j = 0; j < PHALANGES; j++) {
        const bone = new Vector3().subVectors(chain[j + 1]!, chain[j]!);
        const inward = new Vector3().crossVectors(this.flexAxes[f]!, bone).normalize();
        this.phalanxPads.push(
          this.groups[boneOf(f, j)]!.filter((v) => {
            const along = this.restPoint(v).sub(chain[j]!).dot(bone) / bone.lengthSq();
            return along > 0.25 && along < 0.85 && normals[v]!.dot(inward) > 0.3;
          }),
        );
      }
    }
    const roots = new Set([HAND, 0, 1, 2, 3].map((k, i) => (i === 0 ? k : boneOf(k, 0))));
    for (const bone of roots)
      for (const v of this.groups[bone]!) if (normals[v]!.dot(this.palm) > 0.1) this.sole.push(v);
  }

  /** Smallest distance from any of these vertices to the surface. */
  private nearest(surface: Surface, vertices: readonly number[]): number {
    let least = Infinity;
    for (const v of vertices) {
      const { x, y, z } = this.skin(v);
      least = Math.min(least, surface(x, y, z));
    }
    return least;
  }

  private restPoint(v: number): Vector3 {
    return point.fromArray(this.points, v * 3);
  }

  /** Where a skin vertex is now. */
  private skin(v: number): Vector3 {
    let x = 0;
    let y = 0;
    let z = 0;
    const a = this.points[v * 3]!;
    const b = this.points[v * 3 + 1]!;
    const c = this.points[v * 3 + 2]!;
    for (let k = v * 4; k < v * 4 + 4; k++) {
      const w = this.weights[k]!;
      if (w === 0) continue;
      const m = this.moved[this.bones[k]!]!.elements;
      x += w * (m[0]! * a + m[4]! * b + m[8]! * c + m[12]!);
      y += w * (m[1]! * a + m[5]! * b + m[9]! * c + m[13]!);
      z += w * (m[2]! * a + m[6]! * b + m[10]! * c + m[14]!);
    }
    return point.set(x, y, z);
  }

  /** Smallest distance from the skin carried by a bone to the surface. */
  private gap(surface: Surface, bone: number): number {
    return this.nearest(surface, this.groups[bone]!);
  }

  /** Turns a joint about its head, on top of its parent. */
  private bend(bone: number, parent: number, rotation: Quaternion) {
    const head = this.heads[bone]!;
    spin.makeRotationFromQuaternion(rotation);
    this.moved[bone]!.copy(this.moved[parent]!)
      .multiply(shift.makeTranslation(head.x, head.y, head.z))
      .multiply(spin)
      .multiply(shift.makeTranslation(-head.x, -head.y, -head.z));
  }

  private bendFinger(finger: number, angles: readonly number[]) {
    for (let j = 0; j < PHALANGES; j++) {
      turn.setFromAxisAngle(this.flexAxes[finger]!, angles[j]!);
      // Spread first, then curl, so that closed fingers stay parallel.
      if (j === 0) turn.multiply(this.closeIn[finger]!);
      this.bend(boneOf(finger, j), j === 0 ? HAND : boneOf(finger, j - 1), turn);
    }
  }

  private bendThumb([oppose, lift, middle, end]: readonly number[]) {
    turn.setFromAxisAngle(this.ahead, oppose!).multiply(aside.setFromAxisAngle(this.palm, lift!));
    this.bend(boneOf(THUMB, 0), HAND, turn);
    this.bend(boneOf(THUMB, 1), boneOf(THUMB, 0), turn.setFromAxisAngle(this.flexAxes[THUMB]!, middle!));
    this.bend(boneOf(THUMB, 2), boneOf(THUMB, 1), turn.setFromAxisAngle(this.flexAxes[THUMB]!, end!));
  }

  /** Lays the palm of the right hand on the surface, then closes every finger joint by joint until its skin touches. */
  grasp(surface: Surface, approach: Approach, near?: Hold): Hold {
    const across = new Vector3().crossVectors(approach.palm, approach.ahead).negate();
    const from = new Matrix4().makeBasis(this.ahead, this.across, this.palm).transpose();
    const base = new Matrix4().makeBasis(approach.ahead, across, approach.palm).multiply(from);
    const at = new Vector3();
    const facing = new Matrix4();
    let fingers: number[][] = [];
    let thumb: number[] = [];

    /** Turns the hand in the plane of the palm and about its length, and lowers it until it rests. */
    const lay = (depth: number, skew: number, tip: number) => {
      facing
        .makeRotationFromQuaternion(
          turn.setFromAxisAngle(approach.palm, skew).multiply(aside.setFromAxisAngle(approach.ahead, tip)),
        )
        .multiply(base);
      const contact = point.copy(this.heads[HAND]!).addScaledVector(this.ahead, this.reach * depth);
      at.copy(approach.through).sub(contact.applyMatrix4(facing));
      this.moved[HAND]!.copy(facing).setPosition(at);
      fingers.forEach((angles, f) => this.bendFinger(f, angles));
      this.bendThumb(thumb);
      // The surface is locally flat, so a few corrections are enough.
      for (let i = 0; i < 7; i++) {
        const gap = this.nearest(surface, this.sole) + PRESS;
        if (Math.abs(gap) < 0.00015) break;
        shift.makeTranslation(approach.palm.x * gap, approach.palm.y * gap, approach.palm.z * gap);
        for (const bone of this.moved) bone.premultiply(shift);
      }
    };
    const looseness = () => {
      let sum = 0;
      for (const pad of approach.pads) {
        sum += Math.max(0, this.nearest(surface, this.pads.get(pad)!) * 1000 - 2) ** 2;
      }
      return sum;
    };

    let best = { cost: Infinity, depth: 1, skew: 0, tip: 0, fingers, thumb };
    for (const depth of near ? [near.found.depth] : approach.depths) {
      let skew = near?.found.skew ?? approach.skew;
      let tip = near?.found.tip ?? 0;
      fingers = near?.found.fingers ?? Array.from({ length: THUMB }, () => [...WRAPPED]);
      thumb = near?.found.thumb ?? [deg(25), deg(-10), deg(10), deg(10)];
      for (let round = 0; round < 2; round++) {
        const cost = () => {
          lay(depth, skew, tip);
          return looseness() + ((skew - approach.skew) / deg(8)) ** 2 + (tip / deg(14)) ** 2;
        };
        let value = cost();
        for (let step = deg(9); step > deg(0.8); step *= 0.5) {
          for (const change of [
            [step, 0],
            [-step, 0],
            [0, step],
            [0, -step],
          ] as const) {
            skew += change[0];
            tip += change[1];
            const next = cost();
            if (next < value) value = next;
            else {
              skew -= change[0];
              tip -= change[1];
            }
          }
        }
        lay(depth, skew, tip);
        fingers = fingers.map((angles, f) => this.close(surface, f, round === 0 && !near ? WRAPPED : angles));
        thumb = this.closeThumb(surface, approach, round === 0 && !near ? undefined : thumb);
      }
      lay(depth, skew, tip);
      fingers = fingers.map((angles, f) => this.close(surface, f, angles));
      let cost = looseness();
      for (let f = 0; f < THUMB; f++) {
        for (let j = 1; j < PHALANGES; j++) cost += Math.max(0, this.gap(surface, boneOf(f, j)) * 1000 - 1) ** 2;
      }
      if (cost < best.cost) best = { cost, depth, skew, tip, fingers, thumb };
    }
    ({ fingers, thumb } = best);
    lay(best.depth, best.skew, best.tip);
    thumb = this.closeThumb(surface, approach, thumb);
    const found = { ...best, thumb };
    const closed = this.shape();
    fingers = fingers.map(() => [...OPEN]);
    fingers.forEach((angles, f) => this.bendFinger(f, angles));
    this.bendThumb([thumb[0]! * 0.4, thumb[1]! * 0.4 - deg(12), 0, 0]);
    return { closed, open: this.shape(), found };
  }

  private shape(): Shape {
    return this.moved.map((m) => m.clone());
  }

  /**
   * Wraps a finger around the surface. All three joints move together: closing them one after the other would jam the
   * first against the surface with its far end and leave the next ones straight.
   */
  private close(surface: Surface, finger: number, from: readonly number[]): number[] {
    const angles = [...from];
    const cost = () => {
      this.bendFinger(finger, angles);
      let sum = 0;
      for (let j = 0; j < PHALANGES; j++) {
        const inside = Math.max(0, -(this.gap(surface, boneOf(finger, j)) + PRESS) * 1000);
        const apart = Math.max(0, this.nearest(surface, this.phalanxPads[finger * PHALANGES + j]!) * 1000);
        sum += inside * inside * 40 + apart * apart + ((angles[j]! - WRAPPED[j]!) / deg(30)) ** 2;
      }
      return sum;
    };
    if (from === WRAPPED) {
      // Start from the best of a coarse sweep: a descent alone may end up curled beside the surface.
      let least = Infinity;
      let start = angles.slice();
      for (let base = 10; base <= 80; base += 14) {
        for (let middle = 24; middle <= 104; middle += 16) {
          for (const end of [25, 55]) {
            angles.splice(0, PHALANGES, deg(base), deg(middle), deg(end));
            const value = cost();
            if (value >= least) continue;
            least = value;
            start = angles.slice();
          }
        }
      }
      angles.splice(0, PHALANGES, ...start);
    }
    descend(angles, LIMITS, cost, deg(8), deg(0.3));
    this.bendFinger(finger, angles);
    return angles;
  }

  /** The thumb has more freedom than the fingers: look for the most natural contact along the wanted direction. */
  private closeThumb(surface: Surface, approach: Approach, from?: readonly number[]): number[] {
    const joint = this.heads[boneOf(THUMB, 2)]!;
    const cost = (a: readonly number[]) => {
      this.bendThumb(a);
      const gaps = [0, 1, 2].map((j) => this.gap(surface, boneOf(THUMB, j)) * 1000);
      const inside = Math.max(0, -Math.min(...gaps) - PRESS * 1000);
      const last = this.moved[boneOf(THUMB, 2)]!;
      tip.copy(this.tips[THUMB]!).applyMatrix4(last);
      base.copy(joint).applyMatrix4(last);
      const along = direction.subVectors(tip, base).normalize().dot(approach.thumb);
      // Which way the surface faces under the middle of the last phalanx.
      base.lerp(tip, 0.5);
      const e = 0.0005;
      const d = surface(base.x, base.y, base.z);
      direction
        .set(
          surface(base.x + e, base.y, base.z) - d,
          surface(base.x, base.y + e, base.z) - d,
          surface(base.x, base.y, base.z + e) - d,
        )
        .normalize();
      const facing = direction.dot(approach.thumbSide);
      return (
        inside * inside * 30 +
        (approach.pads.includes("web")
          ? Math.max(0, this.nearest(surface, this.pads.get("web")!) * 1000 - 1) ** 2 * 0.5
          : 0) +
        gaps[2]! ** 2 * 2 +
        Math.max(0, gaps[1]!) * 0.4 +
        (1 - along) * 70 +
        (1 - facing) * 30 +
        (a[0]! ** 2 + a[1]! ** 2 + a[2]! ** 2 + a[3]! ** 2) * 1.2
      );
    };
    let best: number[] = [];
    let least = Infinity;
    const starts = from ? [from] : [0, 25, 45].map((oppose) => [deg(oppose), 0, deg(10), deg(10)]);
    for (const start of starts) {
      const angles = [...start];
      const value = descend(angles, THUMB_LIMITS, () => cost(angles), deg(from ? 3 : 14), deg(0.25));
      if (value < least) {
        least = value;
        best = angles;
      }
    }
    this.bendThumb(best);
    return best;
  }

  /** Direction from the wrist to the knuckles when the hand bone is turned like this. */
  pointing(hand: Quaternion, out: Vector3): Vector3 {
    return out.copy(this.ahead).applyQuaternion(turn.copy(this.rest[HAND]!).invert()).applyQuaternion(hand);
  }

  /** The pose this hand takes for a shape found with the right one; the left hand mirrors it. */
  pose(shape: Shape): HandPose {
    const mine =
      this.side === "r" ? shape : shape.map((m) => new Matrix4().multiplyMatrices(MIRROR, m).multiply(MIRROR));
    const world = mine.map((m, i) => new Quaternion().setFromRotationMatrix(m).multiply(this.rest[i]!));
    const fingers = this.fingerBones.map((_, i) => {
      const parent = i % PHALANGES === 0 ? HAND : i;
      return world[parent]!.clone()
        .invert()
        .multiply(world[i + 1]!);
    });
    return { position: this.heads[HAND]!.clone().applyMatrix4(mine[HAND]!), rotation: world[HAND]!, fingers };
  }
}

/** Walks each angle up and down in shrinking steps while that lowers the cost, which it returns. */
function descend(
  angles: number[],
  limits: readonly (readonly [number, number])[],
  cost: () => number,
  first: number,
  last: number,
): number {
  let value = cost();
  for (let step = first; step > last; step *= 0.55) {
    for (let round = 0, better = true; better && round < 6; round++) {
      better = false;
      for (let i = 0; i < angles.length; i++) {
        for (const way of [step, -step]) {
          const before = angles[i]!;
          angles[i] = MathUtils.clamp(before + way, limits[i]![0], limits[i]![1]);
          const next = cost();
          if (next < value) {
            value = next;
            better = true;
          } else angles[i] = before;
        }
      }
    }
  }
  return value;
}

const MIRROR = new Matrix4().makeScale(-1, 1, 1);
const aside = new Quaternion();
const tip = new Vector3();
const base = new Vector3();
const direction = new Vector3();

/** Rim of a steering wheel about the z axis, facing the driver on +z. */
export function rim(radius: number, thickness: number): Surface {
  return (x, y, z) => Math.hypot(Math.hypot(x, y) - radius, z) - thickness / 2;
}

/**
 * Hold at three o'clock: the tube across the roots of the fingers, fingers behind it, thumb along its face.
 * `roll` turns the hand about the tube, knuckles towards the driver.
 */
export function rimApproach(radius: number, thickness: number, roll: number): Approach {
  const out = new Vector3(Math.cos(roll), 0, Math.sin(roll));
  return {
    ahead: new Vector3(Math.sin(roll), 0, -Math.cos(roll)),
    palm: out.clone().negate(),
    through: new Vector3(radius, 0, 0).addScaledVector(out, thickness / 2),
    thumb: new Vector3(0, 1, 0),
    thumbSide: new Vector3(0, 0, 1),
    depths: [0.82, 0.86, 0.9],
    pads: ["index", "middle", "ring", "pinky", "heel", "web"],
    // A bar crosses the palm at a slant, from the root of the index to the pad under the little finger.
    skew: deg(-22),
  };
}

/** Half the width and height of a gear knob standing on the y axis, centred at the origin. */
const KNOB = new Vector3(0.0235, 0.029, 0.0235);

export const knob: Surface = (x, y, z) => {
  const near = Math.hypot(x / KNOB.x, y / KNOB.y, z / KNOB.z);
  const slope = Math.hypot(x / KNOB.x ** 2, y / KNOB.y ** 2, z / KNOB.z ** 2);
  return slope === 0 ? -KNOB.x : (near * (near - 1)) / slope;
};

/** Right hand over the knob from behind: palm on top, fingers down its front, thumb on the driver's side. */
export function knobApproach(): Approach {
  const slope = deg(22);
  const palm = new Vector3(0, -Math.cos(slope), Math.sin(slope));
  const top = palm.clone().negate().multiply(KNOB);
  return {
    ahead: new Vector3(0, -Math.sin(slope), -Math.cos(slope)),
    palm,
    through: top.clone().multiply(KNOB).divideScalar(top.length()),
    thumb: new Vector3(0.1, -0.55, -0.83).normalize(),
    thumbSide: new Vector3(-1, 0.1, 0.1).normalize(),
    depths: [0.7, 0.8, 0.9],
    pads: ["centre"],
    skew: 0,
  };
}
