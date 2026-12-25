import { FACADE_EVALUATION, OPENING_FAR } from "./facade/evaluation";
import { FRAGMENT_COMMON, FRAGMENT_HEADER } from "./facade/fragment-common";
import { INTERIOR_LIGHTING } from "./facade/interior-lighting";
import { OPENING_SURFACE } from "./facade/opening-surface";
import { SHUTTER_SURFACE } from "./facade/shutter-surface";
import { SUN_LIGHTING } from "./facade/sun-lighting";
import { WALL_SURFACE } from "./facade/wall-surface";

/** Metres covered by one repeat of each texture layer. */
export const LAYER_SCALE = /* glsl */ `
const float LAYER_SCALE[9] = float[9](2.4, 2.2, 1.3, 0.8, 3.0, 2.4, 3.6, 2.9, 1.12);
`;

export const FACADE_VERTEX_PARS = /* glsl */ `
attribute vec4 aCell;
attribute vec4 aOpen;
attribute vec4 aMisc;
attribute vec4 aWall;
attribute vec4 aTrim;
attribute vec4 aFrame;
attribute vec4 aShutter;
flat varying vec4 vCell;
flat varying vec4 vOpen;
flat varying vec4 vMisc;
flat varying vec4 vWall;
flat varying vec4 vTrim;
flat varying vec4 vFrame;
flat varying vec4 vShutter;
flat varying vec3 vWallNormal;
varying vec2 vPanelUv;
varying vec3 vFacadePosition;
vec3 facadeLinear( vec3 c ) { return pow( c, vec3( 2.2 ) ); }
`;

export const FACADE_VERTEX = /* glsl */ `
vCell = aCell * 0.001;
vOpen = vec4( aOpen.xyz * 0.001, aOpen.w );
vMisc = vec4( aMisc.xyz * 0.01 - 300.0, aMisc.w );
vWall = vec4( facadeLinear( aWall.rgb ), floor( aWall.a * 255.0 + 0.5 ) );
vTrim = vec4( facadeLinear( aTrim.rgb ), aTrim.a * 0.51 );
vFrame = vec4( facadeLinear( aFrame.rgb ), aFrame.a );
vShutter = vec4( facadeLinear( aShutter.rgb ), floor( aShutter.a * 255.0 + 0.5 ) );
vWallNormal = normalize( mat3( modelMatrix ) * normal );
vPanelUv = uv;
vFacadePosition = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
`;

export const FACADE_FRAGMENT_PARS =
  FRAGMENT_HEADER +
  LAYER_SCALE +
  FRAGMENT_COMMON +
  WALL_SURFACE +
  SHUTTER_SURFACE +
  INTERIOR_LIGHTING +
  OPENING_SURFACE +
  OPENING_FAR +
  FACADE_EVALUATION +
  SUN_LIGHTING;

export { FACADE_REFLECTION } from "./facade/sun-lighting";
