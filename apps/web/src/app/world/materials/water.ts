import {
  AddEquation,
  CustomBlending,
  type IUniform,
  type Material,
  MeshStandardMaterial,
  OneFactor,
  OneMinusSrcAlphaFactor,
} from "three";
import { runtime } from "@arraona/shared";
import { unmoved } from "../chunk-mesh";
import { createWaterNodeMaterial } from "./water-webgpu";

const PARS = /* glsl */ `#include <common>
uniform float uTime;
varying vec2 vPlace;
varying vec2 vWater;

/** Slope of small waves that run in many directions, without those too small to be seen from here. */
vec2 waterSlope( vec2 p ) {
  float pixel = max( length( fwidth( p ) ), 1e-4 );
  vec2 slope = vec2( 0.0 );
  vec2 along = vec2( 0.921061, 0.389418 );
  float size = 3.7;
  // Bends the crests, so that no straight line runs across the pool.
  p += 0.35 * sin( p.yx * vec2( 0.61, 0.53 ) + uTime * vec2( 0.31, 0.27 ) );
  for ( int i = 0; i < 9; i++ ) {
    float k = 6.2832 / size;
    float phase = dot( p, along ) * k + uTime * sqrt( 9.8 * k ) * 0.55;
    slope += along * cos( phase ) * 0.02 * ( 1.0 - smoothstep( 0.2, 0.6, pixel / size ) );
    along = mat2( -0.737394, 0.675463, -0.675463, -0.737394 ) * along;
    size *= 0.71;
  }
  return slope;
}`;

const COLOR = /* glsl */ `
float murky = vWater.y;
// Light that comes back from the water itself, and how much of the bed it hides.
diffuseColor.rgb = mix( vec3( 0.10, 0.36, 0.42 ), vec3( 0.075, 0.08, 0.042 ), murky );
float cover = 1.0 - exp( -vWater.x * mix( 0.42, 4.5, murky ) );`;

const NORMAL = /* glsl */ `#include <normal_fragment_maps>
vec2 slope = waterSlope( vPlace );
vec3 up = normalize( vec3( -slope.x, 1.0, slope.y ) );
normal = normalize( ( viewMatrix * vec4( up, 0.0 ) ).xyz );`;

/** What the surface mirrors is added in full; the bed shows through the rest. */
const OPAQUE = /* glsl */ `
float facing = clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 );
float mirror = 0.02 + 0.98 * pow( 1.0 - facing, 5.0 );
diffuseColor.a = mix( cover, 1.0, mirror );
outgoingLight = totalDiffuse * cover + totalSpecular;
#include <opaque_fragment>`;

const FOG = /* glsl */ `
#ifdef USE_FOG
  float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  gl_FragColor = mix( gl_FragColor, vec4( fogColor, 1.0 ), fogFactor );
#endif`;

export function createWaterMaterial(time: IUniform<number>, webgpu = runtime.webgpu): Material {
  if (webgpu) return createWaterNodeMaterial(time);
  const material = new MeshStandardMaterial({
    roughness: 0.06,
    metalness: 0,
    // It lets the bed through all the same. Among the transparent things it would come after the railings.
    transparent: false,
    depthWrite: false,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = time;
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 data;\nvarying vec2 vPlace;\nvarying vec2 vWater;",
      )
      .replace("#include <beginnormal_vertex>", "vec3 objectNormal = vec3( 0.0, 1.0, 0.0 );")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvPlace = uv;\nvWater = data;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", PARS)
      .replace("#include <map_fragment>", COLOR)
      .replace("#include <normal_fragment_maps>", NORMAL)
      .replace("#include <opaque_fragment>", OPAQUE)
      .replace("#include <fog_fragment>", FOG);
  };
  material.customProgramCacheKey = () => "water";
  return material;
}
