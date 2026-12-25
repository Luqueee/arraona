import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
} from "three";
import { MeshStandardNodeMaterial } from "three/webgpu";
import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  positionGeometry,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { runtime } from "@arraona/shared";
import type { Vehicle } from "@arraona/physics";
import type { Walker } from "@arraona/pedestrians";

import { particleNoise } from "./node-noise";

const SHEETS = 220;
/** Sheets of spray per second from each side of the bow at full speed. */
const RATE = 60;
/** The bow wave is at its highest at this speed, m/s. */
const FULL_SPEED = 11;
/** Less water than this makes no spray, metres. */
const SHALLOW = 0.03;
/** Seconds that the longest-lived sheet lasts. */
const LONGEST = 1.2;

/**
 * Water thrown up by a car or a person: camera-facing sheets of drops that fly and fall back on the GPU. The CPU only
 * writes a sheet when it is born. Nothing is drawn while there is none in the air.
 */
export class Splash {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshStandardMaterial | MeshStandardNodeMaterial>;
  private readonly time = { value: 0 };
  /** Origin and birth time; velocity and lifetime; size. */
  private readonly births = new Float32Array(SHEETS * 4).fill(-1e6);
  private readonly motions = new Float32Array(SHEETS * 4).fill(1);
  private readonly sizes = new Float32Array(SHEETS);
  private readonly attributes: InstancedBufferAttribute[];
  private cursor = 0;
  private owed = 0;
  private last = -Infinity;

  constructor() {
    const quad = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("normal", quad.getAttribute("normal"));
    geometry.instanceCount = SHEETS;
    this.attributes = [
      new InstancedBufferAttribute(this.births, 4),
      new InstancedBufferAttribute(this.motions, 4),
      new InstancedBufferAttribute(this.sizes, 1),
    ];
    ["birth", "motion", "size"].forEach((name, i) =>
      geometry.setAttribute(name, this.attributes[i]!.setUsage(DynamicDrawUsage)),
    );

    const material = runtime.webgpu
      ? this.nodeMaterial()
      : new MeshStandardMaterial({
          color: 0xdfe8ea,
          roughness: 0.35,
          transparent: true,
          depthWrite: false,
        });
    if (material instanceof MeshStandardMaterial)
      material.onBeforeCompile = (shader) => {
        shader.uniforms.sprayTime = this.time;
        shader.vertexShader = shader.vertexShader
          .replace(
            "#include <common>",
            /* glsl */ `#include <common>
          attribute vec4 birth;
          attribute vec4 motion;
          attribute float size;
          uniform float sprayTime;
          varying vec2 sprayCorner;
          varying vec2 sprayLook;`,
          )
          .replace(
            "#include <defaultnormal_vertex>",
            /* glsl */ `
          vec3 transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(position.xy * 0.6, 0.6));`,
          )
          .replace(
            "#include <begin_vertex>",
            /* glsl */ `
          float sprayAge = clamp((sprayTime - birth.w) / motion.w, 0.0, 1.0);
          float seconds = sprayAge * motion.w;
          vec3 transformed = birth.xyz + motion.xyz * seconds - vec3(0.0, 4.9 * seconds * seconds, 0.0);
          sprayCorner = position.xy;
          sprayLook = vec2(fract(birth.w * 5.17 + birth.x * 2.31), sprayAge);`,
          )
          .replace(
            "#include <project_vertex>",
            /* glsl */ `
          vec4 mvPosition = viewMatrix * vec4(transformed, 1.0);
          float turn = 6.283 * sprayLook.x;
          mat2 turned = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
          mvPosition.xy += turned * position.xy * size * (0.35 + 1.1 * sprayAge);
          gl_Position = projectionMatrix * mvPosition;
          if (sprayAge >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
          );
        shader.fragmentShader = shader.fragmentShader
          .replace(
            "#include <common>",
            /* glsl */ `#include <common>
          varying vec2 sprayCorner;
          varying vec2 sprayLook;
          float sprayHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float sprayNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = p - i;
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(sprayHash(i), sprayHash(i + vec2(1, 0)), f.x),
                       mix(sprayHash(i + vec2(0, 1)), sprayHash(i + vec2(1, 1)), f.x), f.y);
          }`,
          )
          .replace(
            "#include <color_fragment>",
            /* glsl */ `#include <color_fragment>
          vec2 sprayAt = sprayCorner + sprayLook.x * 41.0;
          float drops = sprayNoise(sprayAt * 13.0) * 0.6 + sprayNoise(sprayAt * 31.0) * 0.4;
          // A closed sheet at first, which tears into ever fewer drops.
          float torn = mix(0.3, 0.68, sprayLook.y) + 0.35 * smoothstep(0.2, 1.0, length(sprayCorner));
          diffuseColor.a = smoothstep(torn, torn + 0.14, drops) * 0.75 * (1.0 - sprayLook.y * sprayLook.y);
          if (diffuseColor.a < 0.01) discard;`,
          );
      };
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 3;
  }

  private nodeMaterial() {
    const material = new MeshStandardNodeMaterial({
      color: 0xdfe8ea,
      roughness: 0.35,
      transparent: true,
      depthWrite: false,
    });
    const birth = attribute("birth", "vec4");
    const motion = attribute("motion", "vec4");
    const size = attribute("size", "float");
    const time = uniform(0).onRenderUpdate(() => this.time.value);
    const age = time.sub(birth.w).div(motion.w).clamp(0, 1);
    const seconds = age.mul(motion.w);
    const centre = birth.xyz.add(motion.xyz.mul(seconds)).sub(vec3(0, seconds.mul(seconds).mul(4.9), 0));
    const seed = birth.w.mul(5.17).add(birth.x.mul(2.31)).fract();
    const turn = seed.mul(6.283);
    const corner = positionGeometry.xy;
    const rotated = vec2(
      turn.cos().mul(corner.x).sub(turn.sin().mul(corner.y)),
      turn.sin().mul(corner.x).add(turn.cos().mul(corner.y)),
    );
    const view = cameraViewMatrix.mul(vec4(centre, 1));
    const offset = rotated.mul(size).mul(age.mul(1.1).add(0.35));
    const clip = cameraProjectionMatrix.mul(vec4(view.xy.add(offset), view.zw));
    material.vertexNode = age.greaterThanEqual(1).select(vec4(2, 2, 2, 1), clip);
    material.normalNode = cameraViewMatrix
      .mul(vec4(0, 1, 0, 0))
      .xyz.add(vec3(corner.mul(0.6), 0.6))
      .normalize();
    const at = corner.add(seed.mul(41));
    const drops = particleNoise(at.mul(13))
      .mul(0.6)
      .add(particleNoise(at.mul(31)).mul(0.4));
    const torn = float(0.3)
      .mix(float(0.68), age)
      .add(smoothstep(0.2, 1, corner.length()).mul(0.35));
    material.opacityNode = smoothstep(torn, torn.add(0.14), drops)
      .mul(0.75)
      .mul(float(1).sub(age.mul(age)));
    material.alphaTest = 0.01;
    return material;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  private sheet(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, size: number) {
    const i = this.cursor;
    const { births, motions, sizes } = this;
    births[i * 4] = x;
    births[i * 4 + 1] = y;
    births[i * 4 + 2] = z;
    births[i * 4 + 3] = this.time.value;
    motions[i * 4] = vx;
    motions[i * 4 + 1] = vy;
    motions[i * 4 + 2] = vz;
    motions[i * 4 + 3] = life;
    sizes[i] = size;
    for (const attribute of this.attributes) {
      attribute.addUpdateRange(i * attribute.itemSize, attribute.itemSize);
      attribute.needsUpdate = true;
    }
    this.cursor = (i + 1) % SHEETS;
    this.last = this.time.value;
  }

  /** Something falls into the water at this point, `strength` 0-1, across a circle of this radius. */
  burst(x: number, y: number, z: number, strength: number, radius: number) {
    const count = Math.round(8 + 34 * strength);
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * 2 * Math.PI;
      const out = radius * (0.6 + 0.4 * Math.random());
      const pace = (0.6 + 2.6 * strength) * (0.4 + 0.6 * Math.random());
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const rise = (1.2 + 3.6 * strength) * (0.4 + 0.6 * Math.random());
      this.sheet(
        x + cos * out,
        y,
        z + sin * out,
        cos * pace,
        rise,
        sin * pace,
        Math.min(LONGEST, 0.25 + rise * 0.2),
        0.2 + 0.5 * strength,
      );
    }
  }

  /** The bow wave of a car: spray to both sides of its front wheels. */
  update(time: number, dt: number, { wading, speed, position: p, right, forward, velocity, size }: Vehicle) {
    this.time.value = time;
    this.mesh.visible = time - this.last < LONGEST;
    const pace = Math.min(1, Math.abs(speed) / FULL_SPEED);
    if (wading.depth < SHALLOW || pace < 0.1) {
      this.owed = 0;
      return;
    }
    const height = pace * Math.min(1, wading.depth / 0.25);
    this.owed += 2 * RATE * pace * dt;
    const ahead = (Math.sign(speed) * size.length) / 2.4;
    for (; this.owed >= 1; this.owed--) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const across = (side * size.width) / 2;
      const along = ahead * (0.75 + 0.3 * Math.random());
      const out = side * height * (1.2 + 2.6 * Math.random());
      const rise = height * (1 + 2.6 * Math.random());
      this.sheet(
        p.x + right.x * across + forward.x * along,
        p.y + wading.depth,
        p.z + right.z * across + forward.z * along,
        velocity.x * 0.55 + right.x * out,
        rise,
        velocity.z * 0.55 + right.z * out,
        Math.min(LONGEST, 0.3 + rise * 0.2),
        0.18 + 0.4 * height,
      );
    }
  }

  /** What a leg kicks up as it comes out of the water. */
  step({ position: p, heading, speed, wade }: Walker) {
    for (let i = 0; i < 5; i++) {
      const turn = heading + (Math.random() - 0.5) * 1.6;
      const pace = speed * (0.5 + 0.5 * Math.random());
      this.sheet(
        p.x + (Math.random() - 0.5) * 0.3,
        p.y + wade,
        p.z + (Math.random() - 0.5) * 0.3,
        -Math.sin(turn) * pace,
        0.5 + speed * 0.35 * Math.random(),
        -Math.cos(turn) * pace,
        0.35,
        0.09 + 0.03 * speed,
      );
    }
  }
}
