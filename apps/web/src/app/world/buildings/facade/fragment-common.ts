export const FRAGMENT_HEADER = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uLayerColor;
uniform sampler2DArray uLayerNormal;
uniform float uNight;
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
`;

export const FRAGMENT_COMMON = /* glsl */ `

// Result of the facade evaluation, in wall space: x along the wall, y up, z out.
vec3 fAlbedo;
vec3 fNormal;
float fRough;
float fMetal;
float fAo, fGlass, fLampSeed;
vec3 fEmit;
// Where the ray ended, relative to the opening, and how deep behind the wall face.
vec3 fHit;
// 1 inside an opening, 0 on the wall face.
float fInside;
vec2 fEntry;
vec2 fPixel;
// 0 close by, 1 where openings and walls switch to their cheap versions.
float fLod;
vec3 facadeShadowOffset = vec3( 0.0 );

float hash11( float p ) { p = fract( p * 0.1031 ); p *= p + 33.33; p *= p + p; return fract( p ); }
float hash31( vec3 p ) { p = fract( p * 0.1031 ); p += dot( p, p.zyx + 31.32 ); return fract( ( p.x + p.y ) * p.z ); }

// Box-filtered stripe of half width h centred on c.
float stripe( float x, float c, float h, float w ) {
	return clamp( ( h - abs( x - c ) ) / w + 0.5, 0.0, 1.0 ) * min( 1.0, 2.0 * h / w );
}
// Box-filtered periodic groove: fraction of the pixel covered by grooves of the given width.
float groove( float x, float period, float width, float w ) {
	float a = x / period;
	float f = w / period;
	float d = abs( fract( a ) - 0.5 );
	float g = clamp( ( 0.5 * width / period - ( 0.5 - d ) ) / max( f, 1e-4 ) + 0.5, 0.0, 1.0 );
	return mix( g, width / period, smoothstep( 0.35, 1.0, f ) );
}
float archTop( float x ) {
	float r = clamp( x / ( 0.5 * vCell.z ), -1.0, 1.0 );
	return vCell.w - vOpen.z * ( 1.0 - sqrt( 1.0 - r * r ) );
}
float openingAt( vec2 p, vec2 soft ) {
	float x = clamp( ( 0.5 * vCell.z - abs( p.x ) ) / soft.x + 0.5, 0.0, 1.0 );
	float y = clamp( min( p.y, archTop( p.x ) - p.y ) / soft.y + 0.5, 0.0, 1.0 );
	return x * y;
}
vec3 layerColor( float layer, vec2 m, vec2 dx, vec2 dy ) {
	float s = 1.0 / LAYER_SCALE[ int( layer ) ];
	return textureGrad( uLayerColor, vec3( m * s, layer ), dx * s, dy * s ).rgb * 2.0;
}
vec3 layerNormal( float layer, vec2 m, vec2 dx, vec2 dy ) {
	float s = 1.0 / LAYER_SCALE[ int( layer ) ];
	return textureGrad( uLayerNormal, vec3( m * s, layer ), dx * s, dy * s ).rgb;
}

`;
