import { useFrame, useThree } from "@react-three/fiber";
import { N8AOPostPass } from "n8ao";
import {
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { useEffect, useMemo } from "react";
import { DepthTexture, FloatType, HalfFloatType } from "three";
import { session } from "../frame-capture";
import { profile, record, useGame } from "@arraona/shared";
import { QUALITY } from "./quality";
import { rendersDirectly } from "../../world/render-output";

/** AgX is deliberately flat. Contrast pivots on mid grey with a power curve, which cannot push shadows below zero. */
class GradeEffect extends Effect {
  constructor() {
    super(
      "GradeEffect",
      /* glsl */ `
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        vec3 c = 0.18 * pow(max(inputColor.rgb, 0.0) / 0.18, vec3(1.04));
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.03);
        outputColor = vec4(max(c, 0.0), inputColor.a);
      }`,
    );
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

function CompositeRender() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const dpr = useThree((s) => s.viewport.dpr);
  const quality = useGame((s) => s.quality);

  const composer = useMemo(() => {
    const { msaa, ao } = QUALITY[quality];
    const result = new EffectComposer(gl, { frameBufferType: HalfFloatType, multisampling: msaa });
    result.addPass(new RenderPass(scene, camera));
    const pass = ao === "off" ? null : new NearFadeAO(scene, camera);
    if (pass) {
      pass.configuration.gammaCorrection = false;
      pass.configuration.aoRadius = 1.6;
      pass.configuration.distanceFalloff = 0.6;
      pass.configuration.intensity = 2.6;
      pass.configuration.halfRes = ao === "half";
      // Otherwise it searches the whole scene and draws everything transparent a second time, every frame.
      pass.autoDetectTransparency = false;
      pass.configuration.transparencyAware = false;
    }
    configureTargets(result, pass);
    result.addPass(
      new EffectPass(
        camera,
        new BloomEffect({ mipmapBlur: true, luminanceThreshold: 1.4, luminanceSmoothing: 0.4, intensity: 0.35 }),
        new ToneMappingEffect({ mode: ToneMappingMode.AGX }),
        new GradeEffect(),
        new VignetteEffect({ offset: 0.32, darkness: 0.36 }),
      ),
    );
    if (msaa === 0) result.addPass(new EffectPass(camera, new SMAAEffect()));
    return result;
  }, [gl, scene, camera, quality]);

  useEffect(
    () => () => {
      session?.abort("Renderer disposed");
      composer.dispose();
    },
    [composer],
  );
  useEffect(() => composer.setSize(size.width, size.height), [composer, size, dpr]);
  useFrame((_, delta) => {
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
