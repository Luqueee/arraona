import {
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
  type WebGLRenderer,
} from "three";
import { float, mix, positionGeometry, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";

import { runtime, type CarSize } from "@arraona/shared";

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
export class ParkingMonitor {
  readonly target = new WebGLRenderTarget(576, 384);
  private readonly camera = new OrthographicCamera();
  private readonly scale = new Vector2();
  private readonly screen: Mesh<PlaneGeometry, ShaderMaterial | MeshBasicNodeMaterial>;

  private readonly curvature = { value: 0 };

  /** Size the parking overlay from the vehicle footprint. */
  constructor({ width, length, wheelbase }: CarSize, height: number) {
    const material = runtime.webgpu
      ? this.nodeMaterial(width, length, wheelbase, height)
      : this.shaderMaterial(width, length, wheelbase, height);
    this.screen = new Mesh(new PlaneGeometry(), material);
    this.screen.frustumCulled = false;
  }

  private shaderMaterial(width: number, length: number, wheelbase: number, height: number) {
    return new ShaderMaterial({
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
