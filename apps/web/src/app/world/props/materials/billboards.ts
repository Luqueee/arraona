import { DoubleSide, MeshDepthMaterial, MeshStandardMaterial } from "three";

import { ATLAS, type Surfaces } from "../textures";
import {
  FADE_FRAGMENT,
  INSTANCE_VERTEX,
  TRANSMISSION_FRAGMENT,
  type Patch,
  patched,
  type PropUniforms,
} from "./shared";

const BILLBOARD_VERTEX: readonly Patch[] = [
  [
    "common",
    /* glsl */ `#include <common>
${INSTANCE_VERTEX}
varying vec2 vAtlas;
varying vec2 vOrigin;
varying float vPlane;`,
  ],
  [
    "begin_vertex",
    /* glsl */ `
vec3 transformed = position;
vPlane = floor( uv.x * 0.5 + 0.01 );
float cell = iState.z + mod( vPlane, 2.0 );
vec2 corner = vec2( uv.x - 2.0 * vPlane, 1.0 - uv.y );
vOrigin = vec2( mod( cell, ${ATLAS.columns}.0 ), floor( cell / ${ATLAS.columns}.0 ) );
vAtlas = ( vOrigin + corner ) / vec2( ${ATLAS.columns}.0, ${ATLAS.rows}.0 );
vFade = iState.x;
vTint = iTint;`,
  ],
];

const BILLBOARD_CUTOUT = /* glsl */ `
vec2 dx = dFdx( vAtlas ) * vec2( 2048.0, 1024.0 ), dy = dFdy( vAtlas ) * vec2( 2048.0, 1024.0 );
float level = max( 0.0, 0.5 * log2( max( dot( dx, dx ), dot( dy, dy ) ) ) );
vec4 texel;
vec2 out2 = vec2( 0.0 );
if ( vPlane > 1.5 ) {
  // Seen from above there is no picture: the side view is swept around the trunk, which gives the crown its true width.
  out2 = vAtlas * vec2( ${ATLAS.columns}.0, ${ATLAS.rows}.0 ) - vOrigin - 0.5;
  float turn = abs( atan( out2.y, out2.x ) ) * RECIPROCAL_PI;
  vec2 swept = vec2( 0.5 + min( length( out2 ), 0.49 ) * ( out2.y > 0.0 ? 1.0 : - 1.0 ), 0.2 + 0.3 * abs( fract( turn * 2.0 ) * 2.0 - 1.0 ) );
  texel = textureLod( uColor, vec3( ( vOrigin + swept ) / vec2( ${ATLAS.columns}.0, ${ATLAS.rows}.0 ), 0.0 ), level );
} else {
  texel = texture( uColor, vec3( vAtlas, 0.0 ) );
}
if ( texel.a * ( 1.0 + level * 0.25 ) < 0.4 ) discard;`;

const BILLBOARD_PARS = /* glsl */ `#include <common>
uniform sampler2DArray uColor;
uniform sampler2DArray uNormal;
varying vec2 vAtlas;
varying vec2 vOrigin;
varying float vPlane;
${FADE_FRAGMENT}`;

/** Crossed cards for distant trees. The atlas is an array texture with a single layer. */
export function createBillboardMaterials(surfaces: Surfaces, shared: PropUniforms) {
  const uniforms = { uTime: shared.uTime, uColor: { value: surfaces.color }, uNormal: { value: surfaces.normal } };
  const lit = patched(
    new MeshStandardMaterial({ side: DoubleSide, metalness: 0, roughness: 0.75 }),
    "props-billboard",
    uniforms,
    [
      BILLBOARD_VERTEX[0]!,
      [
        "begin_vertex",
        /* glsl */ `${BILLBOARD_VERTEX[1]![1]}
mat3 toView = mat3( viewMatrix * modelMatrix * instanceMatrix );
vRight = normalize( toView * ( vPlane == 1.0 ? vec3( 0.0, 0.0, - 1.0 ) : vec3( 1.0, 0.0, 0.0 ) ) );
vUp = normalize( vPlane > 1.5 ? - toView[ 2 ] : toView[ 1 ] );`,
      ],
      ["uv_pars_vertex", "#include <uv_pars_vertex>\nvarying vec3 vRight;\nvarying vec3 vUp;"],
    ],
    [
      ["common", BILLBOARD_PARS + "varying vec3 vRight;\nvarying vec3 vUp;\n"],
      ["lights_physical_pars_fragment", TRANSMISSION_FRAGMENT],
      [
        "map_fragment",
        /* glsl */ `
crossFade();
${BILLBOARD_CUTOUT}
vec3 facing = normalize( cross( vRight, vUp ) );
float side = dot( facing, normalize( vViewPosition ) );
// A card seen edge-on would show as a line; the others cover for it. The level one is for views from high above.
bool level1 = vPlane > 1.5;
if ( ditherNoise() >= ( level1 ? smoothstep( 0.35, 0.7, abs( side ) ) : smoothstep( 0.12, 0.5, abs( side ) ) ) ) discard;
diffuseColor.rgb = texel.rgb * vTint;
transmitted = diffuseColor.rgb * vec3( 0.5, 0.52, 0.25 );`,
      ],
      [
        "normal_fragment_begin",
        /* glsl */ `
vec3 stored = level1 ? normalize( vec3( out2.x * 2.0, - out2.y * 2.0, 0.8 ) ) : texture( uNormal, vec3( vAtlas, 0.0 ) ).xyz * 2.0 - 1.0;
vec3 normal = normalize( vRight * stored.x + vUp * stored.y + facing * stored.z * sign( side ) );
vec3 nonPerturbedNormal = normal;`,
      ],
    ],
  );
  const depth = patched(
    new MeshDepthMaterial({ side: DoubleSide }),
    "props-billboard-depth",
    uniforms,
    BILLBOARD_VERTEX,
    [
      ["common", BILLBOARD_PARS],
      ["map_fragment", `crossFade();\n${BILLBOARD_CUTOUT}`],
    ],
  );
  return { lit, depth };
}
