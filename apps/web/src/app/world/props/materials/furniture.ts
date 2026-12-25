import { DoubleSide, MeshDepthMaterial, MeshStandardMaterial } from "three";

import { FURNITURE_CUTOUT, FURNITURE_FRAGMENT } from "../furniture-fragment";
import { PRINT_LAYER, type Surfaces } from "../textures";
import {
  FADE_FRAGMENT,
  FRAME_FRAGMENT,
  INSTANCE_VERTEX,
  TRANSMISSION_FRAGMENT,
  type Patch,
  patched,
  type PropUniforms,
} from "./shared";

/** _kind = (layer, glow code, only-in-variant + 1); parts of other variants collapse to nothing. */
const FURNITURE_VERTEX: readonly Patch[] = [
  [
    "common",
    /* glsl */ `#include <common>
${INSTANCE_VERTEX}
attribute vec4 _tint;
attribute vec4 _kind;
attribute vec4 _surf;
varying vec3 vSurface;
varying vec4 vPaint;
varying vec3 vResponse;
varying vec2 vGlow;`,
  ],
  [
    "begin_vertex",
    /* glsl */ `
vec3 transformed = position;
if ( _kind.z > 0.5 && abs( _kind.z - 1.0 - iState.z ) > 0.5 ) transformed = vec3( 0.0 );
vSurface = vec3( uv, _kind.x );
// Right half of the paper layer: four columns of 42 stop plates, one per OSM reference.
if ( _kind.x == ${PRINT_LAYER}.0 && uv.x > 0.5 ) {
  vSurface.xy += vec2( mod( iState.z, 4.0 ) / 8.0, floor( iState.z / 4.0 ) / 42.0 );
}
vPaint = _tint;
vResponse = _surf.xyz;
// On signals iState.y holds the glow code of the vehicle lamp that is on: 2 red, 3 amber, 4 green. Below zero it is dead.
// Pedestrians get their lamp (6 wait, 7 walk) from whether cars are stopped.
float walk = iState.y < 2.5 ? 7.0 : 6.0;
float lit = abs( _kind.y - iState.y ) < 0.5 || abs( _kind.y - walk ) < 0.5 ? 1.0 : 0.0;
vGlow = iState.y < 0.0 ? vec2( 0.0 ) : vec2( _kind.y, lit );
vFade = iState.x;
vTint = iTint;`,
  ],
];

const FURNITURE_PARS = /* glsl */ `#include <common>
uniform sampler2DArray uColor;
uniform sampler2DArray uNormal;
uniform float uNight;
varying vec3 vSurface;
varying vec4 vPaint;
varying vec3 vResponse;
varying vec2 vGlow;
${FADE_FRAGMENT}`;

/** Bind street furniture textures and the shared night factor. */
export function createFurnitureMaterials(surfaces: Surfaces, shared: PropUniforms) {
  const uniforms = {
    uTime: shared.uTime,
    uNight: shared.uNight,
    uColor: { value: surfaces.color },
    uNormal: { value: surfaces.normal },
  };
  const lit = patched(new MeshStandardMaterial({ side: DoubleSide }), "props-furniture", uniforms, FURNITURE_VERTEX, [
    ["common", FURNITURE_PARS + FRAME_FRAGMENT],
    ["lights_physical_pars_fragment", TRANSMISSION_FRAGMENT],
    ...FURNITURE_FRAGMENT,
  ]);
  const depth = patched(
    new MeshDepthMaterial({ side: DoubleSide }),
    "props-furniture-depth",
    uniforms,
    FURNITURE_VERTEX,
    [
      ["common", FURNITURE_PARS],
      ["map_fragment", `crossFade();\n${FURNITURE_CUTOUT}`],
    ],
  );
  return { lit, depth };
}
