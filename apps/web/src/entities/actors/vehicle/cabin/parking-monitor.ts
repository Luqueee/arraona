import {
  LinearSRGBColorSpace,
  Mesh,
  NoToneMapping,
  OrthographicCamera,
  PlaneGeometry,
  Vector2,
  RenderTarget,
  type WebGLRenderer,
} from "three";
import {
  float,
  mix,
  positionGeometry,
  smoothstep,
  sRGBTransferOETF,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";

import type { CarSize } from "@arraona/shared";

/** Draw after the compositor, without clearing the main camera or reading pixels back. */
export class ParkingMonitor {
  readonly target = new RenderTarget(576, 384);
  private readonly camera = new OrthographicCamera();
  private readonly scale = new Vector2();
  private readonly screen: Mesh<PlaneGeometry, MeshBasicNodeMaterial>;

  private readonly curvature = { value: 0 };

  /** Size the parking overlay from the vehicle footprint. */
  constructor({ width, length, wheelbase }: CarSize, height: number) {
    const material = this.nodeMaterial(width, length, wheelbase, height);
    this.screen = new Mesh(new PlaneGeometry(), material);
    this.screen.frustumCulled = false;
  }

  /** Project the parking guides onto the camera feed. */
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
    const feed = texture(this.target.texture, vec2(feedUv.x, feedUv.y.oneMinus())).rgb;
    const guide = pathZ.lessThan(4).select(
      float(1)
        .sub(smoothstep(0.009, 0.026, line))
        .mul(0.9),
      float(0),
    );
    const color = mix(feed, tint, guide);
    const edge = feedUv.min(vec2(1).sub(feedUv)).mul(vec2(576, 384));
    // Encoded here because `draw` writes the canvas directly. The typings lose that the result is still a vec3.
    material.colorNode = sRGBTransferOETF(edge.x.min(edge.y).lessThan(5).select(vec3(0.012), color)) as Node<"vec3">;
    material.toneMapped = false;
    return material;
  }

  /** Draw the reversing overlay at the viewport size and curvature in inverse metres. */
  draw(gl: WebGLRenderer, width: number, height: number, curvature: number) {
    this.curvature.value = curvature;
    const w = Math.min(300, width * 0.46, height * 0.32);
    this.scale.set((2 * w) / width, (2 * w) / (1.5 * height));
    const { autoClear, toneMapping, outputColorSpace } = gl;
    try {
      gl.autoClear = false;
      // With either of these set, WebGPURenderer draws into a buffer and then copies it over the whole canvas.
      gl.toneMapping = NoToneMapping;
      gl.outputColorSpace = LinearSRGBColorSpace;
      gl.render(this.screen, this.camera);
    } finally {
      gl.autoClear = autoClear;
      gl.toneMapping = toneMapping;
      gl.outputColorSpace = outputColorSpace;
    }
  }

  /** Release the monitor render target and overlay resources. */
  dispose() {
    this.target.dispose();
    this.screen.geometry.dispose();
    this.screen.material.dispose();
  }
}
