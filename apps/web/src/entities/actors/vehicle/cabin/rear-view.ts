import {
  Box3,
  type BufferGeometry,
  type Object3D,
  PerspectiveCamera,
  type Scene,
  type Texture,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";

import { type CarSize, type CarState } from "@arraona/shared";

import { ParkingMonitor } from "./parking-monitor";

// One wide rear view. A single authored mesh can contain both door mirrors.
const ASPECT = 3;
const side = (x: number) => (x < -0.4 ? 0 : x > 0.4 ? 2 : 1);

/** Map mirror surfaces onto the rear camera texture. */
export function mapMirrors(geometry: BufferGeometry, slot: number) {
  const position = geometry.getAttribute("position");
  const part = geometry.getAttribute("aPart");
  const uv = geometry.getAttribute("uv");
  const bounds = [new Box3(), new Box3(), new Box3()];
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) {
    if (part.getX(i) !== slot) continue;
    point.fromBufferAttribute(position, i);
    bounds[side(point.x)]!.expandByPoint(point);
  }
  for (let i = 0; i < position.count; i++) {
    if (part.getX(i) !== slot) continue;
    const x = position.getX(i),
      y = position.getY(i);
    const index = side(x);
    const { min, max } = bounds[index]!;
    const width = Math.max(0.001, max.x - min.x),
      height = Math.max(0.001, max.y - min.y);
    // The camera faces +Z, so car-right is image-left. Flip once, including
    // the crop centres, and preserve the aspect of each mirror face.
    const size = Math.min(index === 1 ? 0.51 : 0.32, (0.94 * width) / (height * ASPECT));
    const u = 0.5 + (1 - index) * 0.31 - ((x - (min.x + max.x) / 2) * size) / width;
    const v = 0.5 + ((y - (min.y + max.y) / 2) * size * ASPECT) / width;
    uv.setXY(i, u, v);
  }
}

export class RearView {
  readonly image: { value: Texture | null } = { value: null };
  readonly seated = { value: false };
  readonly reverse = { value: false };
  private monitor?: ParkingMonitor;
  private readonly at = new Vector3();
  private readonly camera = new PerspectiveCamera(38, ASPECT, 0.1, 240);
  private target?: WebGLRenderTarget;
  private elapsed = 0;

  /** Allocate the rear camera and its render target for this vehicle. */
  constructor(
    private readonly car: Object3D,
    private readonly size: CarSize,
    private readonly eye: readonly number[],
    private readonly mirrors: boolean,
  ) {}

  /** Draw the parking monitor when reversing, using wheel steering for the guide. */
  display(gl: WebGLRenderer, width: number, height: number, wheels: CarState["wheels"]) {
    if (!this.reverse.value || !this.monitor) return;
    // Recover centreline curvature from the two Ackermann steering angles.
    const a = Math.tan(wheels[0]!.steer);
    const b = Math.tan(wheels[1]!.steer);
    const curvature = a + b === 0 ? 0 : (2 * a * b) / ((a + b) * this.size.wheelbase);
    this.monitor.draw(gl, width, height, curvature);
  }

  /** Switch the rear camera between mirror and reversing views. */
  setReverse(reversing: boolean) {
    if (this.reverse.value === reversing) return;
    this.reverse.value = reversing;
    this.image.value = null;
    // Extend the field downwards; the mirrors keep the original upper half.
    if (reversing) {
      this.monitor ??= new ParkingMonitor(this.size, this.eye[1]!);
      this.camera.setViewOffset(576, 192, 0, 0, 576, 384);
    } else this.camera.clearViewOffset();
  }

  /** Refresh the rear feed at up to 24 Hz; dt is measured in seconds. */
  update(gl: WebGLRenderer, scene: Scene, position: Vector3, dt: number) {
    const { car, eye, camera } = this;
    const reversing = this.reverse.value;
    this.seated.value =
      this.mirrors && this.at.fromArray(eye).applyMatrix4(car.matrix).distanceToSquared(position) < 0.08 ** 2;
    if (!this.seated.value && !reversing) {
      this.image.value = null;
      return;
    }
    this.elapsed += dt;
    if (this.image.value && this.elapsed < 1 / 24) return;
    this.elapsed %= 1 / 24;
    const target = reversing ? this.monitor!.target : (this.target ??= new WebGLRenderTarget(576, 192));
    camera.position.set(0, eye[1]!, this.size.length * 0.5).applyMatrix4(car.matrix);
    camera.quaternion.copy(car.quaternion);
    camera.rotateY(Math.PI);
    camera.rotateX(-0.07);
    const previous = gl.getRenderTarget();
    const shadows = gl.shadowMap.autoUpdate;
    const shadowsNeedUpdate = gl.shadowMap.needsUpdate;
    const visible = car.visible;
    try {
      car.visible = false;
      this.image.value = null;
      // Leave pending shadow updates for the main render, where the car is visible.
      gl.shadowMap.autoUpdate = false;
      gl.shadowMap.needsUpdate = false;
      gl.setRenderTarget(target);
      if (!gl.autoClear) gl.clear();
      gl.render(scene, camera);
      this.image.value = target.texture;
    } finally {
      gl.setRenderTarget(previous);
      gl.shadowMap.autoUpdate = shadows;
      gl.shadowMap.needsUpdate = shadowsNeedUpdate;
      car.visible = visible;
    }
  }

  /** Release render targets and reset the exposed rear-view state. */
  dispose() {
    this.target?.dispose();
    this.monitor?.dispose();
    this.monitor = undefined;
    this.reverse.value = false;
    this.target = undefined;
    this.image.value = null;
  }
}
