import { Color, Vector3 } from "three";
import type { Node } from "three/webgpu";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import {
  cameraPosition,
  dot,
  exp,
  float,
  max,
  mix,
  normalize,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { SKY, SKY_SATURATION, SKY_SCALE } from "@arraona/engine";

/** The node-material equivalent of the WebGL atmosphere and horizon composite. */
export function makeGpuSky(haze: Color) {
  const sky = new SkyMesh();
  sky.turbidity.value = SKY.turbidity;
  sky.rayleigh.value = SKY.rayleigh;
  sky.mieCoefficient.value = SKY.mieCoefficient;
  sky.mieDirectionalG.value = SKY.mieDirectionalG;
  sky.cloudCoverage.value = 0.34;
  sky.cloudDensity.value = 0.45;
  sky.scale.setScalar(1000);
  sky.frustumCulled = false;

  const glow = uniform(new Color());
  const hazeNode = uniform(haze);
  const direction = normalize(positionWorld.sub(cameraPosition));
  const source = sky.material.colorNode as Node<"vec4">;
  const luminance = dot(source.rgb, vec3(0.2126, 0.7152, 0.0722));
  const color = max(mix(vec3(luminance), source.rgb, float(SKY_SATURATION)), vec3(0))
    .mul(SKY_SCALE)
    .add(glow.mul(float(0.12).add(exp(max(direction.y, 0).mul(-5)).mul(0.88))));
  sky.material.colorNode = vec4(mix(hazeNode, color, smoothstep(0, 0.07, direction.y)), 1);

  return {
    object: sky,
    setSun(direction: Vector3, cityGlow: Color) {
      sky.sunPosition.value.copy(direction);
      glow.value.copy(cityGlow);
    },
    hideSun() {
      sky.showSunDisc.value = false;
    },
    updateTime(_time: number) {
      // SkyMesh uses Three's frame time node instead of a material uniform.
    },
  };
}
