import { useFrame, useThree, type RootState } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Color, MathUtils, PMREMGenerator, type Texture } from "three";
import { PMREMGenerator as GpuPMREMGenerator, type WebGPURenderer } from "three/webgpu";
import { useGame } from "@arraona/shared";
import { skyIrradiance } from "@arraona/engine";
import { groundHeight } from "~/shared/world";
import { QUALITY, shadowReach } from "./quality";
import { updateSolar } from "./solar";
import { createRig, updateBounce } from "./environment-rig";
import { installClusteredLighting } from "./clustered-lighting";

/** Share of the light that each metre of summer air takes away: down in the streets, and from high above them. */
const HAZE = { street: 0.00085, above: 0.0004 };
const HAZE_HEIGHTS = [15, 200] as const;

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
  useEnvironmentEffects({ gl, scene, clock, timeOfDay, quality, gpu, rig, pmrem, environment });

  return (
    <>
      <primitive object={rig.sky.object} />
      <primitive object={rig.sun} />
      <primitive object={rig.urbanAmbient} />
    </>
  );
}

type EnvironmentContext = {
  gl: RootState["gl"];
  scene: RootState["scene"];
  clock: RootState["clock"];
  timeOfDay: ReturnType<typeof useGame.getState>["timeOfDay"];
  quality: ReturnType<typeof useGame.getState>["quality"];
  gpu: boolean;
  rig: ReturnType<typeof createRig>;
  pmrem: PMREMGenerator | GpuPMREMGenerator;
  environment: React.RefObject<{ texture: Texture; dispose(): void } | null>;
};

function useEnvironmentEffects(context: EnvironmentContext) {
  useSceneEffects(context);
  useLightingEffects(context);
  useEnvironmentFrame(context);
}

function useSceneEffects({ gl, scene, quality, gpu, rig, pmrem, environment }: EnvironmentContext) {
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
}

function useLightingEffects({ gl, scene, clock, timeOfDay, rig, pmrem, environment }: EnvironmentContext) {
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
}

function useEnvironmentFrame({ rig, quality }: EnvironmentContext) {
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
}
