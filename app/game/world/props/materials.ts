import {
  Color,
  DoubleSide,
  MeshDepthMaterial,
  MeshStandardMaterial,
  type IUniform,
  type Material,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { ATLAS, FABRIC_LAYER, LEAF_LAYER, PRINT_LAYER, SHRUB_LAYER, type Surfaces } from "./textures";

/** Shared by every prop material; Props writes the values once per frame. */
export interface PropUniforms {
  [name: string]: IUniform<number>;
  uTime: IUniform<number>;
  /** 0 by day, 1 when street lamps are on. */
  uNight: IUniform<number>;
}

export type Patch = readonly [chunk: string, code: string];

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

const FRAME_FRAGMENT = /* glsl */ `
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
const TRANSMISSION_FRAGMENT = /* glsl */ `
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
uniform sampler2DArray uColor;
uniform sampler2DArray uNormal;
varying vec3 vSurface;
varying float vOcclusion;
varying vec3 vEye;
${FADE_FRAGMENT}`;

export function createTreeMaterials(surfaces: Surfaces, shared: PropUniforms) {
  const uniforms = { uTime: shared.uTime, uColor: { value: surfaces.color }, uNormal: { value: surfaces.normal } };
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

const FURNITURE_CUTOUT = /* glsl */ `
float layer = floor( vSurface.z + 0.5 );
vec4 texel = texture( uColor, vec3( vSurface.xy, layer ) );
bool shrub = layer == ${SHRUB_LAYER}.0;
if ( shrub && texel.a < 0.42 ) discard;`;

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
    [
      "map_fragment",
      /* glsl */ `
crossFade();
${FURNITURE_CUTOUT}
vec3 paint = mix( pow( vPaint.rgb, vec3( 2.2 ) ), vTint, vPaint.a );
diffuseColor.rgb = texel.rgb * paint;
if ( shrub ) {
  // Darker leaves inside the bush receive less transmitted light.
  transmitted = diffuseColor.rgb * vec3( 0.52, 0.56, 0.26 ) * mix( 0.7, 1.0, texel.g );
}
if ( layer == ${FABRIC_LAYER}.0 ) transmitted = diffuseColor.rgb * vPaint.a * 0.8;`,
    ],
    // The detail texture darkens dirt and wear; those spots are also less smooth.
    [
      "roughnessmap_fragment",
      "float roughnessFactor = clamp( vResponse.x + ( 0.75 - texel.g ) * 0.35, shrub ? 0.7 : 0.05, 1.0 );",
    ],
    ["metalnessmap_fragment", "float metalnessFactor = vResponse.y;"],
    [
      "normal_fragment_begin",
      /* glsl */ `
vec3 normal = normalize( vNormal );
if ( ! shrub && ! gl_FrontFacing ) normal = - normal;
vec3 relief = texture( uNormal, vec3( vSurface.xy, layer ) ).xyz * 2.0 - 1.0;
normal = perturb( - vViewPosition, normal, vSurface.xy, relief );
vec3 nonPerturbedNormal = normal;`,
    ],
    [
      "emissivemap_fragment",
      /* glsl */ `
if ( vGlow.x > 0.5 ) {
  // Exposure opens up after dark; undimmed, a red lamp would burn out to white.
  float lamp = vGlow.y * mix( 1.0, 0.13, uNight );
  if ( vGlow.x < 1.5 ) totalEmissiveRadiance += vec3( 1.0, 0.72, 0.42 ) * 9.0 * uNight;
  else if ( vGlow.x < 2.5 ) totalEmissiveRadiance += vec3( 1.0, 0.03, 0.012 ) * 3.6 * lamp;
  else if ( vGlow.x < 3.5 ) totalEmissiveRadiance += vec3( 1.0, 0.33, 0.015 ) * 3.6 * lamp;
  else if ( vGlow.x < 4.5 ) totalEmissiveRadiance += vec3( 0.03, 0.9, 0.42 ) * 3.0 * lamp;
  else if ( vGlow.x > 6.5 ) totalEmissiveRadiance += vec3( 0.03, 0.9, 0.42 ) * 2.4 * lamp;
  else if ( vGlow.x > 5.5 ) totalEmissiveRadiance += vec3( 1.0, 0.04, 0.015 ) * 2.4 * lamp;
  else if ( layer == ${PRINT_LAYER}.0 ) totalEmissiveRadiance += texel.rgb * 0.45 * uNight;
}`,
    ],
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

export function createGlassMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: new Color(0.61, 0.77, 0.74),
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: DoubleSide,
  });
  // Frosted canopy and clear vertical panes share the same breakable instance.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "varying float vRoof;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvRoof = step(2.25, position.y);",
      );
    shader.fragmentShader =
      "varying float vRoof;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
       diffuseColor = mix(diffuseColor, vec4(.66, .86, .77, .68), vRoof);`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor += .34 * vRoof;",
        );
  };
  return material;
}
