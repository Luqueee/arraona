import type { MeshStandardMaterial } from "three";

const vertexCommon = /* glsl */ `#include <common>
          attribute vec4 birth;
          attribute vec4 motion;
          attribute float size;
          uniform float sprayTime;
          varying vec2 sprayCorner;
          varying vec2 sprayLook;`;

const vertexNormal = /* glsl */ `
          vec3 transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(position.xy * 0.6, 0.6));`;

const vertexPosition = /* glsl */ `
          float sprayAge = clamp((sprayTime - birth.w) / motion.w, 0.0, 1.0);
          float seconds = sprayAge * motion.w;
          vec3 transformed = birth.xyz + motion.xyz * seconds - vec3(0.0, 4.9 * seconds * seconds, 0.0);
          sprayCorner = position.xy;
          sprayLook = vec2(fract(birth.w * 5.17 + birth.x * 2.31), sprayAge);`;

const vertexProjection = /* glsl */ `
          vec4 mvPosition = viewMatrix * vec4(transformed, 1.0);
          float turn = 6.283 * sprayLook.x;
          mat2 turned = mat2(cos(turn), sin(turn), -sin(turn), cos(turn));
          mvPosition.xy += turned * position.xy * size * (0.35 + 1.1 * sprayAge);
          gl_Position = projectionMatrix * mvPosition;
          if (sprayAge >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`;

const fragmentCommon = /* glsl */ `#include <common>
          varying vec2 sprayCorner;
          varying vec2 sprayLook;
          float sprayHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float sprayNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = p - i;
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(sprayHash(i), sprayHash(i + vec2(1, 0)), f.x),
                       mix(sprayHash(i + vec2(0, 1)), sprayHash(i + vec2(1, 1)), f.x), f.y);
          }`;

const fragmentColor = /* glsl */ `#include <color_fragment>
          vec2 sprayAt = sprayCorner + sprayLook.x * 41.0;
          float drops = sprayNoise(sprayAt * 13.0) * 0.6 + sprayNoise(sprayAt * 31.0) * 0.4;
          // A closed sheet at first, which tears into ever fewer drops.
          float torn = mix(0.3, 0.68, sprayLook.y) + 0.35 * smoothstep(0.2, 1.0, length(sprayCorner));
          diffuseColor.a = smoothstep(torn, torn + 0.14, drops) * 0.75 * (1.0 - sprayLook.y * sprayLook.y);
          if (diffuseColor.a < 0.01) discard;`;

export function sprayShader(time: { value: number }): MeshStandardMaterial["onBeforeCompile"] {
  return (shader) => {
    shader.uniforms.sprayTime = time;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", vertexCommon)
      .replace("#include <defaultnormal_vertex>", vertexNormal)
      .replace("#include <begin_vertex>", vertexPosition)
      .replace("#include <project_vertex>", vertexProjection);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", fragmentCommon)
      .replace("#include <color_fragment>", fragmentColor);
  };
}
