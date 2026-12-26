import { onTrack, runtime, useGame } from "@arraona/shared";
import {
  AgXToneMapping,
  FloatType,
  HalfFloatType,
  UnsignedByteType,
  NearestFilter,
  Quaternion,
  RedFormat,
  RGFormat,
  Vector3,
} from "three";
import { RenderPipeline, type Node, type TextureNode, type WebGPURenderer } from "three/webgpu";
import {
  exp,
  float,
  getViewPosition,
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
  wgslFn,
} from "three/tsl";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { smaa } from "three/addons/tsl/display/SMAANode.js";
import { ambientObscurance } from "./ambient-obscurance";
import { lampBloom } from "./lamp-bloom";
import { urbanNight } from "./night";
import { QUALITY } from "./quality";
import { reflectiveSurface, streetReflections } from "./reflections";

import type { Camera, Object3D, Scene } from "three";
/** TRAA needs velocity; reflective presets also write which pixels mirror the street. */
function declareOutputs(beauty: ReturnType<typeof pass>, reflective: boolean) {
  beauty.setMRT(mrt(reflective ? { output, velocity, surface: reflectiveSurface() } : { output, velocity }));
  // TRAA reads only screen-space XY. Keep both at full half-float precision.
  beauty.getTexture("velocity").format = RGFormat;
  if (reflective) beauty.getTexture("surface").type = UnsignedByteType;
}

function createPasses(renderer: WebGPURenderer, camera: Camera, scene: Scene, quality: keyof typeof QUALITY) {
  const preset = QUALITY[quality];
  const options = new URLSearchParams(location.search);
  const temporal = (options.get("aa") ?? "taa") === "taa";
  const beauty = pass(scene, camera, {
    samples: temporal ? 0 : preset.msaa,
    type: HalfFloatType,
    // One fully cleared pass: bloom and grading read resolved color only.
    // Keep multisampled depth for GTAO. Revisit if adding transmissive glass.
    storeMultisampledColorBuffer: false,
  });
  const reflective = temporal && (quality === "ultra" || quality === "high") && options.get("ssr") !== "off";
  if (temporal) declareOutputs(beauty, reflective);
  const color = beauty.getTextureNode("output");
  const depth = beauty.getTextureNode("depth");
  const reflections = reflective ? streetReflections(color, depth, beauty.getTextureNode("surface"), camera) : null;
  const history = temporal ? traa(color, depth, beauty.getTextureNode("velocity"), camera) : null;
  const { distance, resolvedDepth, ambient, occlusion } = createOcclusion(renderer, camera, beauty, preset);
  return { beauty, color, depth, history, distance, resolvedDepth, ambient, occlusion, reflections };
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
  const spiral = preset.ao !== "off" && (options.get("ao") ?? "spiral") === "spiral";
  const { depth, distance, resolvedDepth } = resolveDepth(renderer, beauty, spiral, preset.ao !== "off");
  const ambient = spiral && resolvedDepth ? ambientObscurance(renderer, resolvedDepth, camera) : null;
  const occlusion = ambient || preset.ao === "off" ? null : ao(resolvedDepth ?? depth, null!, camera);
  if (occlusion) {
    occlusion.resolutionScale = preset.ao === "half" ? 0.5 : 1;
    occlusion.radius.value = 1.6;
  }
  return { distance, resolvedDepth, ambient, occlusion };
}

// Restore local contrast after temporal filtering. Limit the gain in HDR so
// bright lamps cannot carve dark outlines into neighbouring pixels.
const sharpen = wgslFn<[TextureNode, ReturnType<typeof uv>]>(`
fn sharpenHistory(source: texture_2d<f32>, coord: vec2f) -> vec3f {
  let size = vec2i(textureDimensions(source));
  let p = vec2i(coord * vec2f(size));
  let center = textureLoad(source, p, 0).rgb;
  let lo = max(p - 1, vec2i(0));
  let hi = min(p + 1, size - 1);
  let sum = textureLoad(source, vec2i(lo.x, p.y), 0).rgb + textureLoad(source, vec2i(hi.x, p.y), 0).rgb
          + textureLoad(source, vec2i(p.x, lo.y), 0).rgb + textureLoad(source, vec2i(p.x, hi.y), 0).rgb;
  let limit = center * 0.12;
  return center + clamp((center - sum * 0.25) * 0.42, -limit, limit);
}`);

function sceneDetail({ history, color }: ReturnType<typeof createPasses>) {
  if (!history) return color.rgb;
  // Three r187 exposes the resolved texture but omits the accessor from its declarations.
  const resolved = (history as typeof history & { getTextureNode(): TextureNode }).getTextureNode();
  return sharpen(resolved, uv()) as Node<"vec3">;
}

function createGrade(renderer: WebGPURenderer, camera: Camera, passes: ReturnType<typeof createPasses>) {
  const { history, color, depth, distance, ambient, occlusion } = passes;
  // Threshold the resolved image, not the jittered subpixel lamp coverage.
  const stabilized = history ?? color;
  const night = uniform(0);
  const light = lampBloom(stabilized, night);
  const visibility = ambient?.factor ?? occlusion?.getTextureNode().r;
  const point = getViewPosition(uv(), depth.r, uniform(camera.projectionMatrixInverse));
  const plane = point.dFdx().cross(point.dFdy());
  const facing = plane
    .dot(point)
    .abs()
    .div(max(plane.dot(plane).mul(point.dot(point)), 1e-24).sqrt());
  const fade = smoothstep(1.2, 2.4, distance).mul(smoothstep(0.18, 0.35, facing));
  const fogDensity = uniform(0);
  const fogVisibility = exp(fogDensity.mul(fogDensity).mul(distance.mul(distance)).negate());
  const factor = visibility ? mix(1, visibility, fade.mul(fogVisibility)) : float(1);
  const lit = sceneDetail(passes).mul(factor).add(light.color.rgb);
  const hdr = passes.reflections ? lit.add(passes.reflections.color) : lit;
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
  const radial = uv().sub(0.5).mul(1.05);
  const graded = vec4(grade.mul(radial.dot(radial).mul(0.36).oneMinus()), 1);
  const antialias = !passes.history && passes.beauty.renderTarget.samples === 0 ? smaa(graded) : null;
  const result = new RenderPipeline(renderer, antialias ?? graded);
  return { result, light, antialias, night, exposure, fogDensity };
}

function sceneFogDensity(scene: Scene) {
  return scene.fog && "density" in scene.fog ? scene.fog.density : 0;
}

function disposePipeline(passes: ReturnType<typeof createPasses>, grade: ReturnType<typeof createGrade>) {
  grade.result.dispose();
  grade.light.dispose();
  grade.antialias?.dispose();
  passes.history?.dispose();
  passes.occlusion?.dispose();
  passes.ambient?.dispose();
  passes.resolvedDepth?.dispose();
  passes.reflections?.dispose();
  passes.beauty.dispose();
}

/**
 * Also compiles what the camera does not see yet, so that it does not freeze a frame when it first appears. Three
 * collects the objects before it first yields, so their flags can be restored as soon as the call returns.
 */
function compileWholeScene(compile: () => Promise<unknown>, scene: Scene) {
  const changed: { object: Object3D; visible: boolean; frustumCulled: boolean }[] = [];
  scene.traverse((object) => {
    if (!("isMesh" in object) && !("isGroup" in object)) return;
    changed.push({ object, visible: object.visible, frustumCulled: object.frustumCulled });
    object.visible = true;
    object.frustumCulled = false;
  });
  try {
    return compile();
  } finally {
    for (const { object, visible, frustumCulled } of changed) Object.assign(object, { visible, frustumCulled });
  }
}

export function createWebGpuPipeline(
  renderer: WebGPURenderer,
  camera: Camera,
  scene: Scene,
  quality: keyof typeof QUALITY,
) {
  const passes = createPasses(renderer, camera, scene, quality);
  const { history } = passes;
  const grade = createGrade(renderer, camera, passes);
  const { result, night, exposure, fogDensity } = grade;
  const previousPosition = new Vector3();
  const previousRotation = new Quaternion();
  let previousMode = runtime.mode;
  let previousTime = useGame.getState().timeOfDay;
  let previousScale = camera.projectionMatrix.elements[5];
  return {
    /** Compiles the scene for the render target and outputs that `render` draws into. */
    compile: () => compileWholeScene(() => passes.beauty.compileAsync(renderer), scene),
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
          const resizable = history as unknown as { setSize(width: number, height: number): void };
          resizable.setSize(1, 1);
        }
        previousMode = runtime.mode;
        previousTime = timeOfDay;
        previousScale = scale;
        previousPosition.copy(camera.position);
        previousRotation.copy(camera.quaternion);
      }
      night.value = onTrack ? 0 : urbanNight(timeOfDay);
      exposure.value = renderer.toneMappingExposure;
      fogDensity.value = sceneFogDensity(scene);
      result.render();
    },
    dispose: () => disposePipeline(passes, grade),
  };
}
