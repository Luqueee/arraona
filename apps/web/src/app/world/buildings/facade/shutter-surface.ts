export const SHUTTER_SURFACE = /* glsl */ `// Louvred leaf spanning [-0.5, 0.5] * size, x from hinge to edge.
void shadeLouvre( vec2 q, vec2 size, vec3 color ) {
	vec2 e = 0.5 * size - abs( q );
	float edge = min( e.x, e.y );
	float mid = abs( q.y + size.y * 0.08 );
	float solid = max( clamp( ( 0.065 - edge ) / fPixel.y + 0.5, 0.0, 1.0 ), stripe( mid, 0.0, 0.045, fPixel.y ) );
	float phase = fract( q.y / 0.048 );
	float fine = 1.0 - smoothstep( 0.012, 0.045, fPixel.y );
	float gap = mix( 0.28, smoothstep( 0.55, 1.0, phase ), fine );
	fAlbedo = color * mix( 1.0 - 0.62 * gap, 1.0, solid );
	fNormal = normalize( mix( vec3( 0.0, 0.55 * fine, 1.0 ), vec3( 0.0, 0.0, 1.0 ), solid ) );
	fNormal.x += ( 1.0 - smoothstep( 0.0, 0.012, e.x ) ) * sign( q.x ) * 0.8;
	fRough = 0.62;
	fMetal = 0.0;
}

void shadeSlats( float y, float period, vec3 color, float metal ) {
	float fine = 1.0 - smoothstep( 0.25, 0.8, fPixel.y / period );
	float a = fract( y / period );
	float bulge = ( a - 0.5 ) * 2.0;
	fAlbedo = color * ( 1.0 - 0.55 * mix( 0.12, smoothstep( 0.86, 1.0, a ), fine ) );
	fNormal = normalize( vec3( 0.0, bulge * 0.55 * fine, 1.0 ) );
	fRough = mix( 0.55, 0.42, metal );
	fMetal = 0.0;
}

`;
