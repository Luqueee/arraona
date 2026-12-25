import { onTrack, runtime, useGame } from "@arraona/shared";
import {
  AgXToneMapping,
  FloatType,
  HalfFloatType,
  NearestFilter,
  Quaternion,
  RedFormat,
  RGFormat,
  Vector3,
} from "three";
import { RenderPipeline, type WebGPURenderer } from "three/webgpu";
import {
  float,
  max,
  mix,
  mrt,
  output,
  pass,
  rtt,
  smoothstep,
  toneMapping,
  uniform,
  uv,
  vec3,
  vec4,
  velocity,
} from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { ambientObscurance } from "./ambient-obscurance";
import { urbanNight } from "./night";
import { QUALITY } from "./quality";

import type { Camera, Scene } from "three";
function createPasses(renderer: WebGPURenderer, camera: Camera, scene: Scene, quality: keyof typeof QUALITY) {
  const preset = QUALITY[quality];
  const options = new URLSearchParams(location.search);
  const temporal = options.get("aa") === "taa";
  const beauty = pass(scene, camera, {
    samples: temporal ? 0 : preset.msaa,
    type: HalfFloatType,
    // One fully cleared pass: bloom and grading read resolved color only.
    // Keep multisampled depth for GTAO. Revisit if adding transmissive glass.
    storeMultisampledColorBuffer: false,
  });
  if (temporal) {
    // TRAA reads only screen-space XY. Keep both at full half-float precision.
    beauty.getTexture("velocity").format = RGFormat;
    beauty.setMRT(mrt({ output, velocity }));
  }
  const color = beauty.getTextureNode("output");
  const depth = beauty.getTextureNode("depth");
  const history = temporal ? traa(color, depth, beauty.getTextureNode("velocity"), camera) : null;
  const { distance, resolvedDepth, ambient, occlusion } = createOcclusion(renderer, camera, beauty, preset);
  return { beauty, color, depth, history, distance, resolvedDepth, ambient, occlusion };
}

function resolveDepth(renderer: WebGPURenderer, beauty: ReturnType<typeof pass>, spiral: boolean, enabled: boolean) {
  const depth = beauty.getTextureNode("depth");
  const distance = beauty.getViewZNode().negate();
  const resolvedDepth =
    (spiral || beauty.renderTarget.samples > 1) && enabled && renderer.hasFeature("float32-filterable")
      ? rtt(vec4(spiral ? distance : depth.r, 0, 0, 1), null, null, {
          type: FloatType,
          format: RedFormat,
          minFilter: NearestFilter,
          magFilter: NearestFilter,
          depthBuffer: false,
        })
      : null;
  return { depth, distance, resolvedDepth };
}

function createOcclusion(
  renderer: WebGPURenderer,
  camera: Camera,
  beauty: ReturnType<typeof pass>,
  preset: (typeof QUALITY)[keyof typeof QUALITY],
) {
  const options = new URLSearchParams(location.search);
  // The spiral kernel consumes positive eye distance; GTAO uses device depth.
  const spiral = preset.ao === "full" && options.get("ao") === "spiral";
  const { depth, distance, resolvedDepth } = resolveDepth(renderer, beauty, spiral, preset.ao !== "off");
  const ambient = spiral && resolvedDepth ? ambientObscurance(renderer, resolvedDepth, camera) : null;
  const occlusion = ambient || preset.ao === "off" ? null : ao(resolvedDepth ?? depth, null!, camera);
  if (occlusion) {
    occlusion.resolutionScale = preset.ao === "half" ? 0.5 : 1;
    occlusion.radius.value = 1.6;
  }
  return { distance, resolvedDepth, ambient, occlusion };
}

function createGrade(renderer: WebGPURenderer, passes: ReturnType<typeof createPasses>) {
  const { history, color, distance, ambient, occlusion } = passes;
  // Threshold the resolved image, not the jittered subpixel lamp coverage.
  const stabilized = history ?? color;
  const light = bloom(stabilized, 0.35, 0.4, 1.4);
  light.smoothWidth.value = 0.4;
  const visibility = ambient?.factor ?? occlusion?.getTextureNode().r;
  // As the WebGL near fade: at arm's length the radius takes the whole cabin for a closed corner.
  const factor = visibility ? mix(1, visibility, smoothstep(1.2, 2.4, distance)) : float(1);
  const hdr = stabilized.rgb.mul(factor).add(light.rgb);
  const night = uniform(0);
  const exposure = uniform(renderer.toneMappingExposure);
  const mapped = toneMapping(AgXToneMapping, exposure, hdr).rgb;
  const c = mapped
    .max(0)
    .div(0.18)
    .pow(float(1.04).sub(night.mul(0.085)))
    .mul(0.18);
  const shade = smoothstep(0, 0.12, max(c.r, max(c.g, c.b))).oneMinus();
  const tinted = c.add(vec3(0.0015, 0.0028, 0.0055).mul(night).mul(shade));
  const grade = mix(vec3(tinted.dot(vec3(0.2126, 0.7152, 0.0722))), tinted, 1.03).max(0);
  const radial = uv().sub(0.5).mul(1.32);
  const result = new RenderPipeline(renderer, vec4(grade.mul(radial.dot(radial).mul(0.36).oneMinus()), 1));
  return { result, light, night, exposure };
}

export function createWebGpuPipeline(
  renderer: WebGPURenderer,
  camera: Camera,
  scene: Scene,
  quality: keyof typeof QUALITY,
) {
  const passes = createPasses(renderer, camera, scene, quality);
  const { beauty, history, occlusion, ambient, resolvedDepth } = passes;
  const { result, light, night, exposure } = createGrade(renderer, passes);
  const previousPosition = new Vector3();
  const previousRotation = new Quaternion();
  let previousMode = runtime.mode;
  let previousTime = useGame.getState().timeOfDay;
  let previousScale = camera.projectionMatrix.elements[5];
  return {
    render() {
      const { timeOfDay } = useGame.getState();
      if (history) {
        const scale = camera.projectionMatrix.elements[5];
        const changed =
          previousMode !== runtime.mode || previousTime !== timeOfDay || Math.abs(previousScale - scale) > 0.1;
        const moved =
          previousPosition.distanceToSquared(camera.position) > 25 ||
          Math.abs(previousRotation.dot(camera.quaternion)) < 0.95;
        if (changed || moved) {
          // A size change tells TRAA to seed its history from the next full-resolution frame.
          if ("setSize" in history && typeof history.setSize === "function") history.setSize(1, 1);
        }
        previousMode = runtime.mode;
        previousTime = timeOfDay;
        previousScale = scale;
        previousPosition.copy(camera.position);
        previousRotation.copy(camera.quaternion);
      }
      night.value = onTrack ? 0 : urbanNight(timeOfDay);
      exposure.value = renderer.toneMappingExposure;
      result.render();
    },
    dispose() {
      result.dispose();
      light.dispose();
      history?.dispose();
      occlusion?.dispose();
      ambient?.dispose();
      resolvedDepth?.dispose();
      beauty.dispose();
    },
  };
}
