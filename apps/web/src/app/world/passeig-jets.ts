import {
  type Camera,
  CircleGeometry,
  type Group,
  InstancedMesh,
  type IUniform,
  type Material,
  Matrix4,
  MeshStandardMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
} from "three";
import { runtime } from "@arraona/shared";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { configureSprayNodeMaterial, outletNodeMaterial } from "./passeig-jets-webgpu";

// ICGC orthophoto, cell 0_0: northern edge and direction of the walkable fountain.
const EAST = 0.068;
const SOUTH = Math.sqrt(1 - EAST * EAST);
const COLUMNS = 24;
const COUNT = 3 * COLUMNS;

function outletMaterial() {
  const steel = new MeshStandardMaterial({ color: 0xbfc6c9, metalness: 0.48, roughness: 0.36 });
  steel.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying vec2 plate;\n${shader.vertexShader}`.replace(
      "#include <uv_vertex>",
      "#include <uv_vertex>\nplate = uv * 2.0 - 1.0;",
    );
    shader.fragmentShader = `varying vec2 plate;\n${shader.fragmentShader}`.replace(
      "#include <color_fragment>",
      /* glsl */ `#include <color_fragment>
      float radius = length(plate);
      float pixel = max(fwidth(radius), 0.001);
      float slots = smoothstep(0.1, 0.4, cos(atan(plate.y, plate.x) * 18.0));
      slots = mix(slots, 0.4, smoothstep(0.04, 0.15, pixel));
      float grate = slots * (1.0 - smoothstep(0.16, 0.16 + pixel, abs(radius - 0.65)));
      float hole = 1.0 - smoothstep(0.19, 0.19 + pixel, radius);
      diffuseColor.rgb *= 1.0 - 0.94 * max(grate, hole);`,
    );
  };
  return steel;
}

const SPRAY_VERTEX = /* glsl */ `
uniform float seconds;
varying vec2 coord;
varying float mist, phase;
void main() {
  vec3 base = instanceMatrix[3].xyz;
  mist = float(instanceMatrix[1].y < 1.5);
  phase = seconds + base.z * 0.31 + base.x * 0.52;
  float lift = 0.78 + 0.16 * sin(phase * 2.0) + 0.06 * sin(phase * 4.7);
  vec3 point = base;
  point.y += uv.y * instanceMatrix[1].y * lift;
  vec3 right = vec3(viewMatrix[0].x, 0.0, viewMatrix[2].x);
  // Bound the spray plus its lateral sway. Chords enclose the convex jet;
  // the tangent at h=0.25 encloses the mist. Keep the entire crown.
  float h = uv.y;
  float extent = h >= 0.75 ? 1.0 : mix(0.12 + h * (0.04 + 0.85 * h), 0.32 + 0.92 * h, mist);
  float offset = position.x * extent;
  point += right * offset * instanceMatrix[0].x;
  coord = vec2(offset * 2.0, h);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(point, 1.0);
}`;

function sprayMaterial(time: IUniform<number>, night: IUniform<number>) {
  return new ShaderMaterial({
    uniforms: { seconds: time, night },
    transparent: true,
    depthWrite: false,
    vertexShader: SPRAY_VERTEX,
    fragmentShader: /* glsl */ `
      uniform float night;
      varying vec2 coord;
      varying float mist, phase;
      float flecks(vec2 p) {
        vec3 q = fract(vec3(floor(p).xyx) * vec3(0.1031, 0.1030, 0.0973));
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      void main() {
        float h = coord.y;
        float x = abs(coord.x + 0.04 * h * sin(phase * 7.0 + h * 9.0));
        float spray = flecks(vec2(coord.x * 64.0, h * 220.0 + phase * 160.0));
        float width = mix(0.12 + h * h * 0.85, 0.1 + sqrt(h) * 0.88, mist);
        float veil = (1.0 - smoothstep(0.0, width, x)) * (0.08 + 0.6 * pow(spray, 4.0));
        float core = (1.0 - smoothstep(0.035, 0.12, x)) * (1.0 - smoothstep(0.48, 0.94, h));
        float glint = flecks(vec2(coord.x * 52.0, h * 125.0 - phase * 135.0));
        float cover = veil + core * mix(0.52 + glint * 0.38, 0.1, mist);
        cover *= 1.0 - smoothstep(0.72, 1.0, h);
        float light = mix(1.0, 0.045, smoothstep(0.0, 0.85, night));
        gl_FragColor = vec4(light * mix(vec3(0.38,0.64,0.78), vec3(1.65), glint), cover);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** A single local fixture, not a water surface or a source of collision particles. */
export class PasseigJets {
  private readonly plates = new InstancedMesh(
    new CircleGeometry(0.16, 20).rotateX(-Math.PI / 2),
    runtime.webgpu ? outletNodeMaterial() : outletMaterial(),
    COUNT,
  );
  private readonly water: InstancedMesh<PlaneGeometry, Material>;

  constructor(
    parent: Group,
    time: IUniform<number>,
    height: (x: number, z: number) => number,
    night: IUniform<number>,
  ) {
    const spray = new PlaneGeometry(1, 1, 1, 4).translate(0, 0.5, 0);
    const material = runtime.webgpu
      ? new MeshBasicNodeMaterial({ transparent: true, depthWrite: false })
      : sprayMaterial(time, night);
    this.water = new InstancedMesh(spray, material, COUNT);
    if (material instanceof MeshBasicNodeMaterial) {
      configureSprayNodeMaterial(material, this.water.instanceMatrix, time, night);
    }
    const matrix = new Matrix4();
    for (let i = 0; i < COUNT; i++) {
      const along = (Math.floor(i / 3) + 0.5) * (28 / COLUMNS);
      const across = ((i % 3) - 1) * 0.8;
      const x = 162.15 + along * EAST + across * SOUTH;
      const z = 38.85 + along * SOUTH - across * EAST;
      const y = height(x, z) + 0.006;
      this.plates.setMatrixAt(i, matrix.makeTranslation(x, y, z));
      matrix.makeScale(across === 0 ? 1.15 : 0.55, across === 0 ? 1 : 2.5, 1);
      this.water.setMatrixAt(i, matrix.setPosition(x, y, z));
    }
    this.water.computeBoundingSphere();
    parent.add(this.plates, this.water);
  }

  update(camera: Camera, hour: number) {
    // Three frustum-culls both batches; the shared clock needs no per-jet updates.
    const near =
      eye.setFromMatrixPosition(camera.matrixWorld).distanceToSquared(this.water.boundingSphere!.center) < 120 ** 2;
    this.plates.visible = near;
    this.water.visible = near && ((hour >= 10 && hour < 14) || (hour >= 17 && hour < 22));
  }

  dispose() {
    for (const mesh of [this.plates, this.water]) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      mesh.material.dispose();
      mesh.dispose();
    }
  }
}

const eye = new Vector3();
