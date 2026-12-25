import {
  Box3,
  type BufferGeometry,
  type Object3D,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  PerspectiveCamera,
  type Scene,
  type Texture,
  Vector3,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { float, mix, positionGeometry, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

import { runtime, type CarSize, type CarState } from "@arraona/shared";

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

const bumperPath = `
  // Undo the bumper's rotation around the rear axle's turn centre.
  // Rationalized lateral offset stays finite even at zero curvature.
  void bumperPath(inout float x, inout float z, float k, float overhang) {
    float offset = 2.0 * x - k * (x * x + z * (z + 2.0 * overhang));
    float radius = sqrt(max(0.0, 1.0 - k * offset));
    float halfTurn = k * z / (1.0 - k * x + radius);
    x = abs(offset / (1.0 + radius));
    if (abs(k) > 0.0001) z = 2.0 * atan(halfTurn) / k;
  }`;

/** Draw after the compositor, without clearing the main camera or reading pixels back. */
class ParkingMonitor {
  readonly target = new WebGLRenderTarget(576, 384);
  private readonly camera = new OrthographicCamera();
  private readonly scale = new Vector2();
  private readonly screen: Mesh<PlaneGeometry, ShaderMaterial | MeshBasicNodeMaterial>;

  private readonly curvature = { value: 0 };

  /** Size the parking overlay from the vehicle footprint. */
  constructor({ width, length, wheelbase }: CarSize, height: number) {
    const material = runtime.webgpu
      ? this.nodeMaterial(width, length, wheelbase, height)
      : new ShaderMaterial({
          depthTest: false,
          depthWrite: false,
          uniforms: {
            feed: { value: this.target.texture },
            scale: { value: this.scale },
            halfWidth: { value: width / 2 },
            overhang: { value: (length - wheelbase) / 2 },
            curvature: this.curvature,
            height: { value: height },
          },
          vertexShader: `
        uniform vec2 scale;
        varying vec2 feedUv;
        void main() {
          feedUv = vec2(1.0 - uv.x, uv.y);
          gl_Position = vec4(position.x * scale.x, 0.95 - (0.5 - position.y) * scale.y, 0.0, 1.0);
        }`,
          fragmentShader: `
        ${bumperPath}
        uniform sampler2D feed;
        uniform float halfWidth, height, overhang, curvature;
        varying vec2 feedUv;
        void main() {
          vec3 color = texture2D(feed, feedUv).rgb;
          // Project onto the road behind the bumper. The mirrored feed is positive left.
          float slope = (feedUv.y * 4.0 - 3.0) * tan(radians(19.0));
          float down = sin(0.07) - slope * cos(0.07);
          float depth = height / max(down, 0.001);
          float x = (feedUv.x - 0.5) * 6.0 * tan(radians(19.0)) * depth;
          float z = depth * (cos(0.07) + slope * sin(0.07));
          bumperPath(x, z, curvature, overhang);
          float line = abs(x - halfWidth);
          if (x < halfWidth && x > halfWidth * 0.65)
            line = min(line, min(abs(z - 1.4), abs(z - 2.5)) * 0.45);
          if (z < 4.0) {
            vec3 tint = z < 1.5 ? vec3(1.,.04,.02) : z < 2.6 ? vec3(1.,.72,.02) : vec3(.05,.95,.28);
            color = mix(color, tint, .9 * (1. - smoothstep(.009,.026,line)));
          }
          vec2 edge = min(feedUv, 1. - feedUv) * vec2(576.,384.);
          if (min(edge.x,edge.y) < 5.) color = vec3(.012);
          gl_FragColor = vec4(color,1.);
          #include <colorspace_fragment>
        }`,
        });
    this.screen = new Mesh(new PlaneGeometry(), material);
    this.screen.frustumCulled = false;
  }

  /** The same projection and parking guides as the WebGL overlay, expressed as nodes. */
  private nodeMaterial(width: number, length: number, wheelbase: number, height: number) {
    const material = new MeshBasicNodeMaterial({ depthTest: false, depthWrite: false });
    const scale = uniform(this.scale);
    material.vertexNode = vec4(
      positionGeometry.x.mul(scale.x),
      float(0.95).sub(float(0.5).sub(positionGeometry.y).mul(scale.y)),
      0,
      1,
    );

    const feedUv = vec2(float(1).sub(uv().x), uv().y);
    const slope = feedUv.y
      .mul(4)
      .sub(3)
      .mul(Math.tan((19 * Math.PI) / 180));
    const down = float(Math.sin(0.07)).sub(slope.mul(Math.cos(0.07)));
    const depth = float(height).div(down.max(0.001));
    const x = feedUv.x
      .sub(0.5)
      .mul(6 * Math.tan((19 * Math.PI) / 180))
      .mul(depth);
    const z = depth.mul(slope.mul(Math.sin(0.07)).add(Math.cos(0.07)));
    const curvature = uniform(0).onRenderUpdate(() => this.curvature.value);
    const offset = x.mul(2).sub(curvature.mul(x.mul(x).add(z.mul(z.add(length - wheelbase)))));
    const radius = float(1).sub(curvature.mul(offset)).max(0).sqrt();
    const halfTurn = curvature.mul(z).div(float(1).sub(curvature.mul(x)).add(radius));
    const pathX = offset.div(radius.add(1)).abs();
    const pathZ = curvature.abs().greaterThan(0.0001).select(halfTurn.atan().mul(2).div(curvature), z);
    const halfWidth = width / 2;
    const crossLine = pathZ.sub(1.4).abs().min(pathZ.sub(2.5).abs()).mul(0.45);
    const line = pathX
      .lessThan(halfWidth)
      .and(pathX.greaterThan(halfWidth * 0.65))
      .select(pathX.sub(halfWidth).abs().min(crossLine), pathX.sub(halfWidth).abs());
    const tint = pathZ
      .lessThan(1.5)
      .select(vec3(1, 0.04, 0.02), pathZ.lessThan(2.6).select(vec3(1, 0.72, 0.02), vec3(0.05, 0.95, 0.28)));
    const feed = texture(this.target.texture, feedUv).rgb;
    const guide = pathZ.lessThan(4).select(
      float(1)
        .sub(smoothstep(0.009, 0.026, line))
        .mul(0.9),
      float(0),
    );
    const color = mix(feed, tint, guide);
    const edge = feedUv.min(vec2(1).sub(feedUv)).mul(vec2(576, 384));
    material.colorNode = edge.x.min(edge.y).lessThan(5).select(vec3(0.012), color);
    material.toneMapped = false;
    return material;
  }

  /** Draw the reversing overlay at the viewport size and curvature in inverse metres. */
  draw(gl: WebGLRenderer, width: number, height: number, curvature: number) {
    this.curvature.value = curvature;
    const w = Math.min(300, width * 0.46, height * 0.32);
    this.scale.set((2 * w) / width, (2 * w) / (1.5 * height));
    const clear = gl.autoClear;
    try {
      gl.autoClear = false;
      gl.render(this.screen, this.camera);
    } finally {
      gl.autoClear = clear;
    }
  }

  /** Release the monitor render target and overlay resources. */
  dispose() {
    this.target.dispose();
    this.screen.geometry.dispose();
    this.screen.material.dispose();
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
