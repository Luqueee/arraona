declare module "n8ao" {
  import type { Pass } from "postprocessing";
  import type { Camera, Color, Scene, ShaderMaterial } from "three";

  export class N8AOPostPass extends Pass {
    constructor(scene: Scene, camera: Camera, width?: number, height?: number);
    autoDetectTransparency: boolean;
    /** Lays the occlusion over the picture. configureEffectCompositer makes a new one whenever the settings call for it. */
    standardCompositerMaterial: ShaderMaterial;
    configureEffectCompositer(depthBufferType?: number, ortho?: boolean): void;
    configuration: {
      aoSamples: number;
      aoRadius: number;
      denoiseSamples: number;
      denoiseRadius: number;
      distanceFalloff: number;
      intensity: number;
      color: Color;
      gammaCorrection: boolean;
      halfRes: boolean;
      depthMips: boolean;
      transparencyAware: boolean;
    };
  }
}
