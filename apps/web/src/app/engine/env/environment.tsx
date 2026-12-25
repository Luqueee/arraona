import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  CircleGeometry,
  Color,
  FogExp2,
  HemisphereLight,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  Scene,
  Vector3,
  type ShaderMaterial,
  type Texture,
} from "three";
import { PMREMGenerator as GpuPMREMGenerator, type WebGPURenderer } from "three/webgpu";
import { SunLight } from "three/addons/lights/SunLight.js";
import { SunLightNode } from "three/addons/lights/SunLightNode.js";
import { Sky } from "three/addons/objects/Sky.js";
import { useGame } from "@arraona/shared";
import { SKY, SKY_SATURATION, SKY_SCALE, horizonColor, skyIrradiance } from "@arraona/engine";
import { groundHeight } from "~/shared/world";
import { QUALITY, shadowReach } from "./quality";
import { addScaled, SUN_IRRADIANCE, updateSolar } from "./solar";
import { makeSkyline, WALL_RADIUS } from "./skyline";
import { makeGpuSky } from "./gpu-sky";
import { installClusteredLighting } from "./clustered-lighting";

/** Share of the light that each metre of summer air takes away: down in the streets, and from high above them. */
const HAZE = { street: 0.00085, above: 0.0004 };
const HAZE_HEIGHTS = [15, 200] as const;

const GROUND_ALBEDO = new Color(0.2, 0.185, 0.165);
const WALL_ALBEDO = new Color(0.52, 0.485, 0.44);

/** haze: what the land disappears into far away, so that no horizon shows where it ends. */
function makeSky(haze: Color): Sky {
  const sky = new Sky();
  const material = sky.material as ShaderMaterial;
  material.fragmentShader = material.fragmentShader.replace(
    "gl_FragColor = vec4( texColor, 1.0 );",
    `texColor = mix( vec3( dot( texColor, vec3( 0.2126, 0.7152, 0.0722 ) ) ), texColor, ${SKY_SATURATION.toFixed(3)} );
    texColor = max( texColor, 0.0 ) * ${SKY_SCALE.toFixed(3)};
    texColor += cityGlow * ( 0.12 + 0.88 * exp( -5.0 * max( direction.y, 0.0 ) ) );
    // The formula has no colour below the horizon.
    texColor = direction.y > 0.0 ? mix( haze, texColor, smoothstep( 0.0, 0.07, direction.y ) ) : haze;
    gl_FragColor = vec4( texColor, 1.0 );`,
  );
  material.fragmentShader = `uniform vec3 cityGlow;\nuniform vec3 haze;\n${material.fragmentShader}`;
  const u = material.uniforms;
  u.cityGlow = { value: new Color(0, 0, 0) };
  u.haze = { value: haze };
  u.turbidity!.value = SKY.turbidity;
  u.rayleigh!.value = SKY.rayleigh;
  u.mieCoefficient!.value = SKY.mieCoefficient;
  u.mieDirectionalG!.value = SKY.mieDirectionalG;
  u.cloudCoverage!.value = 0.34;
  u.cloudDensity!.value = 0.45;
  sky.scale.setScalar(1000);
  sky.frustumCulled = false;
  return sky;
}

function createRig(gpu: boolean) {
  const fog = new FogExp2(0xffffff, HAZE.street);
  const makeDome = () => {
    if (gpu) return makeGpuSky(fog.color);
    const object = makeSky(fog.color);
    const uniforms = (object.material as ShaderMaterial).uniforms;
    return {
      object,
      setSun(direction: Vector3, glow: Color) {
        (uniforms.sunPosition!.value as Vector3).copy(direction);
        (uniforms.cityGlow!.value as Color).copy(glow);
      },
      hideSun() {
        uniforms.showSunDisc!.value = 0;
      },
      updateTime(time: number) {
        uniforms.time!.value = time;
      },
    };
  };
  const sky = makeDome();
  // Sky writes at the far plane. Let opaque scenery reject hidden clouds before
  // shading them, but keep the sky behind the blended water and detail passes.
  sky.object.renderOrder = 0.5;
  if (gpu) SunLight.registerNode(SunLightNode);
  const sun = new SunLight(0xffffff, SUN_IRRADIANCE);
  const urbanAmbient = new HemisphereLight(new Color(0.32, 0.37, 0.48), new Color(0.2, 0.17, 0.14), 0);
  sun.castShadow = true;
  sun.shadow.camera.near = 0.5;
  sun.shadow.bias = -0.00012;
  sun.shadow.normalBias = 0.035;

  const envScene = new Scene();
  const envSky = makeDome();
  envSky.hideSun();
  const bounce = new Mesh(new CircleGeometry(400, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial());
  bounce.position.y = -4;
  const night = { value: 0 };
  const skyline = makeSkyline(night, gpu);
  envScene.add(envSky.object, bounce, skyline);
  const glow = new Color();
  const sunward = new Vector3();
  const ahead = new Vector3();
  let headingX = NaN;
  let headingZ = NaN;
  function updateHaze(sunDirection?: Vector3) {
    // A lighting change also replaces the glow. Otherwise only horizontal direction matters.
    if (sunDirection) sunward.copy(sunDirection);
    else if (headingX === ahead.x && headingZ === ahead.z) return;
    headingX = ahead.x;
    headingZ = ahead.z;
    horizonColor(ahead, sunward, fog.color).add(glow);
  }
  return {
    sky,
    sun,
    urbanAmbient,
    envScene,
    envSky,
    bounce,
    skyline,
    night,
    fog,
    glow,
    ahead,
    top: new Vector3(),
    updateHaze,
  };
}

function updateBounce(rig: ReturnType<typeof createRig>, sky: Color, direct: Color, lamps: Color) {
  // Roughly half of every street lies in shadow and sees half the sky.
  const ground = rig.bounce.material.color.copy(sky).multiplyScalar(0.5);
  addScaled(ground, direct, 0.45 * Math.max(0, rig.sun.position.y));
  ground
    .add(lamps)
    .multiply(GROUND_ALBEDO)
    .multiplyScalar(1 / Math.PI);

  const position = rig.skyline.geometry.getAttribute("position");
  const colors = rig.skyline.geometry.getAttribute("color");
  const wall = new Color();
  for (let i = 0; i < position.count; i++) {
    const facing = -(position.getX(i) * rig.sun.position.x + position.getZ(i) * rig.sun.position.z) / WALL_RADIUS;
    wall.copy(sky).multiplyScalar(0.45);
    addScaled(wall, direct, 0.55 * Math.max(0, facing));
    addScaled(wall, ground, 0.5 * Math.PI);
    wall
      .add(lamps)
      .multiply(WALL_ALBEDO)
      .multiplyScalar(1 / Math.PI);
    colors.setXYZ(i, wall.r, wall.g, wall.b);
  }
  colors.needsUpdate = true;
}

export function Environment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const clock = useThree((s) => s.clock);
  const timeOfDay = useGame((s) => s.timeOfDay);
  const quality = useGame((s) => s.quality);

  const gpu = "isWebGPURenderer" in gl && gl.isWebGPURenderer === true;
  const rig = useMemo(() => createRig(gpu), [gpu]);

  const pmrem = useMemo(
    () => (gpu ? new GpuPMREMGenerator(gl as unknown as WebGPURenderer) : new PMREMGenerator(gl)),
    [gl, gpu],
  );
  const environment = useRef<{ texture: Texture; dispose(): void } | null>(null);

  useLayoutEffect(() => {
    if (!gpu || new URLSearchParams(globalThis.location?.search).get("lighting") !== "clustered") return;
    return installClusteredLighting(gl as unknown as WebGPURenderer);
  }, [gl, gpu]);

  useEffect(() => {
    scene.fog = rig.fog;
    return () => {
      scene.fog = null;
      if (scene.environment === environment.current?.texture) scene.environment = null;
      environment.current?.dispose();
      environment.current = null;
      rig.sky.object.geometry.dispose();
      rig.sky.object.material.dispose();
      rig.envSky.object.geometry.dispose();
      rig.envSky.object.material.dispose();
      rig.bounce.geometry.dispose();
      rig.bounce.material.dispose();
      rig.skyline.geometry.dispose();
      rig.skyline.material.dispose();
      rig.sun.dispose();
      pmrem.dispose();
    };
  }, [rig, pmrem, scene]);

  useEffect(() => {
    const { shadowMap } = QUALITY[quality];
    const { shadow } = rig.sun;
    if (shadow.mapSize.x === shadowMap) return;
    shadow.mapSize.set(shadowMap, shadowMap);
    shadow.map?.dispose();
    shadow.map = null;
  }, [quality, rig]);

  useEffect(() => {
    const { dir, lamps, cityNight } = updateSolar(rig, timeOfDay);
    rig.night.value = cityNight;
    // Street light scattered back by the summer haze: the sky over a city is never black.
    const glow = rig.glow.copy(lamps).multiplyScalar(0.06);
    glow.r += 0.002 * cityNight;
    glow.g += 0.009 * cityNight;
    glow.b += 0.032 * cityNight;
    rig.sky.setSun(dir, glow);
    rig.envSky.setSun(dir, glow);
    rig.ahead.set(-dir.z, 0, dir.x);
    rig.updateHaze(dir);

    const sky = skyIrradiance(dir, new Color());
    const direct = rig.sun.color.clone().multiplyScalar(rig.sun.intensity);

    updateBounce(rig, sky, direct, lamps);

    // Keep the previous reflections while the time control is moving. The first
    // capture is immediate; the trailing capture uses the final lighting state.
    const capture = () => {
      rig.envSky.updateTime(clock.elapsedTime);
      const target = pmrem.fromScene(rig.envScene, 0, 0.1, 2000);
      const previous = environment.current;
      environment.current = target;
      scene.environment = target.texture;
      previous?.dispose();
    };

    // Eye adaptation: exposure follows available light, but not all the way, so dusk still reads as dusk.
    const light =
      0.7152 * (sky.g + 0.6 * direct.g) + 0.2126 * (sky.r + 0.6 * direct.r) + 0.0722 * (sky.b + 0.6 * direct.b);
    gl.toneMappingExposure = Math.min(6 - 3.15 * cityNight, 2.7 / light ** 0.7);
    if (!environment.current) return capture();
    const timer = setTimeout(capture, 150);
    return () => clearTimeout(timer);
  }, [timeOfDay, rig, pmrem, scene, gl, clock]);

  useFrame(({ camera, clock }) => {
    rig.sun.shadow.camera.far = shadowReach(quality);
    rig.sky.object.position.copy(camera.position);
    // Haze is brighter towards the sun, and it lies low.
    camera.getWorldDirection(rig.ahead);
    // The top of the picture tells where one is heading when the camera looks straight down.
    rig.ahead.addScaledVector(rig.top.setFromMatrixColumn(camera.matrixWorld, 1), -rig.ahead.y);
    rig.updateHaze();
    const { x, y, z } = camera.position;
    rig.fog.density = MathUtils.lerp(
      HAZE.street + rig.night.value * 0.0012,
      HAZE.above,
      MathUtils.smoothstep(y - groundHeight(x, z), ...HAZE_HEIGHTS),
    );
    rig.sky.updateTime(clock.elapsedTime);
    // After everything that moves the camera.
  }, 0.95);

  return (
    <>
      <primitive object={rig.sky.object} />
      <primitive object={rig.sun} />
      <primitive object={rig.urbanAmbient} />
    </>
  );
}
