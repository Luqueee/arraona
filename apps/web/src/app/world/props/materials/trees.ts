import { DoubleSide, MeshDepthMaterial, MeshStandardMaterial } from "three";

import { LEAF_LAYER, type Surfaces } from "../textures";
import {
  FADE_FRAGMENT,
  FRAME_FRAGMENT,
  INSTANCE_VERTEX,
  TRANSMISSION_FRAGMENT,
  type Patch,
  patched,
  type PropUniforms,
} from "./shared";

/** Offsets in metres, turned back into the instance's own space so the shared chunks stay untouched. */
const SWAY = /* glsl */ `
vec3 sway( vec3 p, float flutter, float bend ) {
  mat3 basis = mat3( instanceMatrix );
  vec3 scale2 = vec3( dot( basis[ 0 ], basis[ 0 ] ), dot( basis[ 1 ], basis[ 1 ] ), dot( basis[ 2 ], basis[ 2 ] ) );
  vec2 at = instanceMatrix[ 3 ].xz;
  float phase = iState.y * 6.2832;
  float gust = 0.55 + 0.45 * sin( uTime * 0.37 - at.x * 0.045 + at.y * 0.03 );
  float h = max( p.y, 0.0 ) * sqrt( scale2.y );
  vec3 w = vec3( 0.0 );
  w.xz += vec2( 0.8, 0.6 ) * ( 0.5 + 0.5 * sin( uTime * 1.05 + phase ) ) * h * h * 0.0005 * gust;
  w += vec3( sin( uTime * 1.7 + phase + p.x * 1.3 ), 0.5 * sin( uTime * 2.1 + phase + p.z * 1.7 ), cos( uTime * 1.5 + phase + p.y * 0.9 ) ) * bend * 0.055 * gust;
  w += sin( uTime * vec3( 5.3, 6.1, 4.7 ) + dot( p, vec3( 7.0, 5.0, 9.0 ) ) + vec3( 0.0, 2.1, 4.2 ) ) * flutter * 0.016 * gust;
  return ( w * basis ) / scale2;
}
`;

const TREE_VERTEX: readonly Patch[] = [
  [
    "common",
    /* glsl */ `#include <common>
${INSTANCE_VERTEX}
attribute vec4 _data;
varying float vLamp;
varying vec3 vSurface;
varying float vOcclusion;
varying vec3 vEye;
${SWAY}`,
  ],
  [
    "begin_vertex",
    /* glsl */ `
vec3 transformed = position + sway( position, _data.z / 255.0, _data.w / 255.0 );
vSurface = vec3( uv, _data.x );
vOcclusion = _data.y / 255.0;
vLamp = iState.z * (1.0 - smoothstep(4.0, 16.0, transformed.y * length(instanceMatrix[1].xyz)));
vFade = iState.x;
vTint = iTint;
vEye = ( modelViewMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;`,
  ],
];

/** Coverage shrinks as mip levels blur the cut-out, so the threshold is relaxed with the level in use. */
const TREE_CUTOUT = /* glsl */ `
bool leaf = vSurface.z > ${LEAF_LAYER - 0.5};
vec4 texel = texture( uColor, vec3( vSurface.xy, floor( vSurface.z + 0.5 ) ) );
float coverage = 1.0;
if ( leaf ) {
  vec2 dx = dFdx( vSurface.xy ) * 1024.0, dy = dFdy( vSurface.xy ) * 1024.0;
  float level = max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) );
  float cover = texel.a * ( 1.0 + level * 0.05 );
  coverage = clamp( ( cover - 0.45 ) / max( fwidth( cover ), 0.05 ) + 0.5, 0.0, 1.0 );
  // Cards seen edge-on would show as blades and spikes on the outline.
  vec3 plane = normalize( cross( dFdx( vEye ), dFdy( vEye ) ) );
  coverage *= smoothstep( 0.24, 0.31, abs( dot( plane, isOrthographic ? vec3( 0.0, 0.0, 1.0 ) : normalize( vEye ) ) ) );
  if ( coverage < 0.15 ) discard;
}`;

const TREE_PARS = /* glsl */ `#include <common>
varying float vLamp;
uniform float uNight;
uniform sampler2DArray uColor;
uniform sampler2DArray uNormal;
varying vec3 vSurface;
varying float vOcclusion;
varying vec3 vEye;
${FADE_FRAGMENT}`;

/** Build the near tree surfaces with shared wind and lighting uniforms. */
export function createTreeMaterials(surfaces: Surfaces, shared: PropUniforms) {
  const uniforms = {
    uNight: shared.uNight,
    uTime: shared.uTime,
    uColor: { value: surfaces.color },
    uNormal: { value: surfaces.normal },
  };
  const lit = patched(
    new MeshStandardMaterial({ side: DoubleSide, metalness: 0, alphaToCoverage: true }),
    "props-tree",
    uniforms,
    TREE_VERTEX,
    [
      ["common", TREE_PARS + FRAME_FRAGMENT],
      ["lights_physical_pars_fragment", TRANSMISSION_FRAGMENT],
      [
        "map_fragment",
        /* glsl */ `
crossFade();
${TREE_CUTOUT}
diffuseColor.a = coverage;
diffuseColor.rgb = texel.rgb * vTint * mix( 1.0, vOcclusion, leaf ? 0.85 : 0.5 );
if ( leaf ) {
  if ( ! gl_FrontFacing ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.33 ) ) ), 0.12 ) * 1.07;
  // Dense, shaded foliage transmits less light than the exposed edges of the crown.
  transmitted = diffuseColor.rgb * vec3( 0.52, 0.56, 0.26 ) * mix( 0.65, 1.0, vOcclusion );
}`,
      ],
      ["roughnessmap_fragment", "float roughnessFactor = leaf ? clamp( 0.7 - 0.12 * texel.g, 0.58, 0.7 ) : 0.92;"],
      [
        "lights_fragment_end",
        `#include <lights_fragment_end>
        // Lamps below the crown favor downward-facing leaves; occluded foliage stays shaded.
        float lampFacing = 0.4 + 0.6 * saturate( dot( normal, - normalize( mat3( viewMatrix ) * vec3( 0.0, 1.0, 0.0 ) ) ) );
        float lampDetail = leaf ? lampFacing * mix( 0.55, 1.0, vOcclusion ) : 0.65;
        reflectedLight.indirectDiffuse += uNight * vLamp * vLamp * vLamp * lampDetail * vec3(0.9, 0.52, 0.24) * BRDF_Lambert(material.diffuseColor);`,
      ],
      // Bent normals can face away from the viewer; a full Fresnel edge there would turn leaves grey.
      [
        "lights_physical_fragment",
        `#include <lights_physical_fragment>
if ( leaf ) { material.specularColor *= 0.6; material.specularColorBlended *= 0.6; material.specularF90 = 0.12; }`,
      ],
      [
        "normal_fragment_begin",
        /* glsl */ `
vec3 normal = normalize( vNormal );
vec3 relief = texture( uNormal, vec3( vSurface.xy, floor( vSurface.z + 0.5 ) ) ).xyz * 2.0 - 1.0;
relief.xy *= leaf ? 0.65 : 1.5;
normal = perturb( - vViewPosition, normal, vSurface.xy, relief );
vec3 nonPerturbedNormal = normal;`,
      ],
    ],
  );
  const depth = patched(new MeshDepthMaterial({ side: DoubleSide }), "props-tree-depth", uniforms, TREE_VERTEX, [
    ["common", TREE_PARS],
    ["map_fragment", `crossFade();\n${TREE_CUTOUT}`],
  ]);
  return { lit, depth };
}
