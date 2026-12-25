import type { MeshStandardMaterial } from "three";

const GRAVITY = 9.81;

const vertexCommon = /* glsl */ `#include <common>
          attribute vec4 birth;
          attribute vec4 motion;
          attribute vec4 look;
          attribute vec4 form;
          uniform float bitTime;
          varying vec4 bitLook;
          vec3 bitTurned(vec3 v, vec3 axis, float angle) {
            return mix(axis * dot(axis, v), v, cos(angle)) + cross(axis, v) * sin(angle);
          }
          vec3 bitPosed(vec3 v, float seed, float left) {
            // Lies flat once it has landed.
            float yaw = seed * 6.283;
            vec3 axis = normalize(vec3(cos(yaw * 5.0), 0.3, sin(yaw * 5.0)));
            return bitTurned(bitTurned(v, vec3(0.0, 1.0, 0.0), yaw), axis, left * (6.0 + 9.0 * seed));
          }`;

const vertexNormal = /* glsl */ `
          float bitSeed = fract(birth.w * 7.31 + birth.x * 3.17 + motion.x * 5.3 + motion.z * 2.9);
          float bitAge = bitTime - birth.w;
          float bitFlight = clamp(bitAge, 0.0, motion.w);
          float bitLife = abs(form.w);
          vec3 objectNormal = bitPosed(normalize(normal / form.xyz), bitSeed, motion.w - bitFlight);`;

const vertexPosition = /* glsl */ `
          float bitShrink = 1.0 - smoothstep(bitLife - 1.5, bitLife, bitAge);
          vec3 transformed = bitPosed(position * form.xyz * bitShrink, bitSeed, motion.w - bitFlight) + birth.xyz;
          if (form.w < 0.0) {
            transformed += vec3(motion.x, 0.0, motion.z) * (1.0 - exp(-2.0 * bitFlight)) * 0.5;
            transformed.y += motion.y * bitFlight;
            float sway = min(1.0, (motion.w - bitFlight) * 1.5) * min(1.0, bitFlight);
            transformed.xz += sway * 0.22 * vec2(sin(bitFlight * 3.1 + bitSeed * 40.0), cos(bitFlight * 2.6 + bitSeed * 60.0));
          } else {
            transformed += motion.xyz * bitFlight;
            transformed.y -= ${(GRAVITY / 2).toFixed(3)} * bitFlight * bitFlight;
            // Skids a little.
            transformed.xz += motion.xz * 0.09 * (1.0 - exp(-7.0 * max(0.0, bitAge - motion.w)));
          }
          bitLook = look;`;

const vertexProjection = /* glsl */ `#include <project_vertex>
          if (bitAge < 0.0 || bitAge >= bitLife) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`;

export function bitShader(time: { value: number }): MeshStandardMaterial["onBeforeCompile"] {
  return (shader) => {
    shader.uniforms.bitTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", vertexCommon)
      .replace("#include <beginnormal_vertex>", vertexNormal)
      .replace("#include <begin_vertex>", vertexPosition)
      .replace("#include <project_vertex>", vertexProjection);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec4 bitLook;")
      .replace("#include <color_fragment>", "diffuseColor.rgb = bitLook.rgb;")
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = bitLook.a;");
  };
}
