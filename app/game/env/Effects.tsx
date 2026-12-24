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
import { HalfFloatType } from "three";
import { useGame } from "../state";
import { QUALITY } from "./quality";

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
      `finalAo = mix(1.0, finalAo, smoothstep(1.2, 2.4, -getWorldPos(depth, vUv).z));\n${FOG_LINE}`,
    );
  }
}

import { profile, record } from "../profile";

/** Owns the frame: with a positive priority, fiber stops rendering by itself. */
export function Effects() {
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
    if (ao !== "off") {
      const pass = new NearFadeAO(scene, camera);
      pass.configuration.gammaCorrection = false;
      pass.configuration.aoRadius = 1.6;
      pass.configuration.distanceFalloff = 0.6;
      pass.configuration.intensity = 2.6;
      pass.configuration.halfRes = ao === "half";
      // Otherwise it searches the whole scene and draws everything transparent a second time, every frame.
      pass.autoDetectTransparency = false;
      pass.configuration.transparencyAware = false;
      result.addPass(pass);
    }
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

  useEffect(() => () => composer.dispose(), [composer]);
  useEffect(() => composer.setSize(size.width, size.height), [composer, size, dpr]);
  useFrame((_, delta) => {
    const start = profile ? performance.now() : 0;
    composer.render(delta);
    if (profile) record(profile.renderSubmission, start);
  }, 1);
  return null;
}
