import { type IUniform, MeshStandardMaterial } from "three";
import { unmoved } from "../chunk-mesh";

const VERTEX_PARS = /* glsl */ `#include <common>
attribute vec4 aColor;
varying vec3 vPaint;
varying vec2 vWall;
varying float vHouse;`;

const VERTEX = /* glsl */ `#include <project_vertex>
vPaint = pow( aColor.rgb, vec3( 2.2 ) );
vWall = uv;
// Windows of two houses side by side do not light up together.
vHouse = dot( aColor.rgb, vec3( 91.0, 57.0, 23.0 ) );`;

const FRAGMENT_PARS = /* glsl */ `#include <common>
uniform float uNight;
varying vec3 vPaint;
varying vec2 vWall;
varying float vHouse;
float farHash( vec2 p ) {
  vec3 q = fract( vec3( p.xyx ) * 0.1031 );
  q += dot( q, q.yzx + 33.33 );
  return fract( ( q.x + q.y ) * q.z );
}
/** Share of a pixel that a band of each cell covers, both from 0 to 1. */
float farBand( float x, float from, float to, float w ) {
  float covered = clamp( ( min( x + 0.5 * w, to ) - max( x - 0.5 * w, from ) ) / w, 0.0, 1.0 );
  return mix( covered, to - from, smoothstep( 0.4, 1.1, w ) );
}`;

/** The rows of windows of the detailed facades as they look from hundreds of metres away. */
const COLOR = /* glsl */ `
diffuseColor.rgb = vPaint;
float farGlass = 0.0;
if ( vWall.y >= 0.0 ) {
  vec2 cell = vec2( vWall.x / 2.9, ( vWall.y - 0.3 ) / 3.2 );
  vec2 w = max( fwidth( cell ), vec2( 1e-4 ) );
  vec2 at = fract( cell );
  farGlass = farBand( at.x, 0.3, 0.7, w.x ) * farBand( at.y, 0.25, 0.8, w.y ) * step( 0.0, cell.y );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.035, 0.037, 0.04 ), farGlass * 0.8 );
  float lit = step( farHash( floor( cell ) + vHouse ), 0.2 );
  lit = mix( lit, 0.2, smoothstep( 0.5, 1.5, max( w.x, w.y ) ) );
  totalEmissiveRadiance += vec3( 1.0, 0.68, 0.36 ) * farGlass * lit * uNight * 0.14;
}`;

/** Buildings of cells that are not loaded: plain volumes with painted windows. */
export function createVolumeMaterial(night: IUniform<number>): MeshStandardMaterial {
  const material = new MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uNight = night;
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace("#include <common>", VERTEX_PARS)
      .replace("#include <project_vertex>", VERTEX);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", FRAGMENT_PARS)
      .replace("#include <map_fragment>", COLOR);
  };
  material.customProgramCacheKey = () => "far-volumes";
  return material;
}
