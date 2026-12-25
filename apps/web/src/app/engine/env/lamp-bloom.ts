import { BloomEffect } from "postprocessing";
import type { Uniform } from "three";

/** Work on the depth-tested image. Hidden optics cannot seed a flare. */
export class LampBloom extends BloomEffect {
  constructor(urban: Uniform<number>) {
    super({ mipmapBlur: true, levels: 7, luminanceThreshold: 1.4, luminanceSmoothing: 0.4, intensity: 0.35 });
    const extract = this.luminanceMaterial;
    extract.uniforms.urban = urban;
    // Saturated red has low photometric luminance even when its core clips the sensor.
    extract.fragmentShader = `uniform float urban;\n${extract.fragmentShader}`.replace(
      "gl_FragColor=texel*mask;",
      `float peak = max(texel.r, max(texel.g, texel.b));
       float core = smoothstep(2.2, 8.0, peak) * urban;
       gl_FragColor = texel * max(mask, core) * (1.0 + 1.6 * core);`,
    );
    this.uniforms.set("urban", urban);
    this.setFragmentShader(/* glsl */ `
      uniform mediump sampler2D map;
      uniform float intensity;
      uniform float urban;
      void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
        outputColor = texture2D(map, uv) * intensity;
        if (urban > 0.0) {
          // Sample the blurred halo at the weighted centre of each streak wing.
          const float weight = 0.10 + 0.045;
          const float spread = (0.009 * 0.10 + 0.018 * 0.045) / weight;
          vec2 offset = vec2(spread / aspect, 0.0);
          vec3 wings = texture2D(map, uv - offset).rgb + texture2D(map, uv + offset).rgb;
          outputColor.rgb += urban * max(wings * weight - 0.006, 0.0);
        }
      }`);
  }
}
