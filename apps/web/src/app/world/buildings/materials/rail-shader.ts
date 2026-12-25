export const RAIL_VERTEX_PARS = /* glsl */ `
attribute vec4 aRail;
attribute vec4 aColor;
flat varying vec4 vRail;
flat varying vec4 vRailColor;
varying vec2 vRailUv;
`;

export const RAIL_VERTEX = /* glsl */ `
vRail = vec4( aRail.xy * 0.001, aRail.zw );
vRailColor = vec4( pow( aColor.rgb, vec3( 2.2 ) ), aColor.a );
vRailUv = uv;
`;

export const RAIL_FRAGMENT_PARS = /* glsl */ `
flat varying vec4 vRail;
flat varying vec4 vRailColor;
varying vec2 vRailUv;
// Rounded shading direction across a bar, -1 to 1.
float railTurn = 0.0;

float railBand( float x, float c, float h, float w ) {
	return clamp( ( h - abs( x - c ) ) / w + 0.5, 0.0, 1.0 ) * min( 1.0, 2.0 * h / w );
}
float railRing( vec2 p, float r, float h, float w ) {
	return railBand( length( p ), r, h, w );
}
// Bars repeated every pitch, x measured from the nearest one; settles on their share once they merge.
float railBars( float x, float h, float pitch, float w ) {
	return mix( railBand( x, 0.0, h, w ), 2.0 * h / pitch, smoothstep( 0.4, 1.0, w / pitch ) );
}

float railCoverage() {
	vec2 p = vRailUv;
	vec2 size = vRail.xy;
	vec2 w = max( vec2( length( vec2( dFdx( p.x ), dFdy( p.x ) ) ), length( vec2( dFdx( p.y ), dFdy( p.y ) ) ) ), vec2( 1e-4 ) );
	float wm = max( w.x, w.y );
	int style = int( vRail.z + 0.5 );

	if ( style == 4 ) {
		// Yagi aerial: mast, boom and shortening elements.
		float x = p.x - 0.5 * size.x;
		float a = railBand( x, 0.0, 0.018, w.x );
		float top = size.y - 0.35;
		a = max( a, railBand( p.y, top, 0.012, w.y ) );
		float inBoom = step( top - 0.24, p.y ) * step( p.y, top + 0.24 );
		float span = 0.24 * ( 1.0 - 0.45 * p.x / size.x );
		a = max( a, railBand( fract( p.x / 0.16 ) * 0.16, 0.08, 0.006, w.x ) * inBoom * step( abs( p.y - top ), span ) );
		a = max( a, railBand( p.y, top - 0.75, 0.01, w.y ) * step( abs( x ), 0.35 ) );
		return a;
	}

	if ( p.y > size.y + w.y ) return 0.0;
	float handrail = railBand( p.y, size.y - 0.022, 0.022, w.y );
	if ( style == 3 ) {
		float post = railBand( fract( p.x / 1.2 ) * 1.2, 0.0, 0.02, w.x );
		return max( max( handrail, post ), 0.34 * clamp( ( size.y - p.y ) / w.y + 0.5, 0.0, 1.0 ) );
	}
	float foot = railBand( p.y, 0.07, 0.01, w.y );
	if ( style == 2 ) {
		float gap = ( size.y - 0.1 ) / 6.0;
		float line = railBars( fract( p.y / gap ) * gap - 0.5 * gap, 0.009, gap, w.y ) * step( p.y, size.y );
		float post = railBand( fract( p.x / 1.1 + 0.5 ) * 1.1, 0.55, 0.018, w.x );
		return max( max( handrail, line ), post );
	}
	if ( style == 5 ) {
		// Turned stone balusters.
		float pitch = size.x / max( 1.0, floor( size.x / 0.24 + 0.5 ) );
		float x = fract( p.x / pitch ) * pitch - 0.5 * pitch;
		float t = p.y / size.y;
		float belly = 0.035 + 0.05 * exp( -pow( ( t - 0.32 ) * 5.5, 2.0 ) ) + 0.03 * step( 0.86, t ) + 0.03 * step( t, 0.1 );
		railTurn = clamp( x / belly, -1.0, 1.0 );
		return max( railBars( x, belly, pitch, w.x ) * step( p.y, size.y ), railBand( p.y, size.y - 0.06, 0.06, w.y ) );
	}

	float pitch = size.x / max( 1.0, floor( size.x / 0.115 + 0.5 ) );
	float x = fract( p.x / pitch ) * pitch - 0.5 * pitch;
	railTurn = clamp( x / 0.008, -1.0, 1.0 ) * ( 1.0 - smoothstep( 0.004, 0.012, w.x ) );
	float bars = railBars( x, 0.0075, pitch, w.x ) * step( 0.02, p.y ) * step( p.y, size.y );
	float a = max( max( handrail, foot ), bars );
	float plain = a;
	float ornament = 1.0 - smoothstep( 0.012, 0.03, wm );
	if ( style == 1 && ornament > 0.0 ) {
		a = max( a, railBand( p.y, size.y - 0.17, 0.008, w.y ) );
		a = max( a, railBand( p.y, 0.26, 0.008, w.y ) );
		a = max( a, railRing( vec2( x, p.y - size.y + 0.107 ), 0.045, 0.006, wm ) );
		float wide = pitch * 2.0;
		vec2 c = vec2( fract( p.x / wide ) * wide - pitch, p.y - 0.165 );
		a = max( a, railRing( c, 0.078, 0.006, wm ) );
		a = max( a, railRing( vec2( abs( c.x ) - 0.036, c.y ), 0.032, 0.006, wm ) );
		// Cast collar halfway up every bar.
		a = max( a, clamp( ( 1.0 - length( vec2( x / 0.019, ( p.y - 0.58 * size.y ) / 0.035 ) ) ) * 0.019 / wm + 0.5, 0.0, 1.0 ) );
	}
	// Too small to resolve: a slightly denser band where the scrolls are.
	if ( style == 1 ) {
		float band = step( p.y, 0.26 ) + step( size.y - 0.17, p.y ) * step( p.y, size.y );
		a = mix( max( plain, 0.24 * band ), a, ornament );
	}
	return a;
}
`;
