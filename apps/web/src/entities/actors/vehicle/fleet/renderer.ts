import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DynamicDrawUsage,
  Euler,
  Frustum,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Sphere,
  Vector3,
  type Camera,
} from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";

import * as Engine from "@arraona/engine";
import { CAR, runtime } from "@arraona/shared";

import { dressBody, type FleetUniforms } from "./material";
import { SILHOUETTES, axlesOf, lightMesh, type Entry } from "./model";

/** Metres up to which a car keeps its modelled wheels and mirrors. */
const NEAR = 45;
const REACH = 420;
/** Cars this close may throw a shadow into view from outside it. */
const SHADOW_REACH = 35;
const RADIUS = 2.6;

function upload(attribute: InstancedBufferAttribute, count: number) {
  // A shorter visible prefix must not discard writes still waiting for the renderer.
  const pending = attribute.updateRanges[0];
  const size = count * attribute.itemSize;
  if (pending) pending.count = Math.max(pending.count, size);
  else attribute.addUpdateRange(0, size);
  attribute.needsUpdate = true;
}

/** Parked cars keep their paint and lights. A new pose or a different occupant invalidates a slot. */
class ParkedSlots {
  private readonly poses: number[] = [];
  dirty = false;

  /** Marks a slot dirty only when its occupant or pose changes. */
  changed(index: number, poseId: number) {
    if (this.poses[index] === poseId) return false;
    this.poses[index] = poseId;
    this.dirty = true;
    return true;
  }
}

/** Draws many light cars with one instanced mesh per silhouette and distance, plus one for all near wheels. The room is
 * per silhouette, near and far; cars that no longer fit are left out. */
export class Fleet {
  readonly root = new Group();
  private readonly bodies: InstancedMesh[] = [];
  private readonly signals: InstancedBufferAttribute[] = [];
  private readonly wheel: InstancedMesh;
  /** By silhouette. */
  readonly materials: MeshStandardMaterial[] = [];
  readonly eye = new Vector3();
  private readonly geometries: BufferGeometry[] = [];
  /** The damaged cars drawn in this frame. */
  private readonly shown: Engine.Wreck[] = [];
  private readonly axles: [front: number, rear: number][];
  private readonly uniforms: FleetUniforms = { uNight: { value: 0 } };
  private readonly frustum = new Frustum();
  private readonly view = new Matrix4();
  private readonly sphere = new Sphere(new Vector3(), RADIUS);
  private readonly euler = new Euler(0, 0, 0, "YXZ");
  private readonly quaternion = new Quaternion();
  private readonly offset = new Vector3();
  private readonly one = new Vector3(1, 1, 1);
  private readonly local = new Matrix4();

  private nextPose = 0;
  private readonly parkedBodies?: ParkedSlots[];
  private readonly parkedWheels?: ParkedSlots;

  /** Allocate per-silhouette instance buffers for the near and far capacities. */
  constructor({ scene }: GLTF, room: readonly [near: number, far: number], kind: "parked" | "traffic") {
    this.axles = SILHOUETTES.map((name) => axlesOf(scene, name));
    for (const name of SILHOUETTES) {
      const near = lightMesh(scene, name);
      const material = dressBody(near.material, near.userData.plate as number[] | undefined, this.uniforms);
      this.materials.push(material);
      for (const [i, source] of [near, lightMesh(scene, `${name}_far`)].entries()) {
        const capacity = room[i]!;
        // Two fleets share the model, but each owns the attribute it writes.
        const geometry = source.geometry.clone();
        if (runtime.webgpu && !geometry.hasAttribute("aHurt")) {
          geometry.setAttribute(
            "aHurt",
            new BufferAttribute(new Uint8Array(geometry.getAttribute("position").count * 4), 4, true),
          );
        }
        const signal = new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(DynamicDrawUsage);
        geometry.setAttribute("aSignal", signal);
        const mesh = this.add(new InstancedMesh(geometry, material, capacity));
        mesh.setColorAt(0, new Color());
        mesh.instanceColor!.setUsage(DynamicDrawUsage);
        this.geometries.push(geometry);
        this.bodies.push(mesh);
        this.signals.push(signal);
      }
    }
    if (kind === "parked") {
      this.parkedBodies = this.bodies.map(() => new ParkedSlots());
      this.parkedWheels = new ParkedSlots();
    }
    const { geometry, material } = lightMesh(scene, "wheel");
    this.wheel = this.add(
      new InstancedMesh(geometry, material, (room[0] * SILHOUETTES.length + Engine.MAX_WRECKS) * 4),
    );
  }

  /** Registers an instanced mesh whose visibility is managed per car. */
  private add(mesh: InstancedMesh) {
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.count = 0;
    // Culling is done car by car in draw().
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = true;
    this.root.add(mesh);
    return mesh;
  }

  /** Poses the body; wheels are only needed when the car is drawn nearby. */
  place(
    entry: Entry,
    x: number,
    y: number,
    z: number,
    heading: number,
    pitch: number,
    roll: number,
    spin: number,
    steer: number,
  ) {
    const { euler, quaternion, offset, one } = this;
    entry.matrix.compose(offset.set(x, y, z), quaternion.setFromEuler(euler.set(pitch, heading, roll)), one);
    entry.spin = spin;
    entry.steer = steer;
    entry.wheelsDirty = true;
    if (entry.parked) entry.poseId = ++this.nextPose;
  }

  /** Computes world-space wheel transforms from the body pose and axle offsets. */
  private placeWheels(entry: Entry) {
    const { euler, quaternion, offset, one, local } = this;
    const axle = this.axles[entry.silhouette]!;
    for (let i = 0; i < 4; i++) {
      const left = i % 2 === 0;
      // A left wheel is a right one turned half way round, so it rolls the other way about its own axis.
      euler.set(left ? entry.spin : -entry.spin, (left ? Math.PI : 0) + (i < 2 ? entry.steer : 0), 0);
      offset.set((left ? -0.5 : 0.5) * CAR.track, CAR.wheelRadius, axle[i < 2 ? 0 : 1]);
      entry.wheels[i]!.multiplyMatrices(entry.matrix, local.compose(offset, quaternion.setFromEuler(euler), one));
    }
    entry.wheelsDirty = false;
  }

  /** Starts a frame and resets instance counts and previously shown wrecks. */
  begin(camera: Camera, night: number) {
    camera.updateMatrixWorld();
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.frustum.setFromProjectionMatrix(
      this.view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    );
    this.uniforms.uNight.value = night;
    for (const mesh of this.bodies) mesh.count = 0;
    this.wheel.count = 0;
    for (const { mesh } of this.shown) mesh.visible = false;
    this.shown.length = 0;
  }

  /** Adds a body if its silhouette and distance bucket has capacity. */
  private drawBody(entry: Entry, near: boolean) {
    const slot = entry.silhouette * 2 + (near ? 0 : 1);
    const mesh = this.bodies[slot]!;
    if (mesh.count === mesh.instanceMatrix.count) return false;
    const index = mesh.count++;
    if (!this.parkedBodies || this.parkedBodies[slot]!.changed(index, entry.poseId)) {
      mesh.setMatrixAt(index, entry.matrix);
      mesh.setColorAt(index, entry.color);
      this.signals[slot]!.setXYZW(index, entry.brake, entry.left, entry.right, entry.plate);
    }
    return true;
  }

  /** Adds four near wheels, reusing unchanged parked transforms. */
  private drawWheels(entry: Entry) {
    const { wheel } = this;
    if (this.parkedWheels && !this.parkedWheels.changed(wheel.count / 4, entry.poseId)) {
      wheel.count += 4;
      return;
    }
    if (entry.wheelsDirty) this.placeWheels(entry);
    for (const matrix of entry.wheels) wheel.setMatrixAt(wheel.count++, matrix);
  }

  /** Culls a car and submits its body or wreck and nearby wheels. */
  draw(entry: Entry) {
    const { sphere } = this;
    sphere.center.setFromMatrixPosition(entry.matrix);
    sphere.center.y += 0.8;
    const distance = sphere.center.distanceTo(this.eye);
    if (distance > REACH || (distance > SHADOW_REACH && !this.frustum.intersectsSphere(sphere))) return;
    const near = distance < NEAR || entry.wreck !== null;
    if (entry.wreck) {
      entry.wreck.show(entry);
      this.shown.push(entry.wreck);
    } else {
      if (!this.drawBody(entry, near)) return;
    }
    if (near) this.drawWheels(entry);
  }

  /** Uploads changed instance buffers after all visible cars have been submitted. */
  end() {
    for (let i = 0; i < this.bodies.length; i++) {
      const mesh = this.bodies[i]!;
      mesh.visible = mesh.count > 0;
      if (!mesh.visible) continue;
      const slots = this.parkedBodies?.[i];
      if (slots) {
        if (!slots.dirty) continue;
        slots.dirty = false;
      }
      upload(mesh.instanceMatrix, mesh.count);
      upload(mesh.instanceColor!, mesh.count);
      upload(this.signals[i]!, mesh.count);
    }
    this.wheel.visible = this.wheel.count > 0;
    if (this.wheel.visible && (!this.parkedWheels || this.parkedWheels.dirty)) {
      upload(this.wheel.instanceMatrix, this.wheel.count);
      if (this.parkedWheels) this.parkedWheels.dirty = false;
    }
  }

  /** The wheel and all textures belong to the loaded model, which other fleets share. */
  dispose() {
    for (const mesh of [...this.bodies, this.wheel]) mesh.dispose();
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
  }
}
