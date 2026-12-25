import { type DataTexture, type Matrix4, MeshPhysicalMaterial, type MeshStandardMaterial, type Texture } from "three";

import * as Engine from "@arraona/engine";

/** Moving parts share the body draws. Each vertex stores a control index and a weight. */
export const CONTROLS = [
  "gear_lever",
  "gear_boot",
  "pedal_clutch",
  "pedal_brake",
  "pedal_throttle",
  "LIGHT_L",
  "LIGHT_R",
] as const;

export const CONTROL_NORMAL = `#include <beginnormal_vertex>
mat4 control = uMove[ max( int( aPart.y + 0.5 ) - 1, 0 ) ];
if ( aPart.y > 0.5 ) objectNormal = normalize( mix( objectNormal, mat3( control ) * objectNormal, aPart.z / 255.0 ) );`;
export const CONTROL_POSITION = `#include <begin_vertex>
if ( aPart.y > 0.5 ) transformed = mix( transformed, ( control * vec4( transformed, 1.0 ) ).xyz, aPart.z / 255.0 );`;

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];

/** Light that reaches a point the sky does not, bounced off everything around it. */
export const BOUNCE = 0.6;

/** Lift the environment on baked paint without brightening direct sunlight or exposed metal. */
const STREET = `vec3 mirrored = inverseTransformDirection( reflect( - geometryViewDir, geometryClearcoatNormal ), viewMatrix );
#ifdef USE_MAP
  // Keep the horizon crisp on curved panels and temper the already bright grazing reflections.
  float facing = saturate( dot( geometryViewDir, geometryClearcoatNormal ) );
  float sky = smoothstep( -0.08, 0.35, mirrored.y );
  clearcoatSpecularIndirect *= mix( 1.0, mix( 1.7, 2.8, sky ), smoothstep( 0.05, 0.55, facing ) );
#else
  clearcoatSpecularIndirect *= mix( 0.3, 1.0, smoothstep( 0.1, 0.6, mirrored.y ) );
#endif`;

/** aSky is the share of sky each point sees: it dims ambient light, never sunlight. */
export const shelter = (open: string) => `float open = ${open};
reflectedLight.indirectDiffuse *= open;
reflectedLight.indirectSpecular *= open;
#ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= smoothstep( 0.05, 0.6, open );
#endif`;
export const OUTSIDE = `mix( ${BOUNCE.toFixed(2)}, 1.0, vSky )`;

/** Bind clear-coat flakes and moving panels to the painted body. */
export function createPaint(
  flakes: DataTexture,
  moves: { value: Matrix4[] },
  model: string,
  panels: { mesh: { material: MeshStandardMaterial } }[],
) {
  const map: Texture | null = model.endsWith(".kn5") ? (panels[0]?.mesh.material.map ?? null) : null;
  const paint = new MeshPhysicalMaterial({
    map,
    metalness: map ? 0.28 : 0.65,
    roughness: map ? 0.19 : 0.22,
    clearcoat: 1,
    clearcoatRoughness: map ? 0.04 : 0.075,
    normalMap: flakes,
  });
  if (map) flakes.repeat.set(90, 90);
  paint.normalScale.setScalar(map ? 0.025 : 0.1);
  paint.onBeforeCompile = (shader: Shader) => {
    shader.uniforms.uMove = moves;
    shadePanels(shader);
  };
  paint.customProgramCacheKey = () => "car-paint";
  return paint;
}

/** Apply the panel transforms and damage shading in the paint shader. */
function shadePanels(shader: Shader) {
  shader.vertexShader = shader.vertexShader
    .replace("#include <beginnormal_vertex>", CONTROL_NORMAL)
    .replace(
      "#include <common>",
      `#include <common>
attribute float aSky;
attribute vec4 aPart;
uniform mat4 uMove[ ${CONTROLS.length} ];
varying float vSky;
varying vec3 vSpot;
${Engine.HURT_VERTEX.common}`,
    )
    .replace(
      "#include <begin_vertex>",
      `${CONTROL_POSITION}
vSky = aSky;
vSpot = position;
${Engine.HURT_VERTEX.begin}`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      "#include <common>",
      `#include <common>
varying float vSky;
varying vec3 vSpot;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`,
    )
    .replace(
      "#include <color_fragment>",
      `float bare = bareMetal();
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.125, 0.12 ), bare );`,
    )
    .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix( roughness, 0.55, bare );")
    .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = creased( normal );")
    .replace("#include <clearcoat_normal_fragment_begin>", "vec3 clearcoatNormal = creased( nonPerturbedNormal );")
    .replace(
      "#include <lights_physical_fragment>",
      "#include <lights_physical_fragment>\nmaterial.clearcoat *= 1.0 - bare;",
    )
    .replace("#include <aomap_fragment>", `${shelter(OUTSIDE)}\n${STREET}`);
}
