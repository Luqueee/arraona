import {
  BufferAttribute,
  BufferGeometry,
  Color,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  type MeshStandardMaterial,
  Vector3,
} from "three";
import type { GroundHeight } from "@arraona/physics";
import { CAR } from "@arraona/shared";
import { type Blueprint, Bodywork, drawBlueprint, type Knock } from "./bodywork";
import type { Keep } from "./dents";

/** Damaged cars drawn at once. When one more is hit, the one damaged longest ago is whole again. */
export const MAX_WRECKS = 8;
/** In a pile-up the others wait for the next frames. */
const BENT_PER_FRAME = 2;
/** One out of sight is repaired rather than one in view, unless that is this many times as far away. */
const NEARBY = 60;

/** What the pool needs to know of a car of the fleet. */
export interface Wreckable {
  /** Whether it stands at the kerb rather than in the traffic. */
  parked: boolean;
  silhouette: number;
  plate: number;
  /** Pose, map coordinates. */
  matrix: Matrix4;
  color: Color;
  brake: number;
  left: number;
  right: number;
  wreck: Wreck | null;
}

/** A light model as the damage needs it. All of them have the same triangles. */
export interface LightModel {
  geometry: BufferGeometry;
  blueprint: Blueprint;
}

/** Where glass and lamps are on a light car, whose panes and lenses are only painted on. */
export function lightBlueprint(geometry: BufferGeometry, axles: readonly [front: number, rear: number]): Blueprint {
  const wheels = [-0.5, 0.5].flatMap((side) => axles.map((z) => ({ x: side * CAR.track, y: CAR.wheelRadius, z })));
  const keep: Keep = {
    wheels,
    wheelRadius: CAR.wheelRadius,
    halfWheel: 0.11,
    cabin: { min: [-0.6, 0.25, -0.75], max: [0.6, 1.2, 1.15] },
  };
  const blueprint = drawBlueprint([{ geometry, stuffOf: () => "skin" }], keep, CAR.width, CAR.length);
  const position = geometry.attributes.position!;
  const normal = geometry.attributes.normal!;
  const zone = (
    kind: Blueprint["zones"][number]["kind"],
    inside: (x: number, y: number, z: number, nx: number, nz: number) => boolean,
  ) => {
    const vertices: number[] = [];
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let v = 0; v < position.count; v++) {
      const at = [position.getX(v), position.getY(v), position.getZ(v)] as const;
      if (!inside(...at, normal.getX(v), normal.getZ(v))) continue;
      vertices.push(v);
      at.forEach((value, k) => {
        min[k] = Math.min(min[k]!, value);
        max[k] = Math.max(max[k]!, value);
      });
    }
    const none = new Uint32Array(0);
    if (vertices.length > 0)
      blueprint.zones.push({
        kind,
        min,
        max,
        bits: [{ layer: 0, triangles: [], corners: none, vertices: Uint32Array.from(vertices) }],
      });
  };
  const waist = 0.93;
  zone("windscreen", (_x, y, z, nx, nz) => y > waist && z < 0.2 && nz < -0.3 && Math.abs(nx) < 0.65);
  zone("window", (_x, y, z, nx, nz) => y > waist && z > 0.8 && nz > 0.3 && Math.abs(nx) < 0.65);
  for (const side of [-1, 1]) {
    zone("window", (x, y, z, nx) => x * side > 0.4 && y > waist && nx * side >= 0.65 && z < 0.2);
    zone("window", (x, y, z, nx) => x * side > 0.4 && y > waist && nx * side >= 0.65 && z >= 0.2);
    for (const end of [-1, 1])
      zone("lamp", (x, y, z) => x * side > 0.35 && y > 0.5 && y < 0.85 && z * end > CAR.length / 2 - 0.55);
  }
  return blueprint;
}

const NOWHERE = new Matrix4();

/** One place in the pool. Its geometry is written over with whatever car takes it. */
export class Wreck {
  readonly mesh: InstancedMesh;
  readonly bodywork: Bodywork;
  owner: Wreckable | null = null;
  /** When it was last hit, for the pool to know the oldest. */
  hitAt = 0;
  private readonly geometry = new BufferGeometry();
  private readonly signal = new InstancedBufferAttribute(new Float32Array(4), 4);
  private readonly before = new Vector3();
  private readonly now = new Vector3();
  private readonly velocity = new Vector3();
  private fresh = true;

  constructor(
    private readonly models: readonly LightModel[],
    material: MeshStandardMaterial,
    groundHeight: GroundHeight,
  ) {
    const { geometry: source, blueprint } = models[0]!;
    for (const name of ["position", "normal", "uv"]) this.geometry.setAttribute(name, source.attributes[name]!.clone());
    this.geometry.setIndex(source.index!.clone());
    this.geometry.setAttribute("aSignal", this.signal);
    // One instance rather than a plain mesh: it shares the fleet's shaders, so the first crash compiles nothing.
    const make = (geometry: BufferGeometry) => {
      const mesh = new InstancedMesh(geometry, material, 1);
      mesh.setMatrixAt(0, NOWHERE);
      mesh.setColorAt(0, new Color());
      mesh.castShadow = mesh.receiveShadow = true;
      // Culled car by car by the fleet; the bounds of the model do not hold for a piece on the ground.
      mesh.frustumCulled = false;
      mesh.visible = false;
      return mesh;
    };
    this.bodywork = new Bodywork([this.geometry], blueprint, groundHeight, make);
    this.mesh = make(this.geometry);
    this.mesh.matrixAutoUpdate = false;
  }

  take(owner: Wreckable, material: MeshStandardMaterial) {
    const { geometry, blueprint } = this.models[owner.silhouette]!;
    const uv = this.geometry.attributes.uv as BufferAttribute;
    (uv.array as Float32Array).set(geometry.attributes.uv!.array);
    uv.needsUpdate = true;
    this.bodywork.adopt(
      blueprint,
      [geometry.attributes.position!.array as Float32Array],
      [geometry.attributes.normal!.array as Float32Array],
    );
    for (const mesh of [this.mesh, ...(this.bodywork.fallen.children as InstancedMesh[])]) {
      mesh.material = material;
      mesh.setColorAt(0, owner.color);
      mesh.instanceColor!.needsUpdate = true;
    }
    this.owner = owner;
    this.fresh = true;
    owner.wreck = this;
  }

  readonly release = () => {
    if (this.owner) this.owner.wreck = null;
    this.owner = null;
    this.mesh.visible = false;
    this.bodywork.repair();
  };

  knock(knock: Knock, time: number) {
    this.hitAt = time;
    this.bodywork.knock(knock);
  }

  show({ matrix, brake, left, right, plate }: Wreckable) {
    this.signal.setXYZW(0, brake, left, right, plate);
    this.signal.needsUpdate = true;
    this.mesh.matrix.copy(matrix);
    this.mesh.visible = true;
  }

  /** Runs every frame, in sight or not. */
  update(dt: number, may: boolean): boolean {
    const { owner, bodywork, before, now, velocity } = this;
    if (!owner) return false;
    now.setFromMatrixPosition(owner.matrix);
    if (this.fresh || dt <= 0) velocity.set(0, 0, 0);
    else velocity.subVectors(now, before).divideScalar(dt);
    this.fresh = false;
    before.copy(now);
    return bodywork.update(dt, owner.matrix, velocity, may);
  }

  dispose() {
    for (const mesh of [this.mesh, ...(this.bodywork.fallen.children as InstancedMesh[])]) mesh.dispose();
    this.bodywork.dispose();
    this.geometry.dispose();
  }
}

/** The few cars of the street that are damaged, each with a mesh of its own. */
export class Wreckage {
  readonly root = new Group();
  readonly wrecks: Wreck[];
  private readonly at = new Vector3();

  constructor(models: readonly LightModel[], material: MeshStandardMaterial, groundHeight: GroundHeight) {
    this.wrecks = Array.from({ length: MAX_WRECKS }, () => new Wreck(models, material, groundHeight));
    for (const { mesh, bodywork } of this.wrecks) this.root.add(mesh, bodywork.fallen);
  }

  /** The place of a car in the pool; a car without one takes the first that is free, or else the oldest out of sight. */
  claim(owner: Wreckable, material: MeshStandardMaterial, eye: Vector3): Wreck {
    if (owner.wreck) return owner.wreck;
    let best = this.wrecks[0]!;
    let bestAge = Infinity;
    for (const wreck of this.wrecks) {
      if (!wreck.owner) {
        best = wreck;
        break;
      }
      const hidden = !wreck.mesh.visible || this.at.setFromMatrixPosition(wreck.owner.matrix).distanceTo(eye) > NEARBY;
      const age = wreck.hitAt + (hidden ? 0 : 1e6);
      if (age >= bestAge) continue;
      best = wreck;
      bestAge = age;
    }
    best.release();
    best.take(owner, material);
    return best;
  }

  update(dt: number) {
    let left = BENT_PER_FRAME;
    for (const wreck of this.wrecks) if (wreck.update(Math.min(dt, 0.05), left > 0)) left--;
  }

  /** Makes every damaged car whole again. */
  restore() {
    for (const wreck of this.wrecks) if (wreck.owner) wreck.release();
  }

  dispose() {
    for (const wreck of this.wrecks) wreck.dispose();
  }
}
