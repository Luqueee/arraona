import { CELL } from "@arraona/shared";
import { TAIL_SPILL, type TailSpill } from "./tail-spill";
import type { DataTexture, IUniform, Material } from "three";
import type { MeshStandardNodeMaterial } from "three/webgpu";
import { litGroundNode } from "./irradiance-webgpu";

// The light map has no source direction; use a broad grazing-angle response for dry asphalt.
const SHEEN = /* glsl */ `
  float grazing = 1.0 - saturate(dot(geometryNormal, geometryViewDir));
  float sheen = grazing * grazing;
  sheen *= sheen;
  reflectedLight.directSpecular += streetNight * lampPool *
    vec3(0.88, 0.51, 0.25) * (0.008 + 0.04 * sheen);`;

interface GroundLights {
  spill: TailSpill;
  map: DataTexture | undefined;
  night: IUniform<number> | undefined;
}

/** Warm-up and distant terrain use the same program, with the local contribution disabled. */
export function litGround(material: Material, asphalt: boolean, { spill, map, night }: GroundLights) {
  if ("isNodeMaterial" in material && material.isNodeMaterial) {
    litGroundNode(material as unknown as MeshStandardNodeMaterial, asphalt, { spill, map, night });
    return;
  }
  const patch = material.onBeforeCompile;
  // One border texel on either side belongs to the neighbouring tile. The centre stays at 0.5.
  const scale = map ? (1 - 2 / map.image.width) / CELL : 0;
  Object.assign(material, { defaultAttributeValues: { lightVisibility: [1, 1] } });
  material.onBeforeCompile = (shader, renderer) => {
    patch.call(material, shader, renderer);
    shader.uniforms.streetLight = { value: map ?? null };
    shader.uniforms.streetScale = { value: scale };
    shader.uniforms.streetNight = night ?? { value: 0 };
    shader.uniforms.rearLamp = spill.rear;
    shader.uniforms.rearAxis = spill.axis;
    shader.vertexShader = /* glsl */ `
      uniform vec4 rearLamp;
      varying vec3 vRear;
      attribute vec2 lightVisibility;
      uniform float streetScale;
      varying vec4 vStreet;
      ${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
      vRear = (modelMatrix * vec4(position, 1.0)).xyz - rearLamp.xyz;
      vStreet = vec4(position.xz * streetScale + 0.5, lightVisibility);`,
    );
    shader.fragmentShader = /* glsl */ `
      uniform vec4 rearLamp;
      uniform vec3 rearAxis;
      varying vec3 vRear;
      uniform sampler2D streetLight;
      uniform float streetNight;
      varying vec4 vStreet;
      ${shader.fragmentShader}`.replace(
      "#include <lights_fragment_end>",
      /* glsl */ `#include <lights_fragment_end>
      if (streetNight > 0.0) {
        ${TAIL_SPILL}
        vec2 sources = texture2D(streetLight, vStreet.xy).rg * vStreet.zw;
        // Concentrate the existing smooth footprint around each lamp, leaving darker gaps.
        float lampPool = sources.r * sources.r * sources.r;
        vec3 localLight = lampPool * vec3(0.88, 0.51, 0.25) + sources.g * vec3(0.44, 0.28, 0.15);
        reflectedLight.indirectDiffuse += streetNight * localLight * BRDF_Lambert(material.diffuseColor);
        ${asphalt ? SHEEN : ""}
      }`,
    );
  };
}
