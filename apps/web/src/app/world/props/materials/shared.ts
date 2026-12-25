import { type IUniform, type Material, type WebGLProgramParametersWithUniforms } from "three";

/** Shared by every prop material; Props writes the values once per frame. */
export interface PropUniforms {
  [name: string]: IUniform<number>;
  uTime: IUniform<number>;
  /** 0 by day, 1 when street lamps are on. */
  uNight: IUniform<number>;
}

export type Patch = readonly [chunk: string, code: string];

/** Apply shader patches at compile time and distinguish variants in the program cache. */
export function patched<T extends Material>(
  material: T,
  key: string,
  uniforms: Record<string, IUniform>,
  vertex: readonly Patch[],
  fragment: readonly Patch[],
): T {
  const apply = (source: string, patches: readonly Patch[]) =>
    patches.reduce((text, [chunk, code]) => text.replace(`#include <${chunk}>`, code), source);
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = apply(shader.vertexShader, vertex);
    shader.fragmentShader = apply(shader.fragmentShader, fragment);
  };
  material.customProgramCacheKey = () => key;
  return material;
}

/**
 * iState = (fade, phase, variant). fade above zero keeps that share of a dither pattern, below zero keeps the
 * complement, so two levels of detail cross-fade without gaps or double coverage.
 */
export const INSTANCE_VERTEX = /* glsl */ `
attribute vec3 iState;
attribute vec3 iTint;
uniform float uTime;
varying float vFade;
varying vec3 vTint;
`;

export const FADE_FRAGMENT = /* glsl */ `
varying float vFade;
varying vec3 vTint;
float ditherNoise() {
  return fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
}
void crossFade() {
  if ( vFade >= 1.0 ) return;
  float n = ditherNoise();
  if ( vFade >= 0.0 ? n >= vFade : n < - vFade ) discard;
}
`;

export const FRAME_FRAGMENT = /* glsl */ `
vec3 perturb( vec3 eye, vec3 n, vec2 uv, vec3 m ) {
  vec3 q0 = dFdx( eye ), q1 = dFdy( eye );
  vec2 s0 = dFdx( uv ), s1 = dFdy( uv );
  vec3 a = cross( q1, n ), b = cross( n, q0 );
  vec3 t = a * s0.x + b * s1.x;
  vec3 v = a * s0.y + b * s1.y;
  float d = max( dot( t, t ), dot( v, v ) );
  // Images are stored top row first, so v grows downwards while green points up.
  return d == 0.0 ? n : normalize( ( t * m.x - v * m.y ) * inversesqrt( d ) + n * m.z );
}
`;

/** Light through thin surfaces: a broad glow on the shaded side and a tighter one towards the sun. */
export const TRANSMISSION_FRAGMENT = /* glsl */ `
#include <lights_physical_pars_fragment>
vec3 transmitted = vec3( 0.0 );
void RE_Direct_Thin( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float back = saturate( 0.35 - 0.65 * dot( geometryNormal, directLight.direction ) );
  float through = pow( saturate( - dot( geometryViewDir, directLight.direction ) ), 4.0 );
  reflectedLight.directDiffuse += directLight.color * transmitted * ( back + 0.6 * through ) * RECIPROCAL_PI;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Thin
`;
