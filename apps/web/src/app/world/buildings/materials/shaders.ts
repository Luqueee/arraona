import { ShaderChunk } from "three";

import { sunShadowChunk } from "../../render-output";
import { LAYER_SCALE } from "../facade-shader";

/** Moves faces along the sunlight, in the sun's orthographic view: lit ones back, the others a little forward. */
export const SHADOW_STEP = /* glsl */ `
vec3 sunNormal = normalize( mat3( viewMatrix ) * normal );
float texel = 2.0 / ( projectionMatrix[ 0 ][ 0 ] * uShadowMap );
float slope = min( length( sunNormal.xy ) / max( abs( sunNormal.z ), 1e-3 ), 12.0 );
gl_Position.z += projectionMatrix[ 2 ][ 2 ] * ( sunNormal.z > 0.0 ? - 0.02 - 2.5 * texel * slope : 0.05 );
`;

/** The sun loop, with the shadow lookup moved from the wall face to where the ray enters the opening. */
export const SUN_LIGHTS = ShaderChunk.lights_fragment_begin.replace(
  "getSunLightInfo( sunLight, directLight );",
  "getSunLightInfo( sunLight, directLight );\n\t\tdirectLight.color *= facadeSun( directLight.direction );",
);
export const SUN_SHADOW = sunShadowChunk.replace(
  "vSunShadowWorldPosition.xyz +",
  "vSunShadowWorldPosition.xyz + facadeShadowOffset +",
);

export const SOLID_PARS = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uLayerColor;
uniform sampler2DArray uLayerNormal;
uniform sampler2D uSigns;
uniform float uNight;
flat varying vec4 vSolidColor;
varying vec2 vSolidUv;
varying vec3 vSolidPosition;
vec3 solidNormal = vec3( 0.0, 0.0, 1.0 );
${LAYER_SCALE}
`;

export const SOLID_SURFACE = /* glsl */ `
int layer = int( vSolidColor.a );
float solidRough = 0.8;
float solidMetal = 0.0;
diffuseColor.rgb = vSolidColor.rgb;
if ( layer < 9 ) {
	float s = 1.0 / LAYER_SCALE[ layer ];
	vec2 dx = dFdx( vSolidUv ) * s, dy = dFdy( vSolidUv ) * s;
	vec3 tex = textureGrad( uLayerColor, vec3( vSolidUv * s, vSolidColor.a ), dx, dy ).rgb * 2.0;
	vec3 nr = textureGrad( uLayerNormal, vec3( vSolidUv * s, vSolidColor.a ), dx, dy ).rgb;
	vec2 stainUv = vSolidPosition.xz * 0.11 + vSolidPosition.y * 0.05;
	float stain = textureGrad( uLayerColor, vec3( stainUv, 1.0 ), dFdx( stainUv ), dFdy( stainUv ) ).g * 2.0;
	diffuseColor.rgb *= mix( vec3( 1.0 ), tex, layer < 2 ? 0.8 : 1.0 ) * mix( 1.0, stain, layer == 6 ? 0.35 : 0.6 );
	solidNormal = vec3( nr.xy * 2.0 - 1.0, 1.0 );
	solidRough = clamp( nr.b, 0.4, 1.0 );
} else if ( layer == 254 ) {
	diffuseColor.rgb = texture2D( uSigns, vSolidUv * vec2( 1., 16. / 18. ) ).rgb * 0.9;
	totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.05;
	solidRough = 0.45;
} else if ( layer == 253 ) {
	solidRough = 0.55;
	solidMetal = 0.2;
} else if ( layer == 252 ) {
	// Fan grille of an air conditioner; uv spans the front in metres from its centre.
	vec2 c = vSolidUv - vec2( -0.12, 0.0 );
	float r = length( c );
	float w = max( fwidth( r ), 1e-4 );
	float disc = clamp( ( 0.2 - r ) / w + 0.5, 0.0, 1.0 );
	float rings = smoothstep( 0.25, 0.75, abs( fract( r / 0.022 ) - 0.5 ) * 2.0 );
	rings = mix( rings, 0.5, smoothstep( 0.004, 0.014, w ) );
	diffuseColor.rgb *= mix( 1.0, 0.18 + 0.3 * rings, disc );
	solidRough = 0.5;
} else if ( layer == 248 || layer == 249 || layer == 250 ) {
	// Curtain wall: keep the storeys continuous around corners and across cadastral seams.
	vec2 grid = vec2( vSolidUv.x / 1.32, ( vSolidUv.y - 6.0 ) / 3.08 );
	// The Paraires elevation has two staggered strips between the outer bays.
	float u = vSolidUv.x;
	if ( layer == 249 && vSolidUv.y > 32.0 ) {
		grid.y += u < 4.4 || u > 13.2 ? 0.0 : u < 8.8 ? 0.21 : -0.13;
	}
	vec2 width = max( fwidth( grid ), vec2( 0.0001 ) );
	vec2 seam = abs( fract( grid + 0.5 ) - 0.5 );
	vec2 joint = clamp( ( vec2( 0.019, 0.009 ) - seam ) / width + 0.5, 0.0, 1.0 );
	float y = vSolidUv.y;
	float window = smoothstep( 0.24 - width.y, 0.24 + width.y, abs( fract( grid.y ) - 0.5 ) );
	if ( layer == 248 || y > 67.8 || y < 10.0 ) window = 1.0;
	if ( layer == 249 && y > 62.5 ) {
		window = ( u < 4.4 || ( u > 8.8 && u < 13.2 ) ) && y < 66.8 ? 1.0 : 0.13;
	}
	float room = fract( sin( dot( floor( grid ), vec2( 13.31, 78.17 ) ) ) * 4321.0 );
	vec3 glass = vSolidColor.rgb * ( 0.91 + 0.14 * room );
	diffuseColor.rgb = mix( vec3( 0.46, 0.51, 0.56 ), glass, window );
	diffuseColor.rgb *= 1.0 - 0.52 * max( joint.x, joint.y );
	solidMetal = mix( 0.28, 0.64, window );
	solidRough = mix( 0.42, 0.16, window );
	totalEmissiveRadiance += vec3( 0.56, 0.42, 0.26 ) * uNight * window * step( 0.79, room ) * ( 1.0 - joint.x );
} else if ( layer == 251 ) {
	float w = max( fwidth( vSolidUv.x ), 1e-4 ) / 0.22;
	float band = abs( fract( vSolidUv.x / 0.44 ) - 0.5 ) * 2.0;
	float stripe = mix( clamp( ( band - 0.5 ) / w + 0.5, 0.0, 1.0 ), 0.5, smoothstep( 0.6, 1.6, w ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.72, 0.68, 0.58 ), stripe );
	solidRough = 0.95;
}
`;

export const SOLID_NORMAL = /* glsl */ `
if ( layer < 9 ) {
	vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition );
	vec2 st0 = dFdx( vSolidUv ), st1 = dFdy( vSolidUv );
	vec3 q1perp = cross( q1, normal ), q0perp = cross( normal, q0 );
	vec3 T = q1perp * st0.x + q0perp * st1.x;
	vec3 B = q1perp * st0.y + q0perp * st1.y;
	float det = max( dot( T, T ), dot( B, B ) );
	float scale = det == 0.0 ? 0.0 : inversesqrt( det );
	normal = normalize( ( T * solidNormal.x + B * solidNormal.y ) * scale + normal * solidNormal.z );
}
`;
