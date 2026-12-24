import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import {
  BackSide,
  CircleGeometry,
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  FogExp2,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PMREMGenerator,
  Scene,
  Vector3,
  type ShaderMaterial,
  type WebGLRenderTarget,
} from "three";
import { SunLight } from "three/addons/lights/SunLight.js";
import { Sky } from "three/addons/objects/Sky.js";
import { useGame } from "@arraona/shared";
import {
  SKY,
  SKY_SATURATION,
  SKY_SCALE,
  horizonColor,
  skyIrradiance,
  sunDirection,
  sunTransmittance,
} from "@arraona/engine";
import { groundHeight } from "~/shared/world";
import { QUALITY, shadowReach } from "./quality";

/** Share of the light that each metre of summer air takes away: down in the streets, and from high above them. */
const HAZE = { street: 0.00085, above: 0.0004 };
const HAZE_HEIGHTS = [15, 200] as const;
const MOON = new Vector3(0.45, 0.72, 0.53).normalize();
const MOON_COLOR = new Color(0.62, 0.74, 1);
/** About five times the diffuse sky at noon: a clear summer day with some haze. */
const SUN_IRRADIANCE = 6.5;
const MOON_IRRADIANCE = 0.12;
const GROUND_ALBEDO = new Color(0.2, 0.185, 0.165);
const WALL_ALBEDO = new Color(0.52, 0.485, 0.44);
/** Light street lamps leave on walls and pavements. */
const LAMP_IRRADIANCE = new Color(0.2, 0.148, 0.094);
const WALL_SEGMENTS = 192;
/** Segments of equal height; a different height in each one would mirror a row of spikes on the paint of a car. */
const WALL_BLOCK = 6;
const WALL_RADIUS = 300;

function addScaled(target: Color, color: Color, k: number): Color {
  target.r += color.r * k;
  target.g += color.g * k;
  target.b += color.b * k;
  return target;
}

/**
 * Skyline seen from the middle of a street. Without it every surface would see the full sky dome, which turns shade
 * blue and flat and fills reflections with a bright horizon no one can see from between buildings.
 */
function makeSkyline(): Mesh<CylinderGeometry, MeshBasicMaterial> {
  const geometry = new CylinderGeometry(WALL_RADIUS, WALL_RADIUS, 1, WALL_SEGMENTS, 1, true);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const block = Math.floor(((i % (WALL_SEGMENTS + 1)) % WALL_SEGMENTS) / WALL_BLOCK);
    const height = 95 + 45 * Math.sin(block * 2.4) * Math.sin(block * 0.7 + 1);
    position.setY(i, i <= WALL_SEGMENTS ? height : -6);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(new Float32Array(position.count * 3), 3));
  return new Mesh(geometry, new MeshBasicMaterial({ vertexColors: true, side: BackSide }));
}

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

export function Environment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const clock = useThree((s) => s.clock);
  const timeOfDay = useGame((s) => s.timeOfDay);
  const quality = useGame((s) => s.quality);

  const rig = useMemo(() => {
    const fog = new FogExp2(0xffffff, HAZE.street);
    const sky = makeSky(fog.color);
    // Sky writes at the far plane. Let opaque scenery reject hidden clouds before
    // shading them, but keep the sky behind the blended water and detail passes.
    sky.renderOrder = 0.5;
    const sun = new SunLight(0xffffff, SUN_IRRADIANCE);
    sun.castShadow = true;
    sun.shadow.camera.near = 0.5;
    sun.shadow.bias = -0.00012;
    sun.shadow.normalBias = 0.035;

    const envScene = new Scene();
    const envSky = makeSky(fog.color);
    (envSky.material as ShaderMaterial).uniforms.showSunDisc!.value = 0;
    const bounce = new Mesh(new CircleGeometry(400, 48).rotateX(-Math.PI / 2), new MeshBasicMaterial());
    bounce.position.y = -4;
    const skyline = makeSkyline();
    envScene.add(envSky, bounce, skyline);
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
    return { sky, sun, envScene, envSky, bounce, skyline, fog, glow, ahead, top: new Vector3(), updateHaze };
  }, []);

  const pmrem = useMemo(() => new PMREMGenerator(gl), [gl]);

  useEffect(() => {
    scene.fog = rig.fog;
    return () => {
      scene.fog = null;
      rig.sky.geometry.dispose();
      (rig.sky.material as ShaderMaterial).dispose();
      rig.envSky.geometry.dispose();
      (rig.envSky.material as ShaderMaterial).dispose();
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
    const dir = sunDirection(timeOfDay, new Vector3());
    const daylight = MathUtils.smoothstep(dir.y, -0.02, 0.07);
    const night = 1 - MathUtils.smoothstep(dir.y, -0.16, 0.12);

    // A single shadow-casting light keeps the cost of cascades fixed. Blend its
    // direction and radiance through twilight instead of abruptly replacing the
    // moon with an almost extinguished sun at the horizon.
    const sunPower = SUN_IRRADIANCE * daylight;
    const moonPower = MOON_IRRADIANCE * night * (1 - daylight);
    const totalPower = sunPower + moonPower;
    rig.sun.position.copy(MOON).multiplyScalar(moonPower).addScaledVector(dir, sunPower).normalize();
    sunTransmittance(dir.y, rig.sun.color).multiplyScalar(sunPower);
    addScaled(rig.sun.color, MOON_COLOR, moonPower);
    rig.sun.color.multiplyScalar(1 / totalPower);
    rig.sun.intensity = totalPower;
    // Longer shadows under low sun have softer edges. Keep the same PCF sample budget.
    rig.sun.shadow.radius = 1.45 + 0.85 * (1 - MathUtils.smoothstep(rig.sun.position.y, 0.08, 0.65));

    const lamps = LAMP_IRRADIANCE.clone().multiplyScalar(night);
    // Street light scattered back by the summer haze: the sky over a city is never black.
    const glow = rig.glow.copy(lamps).multiplyScalar(0.06);
    for (const dome of [rig.sky, rig.envSky]) {
      const { sunPosition, cityGlow } = (dome.material as ShaderMaterial).uniforms;
      (sunPosition!.value as Vector3).copy(dir);
      (cityGlow!.value as Color).copy(glow);
    }
    rig.ahead.set(-dir.z, 0, dir.x);
    rig.updateHaze(dir);

    const sky = skyIrradiance(dir, new Color());
    const direct = rig.sun.color.clone().multiplyScalar(rig.sun.intensity);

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

    // Capture clouds at the same instant as the visible sky when the environment changes.
    (rig.envSky.material as ShaderMaterial).uniforms.time!.value = clock.elapsedTime;
    const target: WebGLRenderTarget = pmrem.fromScene(rig.envScene, 0, 0.1, 2000);
    scene.environment = target.texture;

    // Eye adaptation: exposure follows available light, but not all the way, so dusk still reads as dusk.
    const light =
      0.7152 * (sky.g + 0.6 * direct.g) + 0.2126 * (sky.r + 0.6 * direct.r) + 0.0722 * (sky.b + 0.6 * direct.b);
    gl.toneMappingExposure = Math.min(6, 2.7 / light ** 0.7);
    return () => {
      scene.environment = null;
      target.dispose();
    };
  }, [timeOfDay, rig, pmrem, scene, gl, clock]);

  useFrame(({ camera, clock }) => {
    rig.sun.shadow.camera.far = shadowReach(quality);
    rig.sky.position.copy(camera.position);
    // Haze is brighter towards the sun, and it lies low.
    camera.getWorldDirection(rig.ahead);
    // The top of the picture tells where one is heading when the camera looks straight down.
    rig.ahead.addScaledVector(rig.top.setFromMatrixColumn(camera.matrixWorld, 1), -rig.ahead.y);
    rig.updateHaze();
    const { x, y, z } = camera.position;
    rig.fog.density = MathUtils.lerp(
      HAZE.street,
      HAZE.above,
      MathUtils.smoothstep(y - groundHeight(x, z), ...HAZE_HEIGHTS),
    );
    (rig.sky.material as ShaderMaterial).uniforms.time!.value = clock.elapsedTime;
    // After everything that moves the camera.
  }, 0.95);

  return (
    <>
      <primitive object={rig.sky} />
      <primitive object={rig.sun} />
    </>
  );
}
