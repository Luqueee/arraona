import {
  DynamicDrawUsage,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshStandardMaterial,
  PlaneGeometry,
} from "three";
import type { TrafficCar } from "@arraona/shared";
import type { Vehicle } from "@arraona/physics";

const PUFFS = 260;
/** Puffs per second from one wheel at full smoke. */
const RATE = 46;
const THRESHOLD = 0.12;
/** Puffs of steam per second from a broken-down car, more of them for some time after the crash, seconds. */
const STEAM = 5;
const FRESH_STEAM = 11;
const FRESH = 20;
/** Further away than this nobody sees it, metres. */
const STEAM_REACH = 80;
/** Where it comes out: the front edge of the bonnet, in the car's own frame. */
const BONNET = { side: 0.3, up: 0.85, ahead: 1.7 };

/**
 * Rubber smoke and dust: camera-facing puffs that move, grow and fade on the GPU. The CPU only writes a puff when it
 * is born. A standard material lights them, so they match the street at any hour.
 */
export class TyreSmoke {
  readonly mesh: Mesh<InstancedBufferGeometry, MeshStandardMaterial>;
  private readonly time = { value: 0 };
  /** Origin and birth time; velocity and lifetime; colour and opacity. */
  private readonly births = new Float32Array(PUFFS * 4).fill(-1e6);
  private readonly motions = new Float32Array(PUFFS * 4).fill(1);
  private readonly looks = new Float32Array(PUFFS * 4);
  private readonly attributes: InstancedBufferAttribute[];
  private readonly owed = [0, 0, 0, 0];
  /** When each car of the traffic broke down; NaN while it runs. */
  private readonly brokenSince: number[] = [];
  private cursor = 0;
  private visibleUntil = -Infinity;

  constructor() {
    const quad = new PlaneGeometry(2, 2);
    const geometry = new InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute("position", quad.getAttribute("position"));
    geometry.setAttribute("normal", quad.getAttribute("normal"));
    geometry.instanceCount = PUFFS;
    this.attributes = [this.births, this.motions, this.looks].map((data) =>
      new InstancedBufferAttribute(data, 4).setUsage(DynamicDrawUsage),
    );
    geometry.setAttribute("birth", this.attributes[0]!);
    geometry.setAttribute("motion", this.attributes[1]!);
    geometry.setAttribute("look", this.attributes[2]!);

    const material = new MeshStandardMaterial({ roughness: 1, transparent: true, depthWrite: false });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.puffTime = this.time;
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          /* glsl */ `#include <common>
          attribute vec4 birth;
          attribute vec4 motion;
          attribute vec4 look;
          uniform float puffTime;
          varying float puffHeight;
          varying vec2 puffCorner;
          varying vec4 puffLook;
          varying float puffSeed;`,
        )
        .replace(
          "#include <defaultnormal_vertex>",
          /* glsl */ `
          vec3 transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(position.xy * 0.7, 0.5));`,
        )
        .replace(
          "#include <begin_vertex>",
          /* glsl */ `
          float puffAge = clamp((puffTime - birth.w) / motion.w, 0.0, 1.0);
          float puffSeconds = puffAge * motion.w;
          // Air drag: most of the way is covered early on.
          vec3 transformed = birth.xyz + motion.xyz * (1.0 - exp(-2.2 * puffSeconds)) / 2.2;
          transformed.y += 0.32 * puffSeconds;
          puffSeed = fract(birth.w * 7.31 + birth.x * 3.17);
          puffCorner = position.xy;
          float puffFade = smoothstep(0.0, 0.08, puffAge) * (1.0 - puffAge) * (1.0 - puffAge);
          puffLook = vec4(look.rgb, look.a * puffFade);`,
        )
        .replace(
          "#include <project_vertex>",
          /* glsl */ `
          vec4 mvPosition = viewMatrix * vec4(transformed, 1.0);
          float puffSize = mix(0.22, 1.35 + 0.7 * puffSeed, sqrt(puffAge));
          float puffTurn = 6.283 * puffSeed + (puffSeed - 0.5) * 1.6 * puffSeconds;
          mat2 puffSpin = mat2(cos(puffTurn), sin(puffTurn), -sin(puffTurn), cos(puffTurn));
          vec2 puffOffset = puffSpin * position.xy * puffSize;
          mvPosition.xy += puffOffset;
          // Above the road, which is where the wheel left the puff.
          puffHeight = transformed.y - birth.y + 0.1 + dot((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy, puffOffset);
          // Thin out in front of the lens instead of slapping a flat card on it.
          puffLook.a *= smoothstep(1.2, 5.0, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
          if (puffAge >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          /* glsl */ `#include <common>
          varying float puffHeight;
          varying vec2 puffCorner;
          varying vec4 puffLook;
          varying float puffSeed;
          float puffHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float puffNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = p - i;
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(puffHash(i), puffHash(i + vec2(1, 0)), f.x),
                       mix(puffHash(i + vec2(0, 1)), puffHash(i + vec2(1, 1)), f.x), f.y);
          }`,
        )
        .replace(
          "#include <color_fragment>",
          /* glsl */ `#include <color_fragment>
          vec2 puffAt = puffCorner * 1.7 + puffSeed * 37.0;
          float lumps = puffNoise(puffAt) * 0.65 + puffNoise(puffAt * 2.3) * 0.35;
          float puffRim = length(puffCorner);
          // The second factor closes the shape before it reaches the edge of the card.
          float puffBody = smoothstep(1.0, 0.15, puffRim + (lumps - 0.5) * 0.75) * smoothstep(0.98, 0.7, puffRim);
          diffuseColor.rgb = puffLook.rgb;
          // Thins out towards the road, or the card would show a straight cut where it enters it.
          diffuseColor.a *= puffLook.a * puffBody * smoothstep(0.02, 0.4, puffHeight);
          if (diffuseColor.a < 0.003) discard;`,
        );
    };
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.receiveShadow = true;
    this.mesh.renderOrder = 2;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }

  /** A puff of dark smoke, as an exhaust coughs up. */
  cough(time: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, strength: number) {
    const shade = 0.05 + 0.04 * Math.random();
    this.puff(x, y, z, time, vx, vy, vz, 0.5 + 0.5 * Math.random(), shade, shade, shade, 0.4 * strength);
  }

  /** Lets broken-down cars near (x, z) steam from under the bonnet. */
  steam(time: number, dt: number, cars: readonly TrafficCar[], x: number, z: number) {
    for (let i = 0; i < cars.length; i++) {
      const car = cars[i]!;
      if (!car.active || !car.broken) {
        this.brokenSince[i] = NaN;
        continue;
      }
      if (!(this.brokenSince[i]! <= time)) this.brokenSince[i] = time;
      if (Math.abs(car.x - x) > STEAM_REACH || Math.abs(car.z - z) > STEAM_REACH) continue;
      const rate = time - this.brokenSince[i]! < FRESH ? FRESH_STEAM : STEAM;
      if (Math.random() > rate * dt) continue;
      const side = (Math.random() * 2 - 1) * BONNET.side;
      const sin = Math.sin(car.heading);
      const cos = Math.cos(car.heading);
      this.puff(
        car.x + cos * side - sin * BONNET.ahead,
        car.y + BONNET.up,
        car.z - sin * side - cos * BONNET.ahead,
        time,
        (Math.random() - 0.5) * 0.3,
        0.4 + Math.random() * 0.5,
        (Math.random() - 0.5) * 0.3,
        2 + Math.random(),
        0.8,
        0.8,
        0.8,
        0.3,
      );
    }
  }

  private puff(
    x: number,
    y: number,
    z: number,
    birth: number,
    vx: number,
    vy: number,
    vz: number,
    life: number,
    red: number,
    green: number,
    blue: number,
    opacity: number,
  ) {
    const i = this.cursor * 4;
    const { births, motions, looks } = this;
    births[i] = x;
    births[i + 1] = y;
    births[i + 2] = z;
    births[i + 3] = birth;
    motions[i] = vx;
    motions[i + 1] = vy;
    motions[i + 2] = vz;
    motions[i + 3] = life;
    looks[i] = red;
    looks[i + 1] = green;
    looks[i + 2] = blue;
    looks[i + 3] = opacity;
    for (const attribute of this.attributes) {
      attribute.addUpdateRange(i, 4);
      attribute.needsUpdate = true;
    }
    this.cursor = (this.cursor + 1) % PUFFS;
    // Leave a margin for the float32 birth, lifetime and shader time rounding.
    this.visibleUntil = Math.max(this.visibleUntil, birth + life + 0.1);
    this.mesh.visible = true;
  }

  update(time: number, dt: number, vehicle: Vehicle) {
    this.time.value = time;
    if (time > this.visibleUntil) this.mesh.visible = false;
    const { wheels, velocity } = vehicle;
    for (let i = 0; i < wheels.length; i++) {
      const { contact, scrub, heat, surface, patch } = wheels[i]!;
      // Loose ground is thrown up by driving hard on it, not only by sliding.
      const churn = surface.loose ? Math.max(scrub, Math.min(0.55, Math.abs(vehicle.speed) / 22)) : heat * surface.grip;
      if (!contact || churn < THRESHOLD) {
        this.owed[i] = 0;
        continue;
      }
      this.owed[i]! += churn * RATE * dt;
      while (this.owed[i]! >= 1) {
        this.owed[i]!--;
        const { loose } = surface;
        this.puff(
          patch.x + (Math.random() - 0.5) * 0.24,
          patch.y + 0.1,
          patch.z + (Math.random() - 0.5) * 0.24,
          time - Math.random() * dt,
          velocity.x * 0.22 + (Math.random() - 0.5) * 1.3,
          0.35 + Math.random() * 0.5,
          velocity.z * 0.22 + (Math.random() - 0.5) * 1.3,
          1.1 + Math.random() * 1.3,
          loose ? 0.36 : 0.74,
          loose ? 0.29 : 0.75,
          loose ? 0.2 : 0.77,
          Math.min(1, (churn - THRESHOLD) * 1.25 + 0.05) * 0.45,
        );
      }
    }
  }
}
