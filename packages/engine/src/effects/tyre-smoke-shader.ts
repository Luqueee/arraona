import type { MeshStandardMaterial } from "three";

const vertexCommon = /* glsl */ `#include <common>
          attribute vec4 birth;
          attribute vec4 motion;
          attribute vec4 look;
          uniform float puffTime;
          varying float puffHeight;
          varying vec2 puffCorner;
          varying vec4 puffLook;
          varying float puffSeed;`;

const vertexNormal = /* glsl */ `
          vec3 transformedNormal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz + vec3(position.xy * 0.7, 0.5));`;

const vertexPosition = /* glsl */ `
          float puffAge = clamp((puffTime - birth.w) / motion.w, 0.0, 1.0);
          float puffSeconds = puffAge * motion.w;
          // Air drag: most of the way is covered early on.
          vec3 transformed = birth.xyz + motion.xyz * (1.0 - exp(-2.2 * puffSeconds)) / 2.2;
          transformed.y += 0.32 * puffSeconds;
          puffSeed = fract(birth.w * 7.31 + birth.x * 3.17);
          puffCorner = position.xy;
          float puffFade = smoothstep(0.0, 0.08, puffAge) * (1.0 - puffAge) * (1.0 - puffAge);
          puffLook = vec4(look.rgb, look.a * puffFade);`;

const vertexProjection = /* glsl */ `
          vec4 mvPosition = viewMatrix * vec4(transformed, 1.0);
          float puffSize = mix(0.22, 1.35 + 0.7 * puffSeed, sqrt(puffAge));
          float puffTurn = 6.283 * puffSeed + (puffSeed - 0.5) * 1.6 * puffSeconds;
          mat2 puffSpin = mat2(cos(puffTurn), sin(puffTurn), -sin(puffTurn), cos(puffTurn));
          vec2 puffOffset = puffSpin * position.xy * puffSize;
          mvPosition.xy += puffOffset;
          // Above the road, which is where the wheel left the puff.
          puffHeight = transformed.y - birth.y + 0.1 + dot((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xy, puffOffset);
          // Thin out in front of the lens instead of slapping a flat card on it.
          puffLook.a *= smoothstep(1.2, 5.0, -mvPosition.z);
          gl_Position = projectionMatrix * mvPosition;
          if (puffAge >= 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);`;

const fragmentCommon = /* glsl */ `#include <common>
          varying float puffHeight;
          varying vec2 puffCorner;
          varying vec4 puffLook;
          varying float puffSeed;
          float puffHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float puffNoise(vec2 p) {
            vec2 i = floor(p);
            vec2 f = p - i;
            f = f * f * (3.0 - 2.0 * f);
            return mix(mix(puffHash(i), puffHash(i + vec2(1, 0)), f.x),
                       mix(puffHash(i + vec2(0, 1)), puffHash(i + vec2(1, 1)), f.x), f.y);
          }`;

const fragmentColor = /* glsl */ `#include <color_fragment>
          vec2 puffAt = puffCorner * 1.7 + puffSeed * 37.0;
          float lumps = puffNoise(puffAt) * 0.65 + puffNoise(puffAt * 2.3) * 0.35;
          float puffRim = length(puffCorner);
          // The second factor closes the shape before it reaches the edge of the card.
          float puffBody = smoothstep(1.0, 0.15, puffRim + (lumps - 0.5) * 0.75) * smoothstep(0.98, 0.7, puffRim);
          diffuseColor.rgb = puffLook.rgb;
          // Thins out towards the road, or the card would show a straight cut where it enters it.
          diffuseColor.a *= puffLook.a * puffBody * smoothstep(0.02, 0.4, puffHeight);
          if (diffuseColor.a < 0.003) discard;`;

export function puffShader(time: { value: number }): MeshStandardMaterial["onBeforeCompile"] {
  return (shader) => {
    shader.uniforms.puffTime = time;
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
