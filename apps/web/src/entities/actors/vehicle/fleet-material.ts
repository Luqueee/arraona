import { DataTexture, RepeatWrapping, RGBAFormat, LinearFilter, LinearMipmapLinearFilter } from "three";
import { MeshStandardMaterial, NoColorSpace } from "three";
import * as Engine from "@arraona/engine";

const PALETTE_VERTEX_COMMON = `#include <common>
attribute vec4 aSignal;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.HURT_VERTEX.common}`;

const FLEET_FRAGMENT_COMMON = `#include <common>
uniform float uNight;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`;

const PALETTE_COLOR = `// Every face samples one of the eight swatches baked by traffic-real.py.
float swatch = floor( vMapUv.x * 8.0 );
float paint = float( swatch == 1.0 );
diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, paint );
if ( vHurt.z > 0.01 ) {
  float glass = float( swatch == 2.0 );
  vec2 crack = cracked( min( vHurt.z, 0.6 ) );
  float hole = glass * step( 0.99, vHurt.z ) * step( 0.07, crack.y );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.22, 0.22 ), glass * crack.x * smoothstep( 0.05, 0.4, vHurt.z ) * ( 1.0 - hole ) );
}
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.125, 0.12 ), bareMetal() * paint );`;

const PALETTE_EMISSION = `
totalEmissiveRadiance = vec3( 1.0, 0.9, 0.76 ) * float( swatch == 5.0 ) * uNight * 4.5
  + vec3( 1.0, 0.03, 0.01 ) * float( swatch == 3.0 ) * ( uNight * 0.7 + vSignal.x * 2.4 )
  + vec3( 1.0, 0.34, 0.02 ) * float( swatch == 4.0 ) * vSignal.y * 3.0;
totalEmissiveRadiance *= 1.0 - vHurt.z;`;

const BODY_VERTEX_COMMON = `#include <common>
uniform vec4 uPlate;
attribute vec4 aSignal;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.HURT_VERTEX.common}`;

const BODY_UV = `#include <uv_vertex>
if ( uv.x > uPlate.x - 0.0002 && 1.0 - uv.y > uPlate.y - 0.0002 ) {
  vMapUv.x += uPlate.z * mod( aSignal.w, 2.0 );
  vMapUv.y -= uPlate.w * floor( aSignal.w * 0.5 );
}
// Brake, the indicator on this side of the car, and which end this is.
vSignal = vec3( aSignal.x, position.x < 0.0 ? aSignal.y : aSignal.z, position.z );
vSpot = position;
${Engine.HURT_VERTEX.begin}`;

const BODY_FRAGMENT_COMMON = `#include <common>
uniform float uNight;
varying vec3 vSignal;
varying vec3 vSpot;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}`;

const BODY_COLOR = `vec4 kind = texture2D( roughnessMap, vRoughnessMapUv );
// Black trim shares its mask with the paint, whose texels are all but white.
float bare = bareMetal() * smoothstep( 0.3, 0.6, diffuseColor.r );
diffuseColor.rgb *= mix( vec3( 1.0 ), vColor.rgb, kind.r );
float hole = 0.0;
if ( vHurt.z > 0.01 ) {
  // Only the panes are this smooth, dark and not of a lamp.
  float pane = step( 0.5, kind.r ) * ( 1.0 - smoothstep( 0.054, 0.066, kind.g ) );
  vec2 crack = cracked( min( vHurt.z, 0.6 ) );
  // A few splinters stay in the frame.
  hole = pane * step( 0.99, vHurt.z ) * step( 0.07, crack.y );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.22, 0.22 ), pane * crack.x * smoothstep( 0.05, 0.4, vHurt.z ) * ( 1.0 - hole ) );
  diffuseColor.rgb *= 1.0 - 0.75 * max( hole, ( 1.0 - pane ) * ( 1.0 - kind.r ) * vHurt.z );
}
diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.125, 0.12 ), bare * ( 1.0 - hole ) );`;

const BODY_EMISSION = `// The masks are lossy and bleed into each other, hence the thresholds and the split by end.
vec3 lamp = texture2D( emissiveMap, vEmissiveMapUv ).rgb;
float front = step( vSignal.z, 0.0 );
totalEmissiveRadiance = vec3( 1.0, 0.9, 0.76 ) * smoothstep( 0.45, 0.9, lamp.r ) * front * uNight * 4.5
  + vec3( 1.0, 0.03, 0.01 ) * ( 1.0 - front ) * ( smoothstep( 0.25, 0.45, lamp.g ) * uNight * 0.7 + smoothstep( 0.65, 0.92, lamp.g ) * vSignal.x * 2.4 )
  + vec3( 1.0, 0.34, 0.02 ) * smoothstep( 0.45, 0.85, lamp.b ) * vSignal.y * 3.0;
totalEmissiveRadiance *= 1.0 - vHurt.z;`;

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];

export interface FleetUniforms {
  /** 0 by day, 1 at night. */
  uNight: { value: number };
}

/** Dresses a palette-textured car without changing its windows, trim or wheels. */
function dressPaletteBody(source: MeshStandardMaterial, uniforms: FleetUniforms) {
  const material = source.clone();
  material.emissive.setRGB(1, 1, 1);
  material.onBeforeCompile = (shader: Shader) => {
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader.replace("#include <common>", PALETTE_VERTEX_COMMON).replace(
      "#include <uv_vertex>",
      `#include <uv_vertex>
vSignal = vec3( aSignal.x, position.x < 0.0 ? aSignal.y : aSignal.z, position.z );
vSpot = position;
${Engine.HURT_VERTEX.begin}`,
    );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", FLEET_FRAGMENT_COMMON)
      .replace("#include <color_fragment>", PALETTE_COLOR)
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = creased( normal );")
      .replace("#include <emissivemap_fragment>", PALETTE_EMISSION);
  };
  material.customProgramCacheKey = () => "car-fleet-palette";
  return material;
}

/** Paints only the painted texels, lights the lamps by instance and picks one of the twelve number plates. */
export function dressBody(source: MeshStandardMaterial, plate: number[] | undefined, uniforms: FleetUniforms) {
  if (!plate) return dressPaletteBody(source, uniforms);
  const material = source.clone();
  // Lamp masks are data; the loader marks every emissive map as colour.
  if (material.emissiveMap) material.emissiveMap.colorSpace = NoColorSpace;
  for (const map of [material.map, material.normalMap, material.roughnessMap, material.emissiveMap])
    if (map) map.anisotropy = 8;
  material.emissive.setRGB(1, 1, 1);
  const uPlate = { value: plate };
  material.onBeforeCompile = (shader: Shader) => {
    shader.uniforms.uPlate = uPlate;
    shader.uniforms.uNight = uniforms.uNight;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", BODY_VERTEX_COMMON)
      .replace("#include <uv_vertex>", BODY_UV);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", BODY_FRAGMENT_COMMON)
      .replace("#include <color_fragment>", BODY_COLOR)
      .replace(
        "#include <roughnessmap_fragment>",
        "float roughnessFactor = mix( mix( kind.g, 0.55, bare ), 1.0, hole );",
      )
      .replace("#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = creased( normal );")
      .replace("#include <emissivemap_fragment>", BODY_EMISSION);
  };
  material.customProgramCacheKey = () => "car-fleet";
  return material;
}

/** Share pixels across cars, but keep independent GPU texture lifetimes. */
let flakePixels: Uint8Array | undefined;

function makeFlakes(size: number) {
  const data = new Uint8Array(size * size * 4);
  let seed = 1;
  const random = () => {
    seed = (seed * 48271) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 128 + (random() - 0.5) * 150;
    data[i + 1] = 128 + (random() - 0.5) * 150;
    data[i + 2] = 235;
    data[i + 3] = 255;
  }
  return data;
}

/** Normal map of tiny randomly tilted flakes, seen under the clear coat. */
export function flakeTexture() {
  const size = 256;
  flakePixels ??= makeFlakes(size);
  const texture = new DataTexture(flakePixels, size, size, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  // The body's UVs are in metres: one tile covers 14 cm.
  texture.repeat.set(7, 7);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 8;
  texture.needsUpdate = true;
  return texture;
}
