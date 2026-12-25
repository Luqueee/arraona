import { useFrame, useThree } from "@react-three/fiber";
import { N8AOPostPass } from "n8ao";
import {
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { useEffect, useState } from "react";
import { type Camera, DepthTexture, FloatType, HalfFloatType, type Scene, Uniform, type WebGLRenderer } from "three";
import { session } from "../frame-capture";
import { onTrack, profile, type Quality, record, useGame } from "@arraona/shared";
import { urbanNight } from "./night";
import { LampBloom } from "./lamp-bloom";
import { WebGpuEffects } from "./webgpu-effects";
import { profileShadows } from "./shadows/profile";
import { QUALITY } from "./quality";
import { rendersDirectly } from "../../world/render-output";

/** AgX is deliberately flat. Contrast pivots on mid grey with a power curve, which cannot push shadows below zero. */
class GradeEffect extends Effect {
  constructor(private readonly night: Uniform<number>) {
    super(
      "GradeEffect",
      /* glsl */ `
      uniform float cityNight;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        // Relax the toe of the curve without lifting the bright lamp cores.
        vec3 c = 0.18 * pow(max(inputColor.rgb, 0.0) / 0.18, vec3(1.04 - 0.085 * cityNight));
        float shade = 1.0 - smoothstep(0.0, 0.12, max(c.r, max(c.g, c.b)));
        c += vec3(0.0015, 0.0028, 0.0055) * cityNight * shade;
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.03);
        outputColor = vec4(max(c, 0.0), inputColor.a);
      }`,
      { uniforms: new Map([["cityNight", night]]) },
    );
  }

  override update() {
    this.night.value = onTrack ? 0 : urbanNight(useGame.getState().timeOfDay);
  }
}

const FOG_LINE = "finalAo = mix(finalAo, 1.0, fogFactor);";

/** Occlusion fades out next to the camera: at arm's length its radius takes a whole car cabin for a closed corner. */
class NearFadeAO extends N8AOPostPass {
  override configureEffectCompositer(depthBufferType?: number, ortho?: boolean) {
    super.configureEffectCompositer(depthBufferType, ortho);
    const material = this.standardCompositerMaterial;
    if (import.meta.env.DEV && !material.fragmentShader.includes(FOG_LINE))
      throw new Error("n8ao no longer has the line that the near fade of the occlusion goes before");
    material.fragmentShader = material.fragmentShader.replace(
      FOG_LINE,
      `// At grazing angles road pixels occlude each other in a screen-fixed pattern.
       // Use the full-resolution depth plane so the fade follows the surface as the camera tilts.
       vec3 viewPoint = getWorldPos(depth, vUv);
       vec3 plane = cross(dFdx(viewPoint), dFdy(viewPoint));
       float facing = abs(dot(plane, viewPoint)) * inversesqrt(max(dot(plane, plane) * dot(viewPoint, viewPoint), 1e-24));
       float visibility = smoothstep(1.2, 2.4, -viewPoint.z) * smoothstep(0.18, 0.35, facing);
       finalAo = mix(1.0, finalAo, visibility);
       ${FOG_LINE}`,
    );
  }
}

/** Only the scene rasterizes geometry. Subsequent passes write full-screen pixels. */
function configureTargets(composer: EffectComposer, ao: NearFadeAO | null) {
  const { inputBuffer, outputBuffer } = composer;
  outputBuffer.samples = 0;
  outputBuffer.depthBuffer = false;
  if (!ao) return;

  // AO is the only depth reader and writes to the opposite buffer, before any swap.
  // Read the resolved scene depth directly instead of blitting it to a third target.
  const depth = new DepthTexture(inputBuffer.width, inputBuffer.height, FloatType);
  inputBuffer.depthTexture = depth;
  ao.needsDepthTexture = false;
  ao.setDepthTexture(depth);
  composer.addPass(ao);
}

export function Effects() {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (!profile || "isWebGPURenderer" in gl || !new URLSearchParams(location.search).has("profile-shadows")) return;
    const capture = profileShadows(gl, { gpu: true });
    const report = () => console.info("[Arraona] WebGL shadow pass", capture.stop());
    window.addEventListener("pagehide", report, { once: true });
    return () => {
      window.removeEventListener("pagehide", report);
      capture.stop();
    };
  }, [gl]);
  if ("isWebGPURenderer" in gl) return <WebGpuEffects />;
  return rendersDirectly(gl) ? <DirectRender /> : <CompositeRender />;
}

// MenuCamera also has positive priority, so Fiber won't draw automatically.
function DirectRender() {
  useEffect(() => () => session?.abort("Renderer disposed"), []);
  useFrame(({ gl, scene, camera }) => {
    if (!profile) {
      gl.render(scene, camera);
      return;
    }
    session?.begin(gl.getContext() as WebGL2RenderingContext);
    const start = performance.now();
    gl.render(scene, camera);
    record(profile.renderSubmission, start);
    session?.end();
  }, 1);
  return null;
}

function colorPass(camera: Camera) {
  const night = new Uniform(0);
  return new EffectPass(
    camera,
    new LampBloom(night),
    new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
    new GradeEffect(night),
    new VignetteEffect({ offset: 0.32, darkness: 0.36 }),
  );
}

function occlusionPass(scene: Scene, camera: Camera, quality: Quality) {
  const { ao } = QUALITY[quality];
  if (ao === "off") return null;
  const pass = new NearFadeAO(scene, camera);
  pass.configuration.gammaCorrection = false;
  pass.configuration.aoRadius = 1.6;
  pass.configuration.distanceFalloff = 0.6;
  pass.configuration.intensity = 2.6;
  pass.configuration.halfRes = ao === "half";
  // At full resolution, sample the resolved scene depth directly. This avoids
  // building the mip atlas and selecting a level for every occlusion tap.
  if (ao === "full") pass.configuration.depthMips = false;
  // Keep all 16 occlusion samples; reduce only the two half-resolution blur kernels.
  if (quality === "medium") pass.configuration.denoiseSamples = 4;
  // Otherwise it searches the whole scene and draws everything transparent a second time, every frame.
  pass.autoDetectTransparency = false;
  pass.configuration.transparencyAware = false;
  return pass;
}

function createComposer(gl: WebGLRenderer, scene: Scene, camera: Camera, quality: Quality) {
  const { msaa } = QUALITY[quality];
  const composer = new EffectComposer(gl, { frameBufferType: HalfFloatType, multisampling: msaa });
  composer.addPass(new RenderPass(scene, camera));
  configureTargets(composer, occlusionPass(scene, camera, quality));
  composer.addPass(colorPass(camera));
  if (msaa === 0) composer.addPass(new EffectPass(camera, new SMAAEffect()));
  return composer;
}

/**
 * The composer is created and disposed by the same effect: disposing removes its passes, so an instance must not
 * survive its cleanup (StrictMode runs effects twice in development).
 */
function useComposer() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const invalidate = useThree((s) => s.invalidate);
  const quality = useGame((s) => s.quality);
  const [composer, setComposer] = useState<EffectComposer | null>(null);

  useEffect(() => {
    const created = createComposer(gl, scene, camera, quality);
    setComposer(created);
    return () => {
      session?.abort("Renderer disposed");
      created.dispose();
    };
  }, [gl, scene, camera, quality]);
  useEffect(() => {
    composer?.setSize(size.width, size.height);
    invalidate();
  }, [composer, size, dpr, invalidate]);
  return composer;
}

function CompositeRender() {
  const gl = useThree((s) => s.gl);
  const composer = useComposer();
  useFrame((_, delta) => {
    if (!composer) return;
    if (!profile) {
      composer.render(delta);
      return;
    }
    session?.begin(gl.getContext() as WebGL2RenderingContext);
    const start = performance.now();
    composer.render(delta);
    record(profile.renderSubmission, start);
    session?.end();
  }, 1);
  return null;
}
