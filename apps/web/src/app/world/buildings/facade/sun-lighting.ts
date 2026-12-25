export const SUN_LIGHTING = /* glsl */ `// Sunlight reaching the hit point: through the opening, then through the shadow map at the wall face.
float facadeSun( vec3 lightDirection ) {
	facadeShadowOffset = vec3( 0.0 );
	if ( fInside < 0.5 || fHit.z < 1e-3 ) return 1.0;
	vec3 l = ( vec4( lightDirection, 0.0 ) * viewMatrix ).xyz;
	vec3 N = normalize( vWallNormal );
	vec3 T = vec3( N.z, 0.0, -N.x );
	vec3 w = vec3( dot( l, T ), l.y, dot( l, N ) );
	if ( w.z < 0.01 ) return 0.0;
	vec2 entry = fHit.xy + w.xy / w.z * fHit.z;
	vec2 shift = entry - fEntry;
	facadeShadowOffset = T * shift.x + vec3( 0.0, shift.y, 0.0 );
	return openingAt( entry, fPixel + 0.012 + fHit.z * 0.02 );
}
`;

/** What the street canyon puts in a pane: the houses opposite at eye level, the sky higher up. */
export const FACADE_REFLECTION = /* glsl */ `
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
if ( fGlass > 0.0 ) {
	vec3 mirrored = ( vec4( reflect( - geometryViewDir, geometryNormal ), 0.0 ) * viewMatrix ).xyz;
	float away = max( dot( mirrored, normalize( vWallNormal ) ), 0.05 );
	vec3 opposite = vFacadePosition + mirrored * ( 11.0 / away );
	vec3 T = vec3( vWallNormal.z, 0.0, - vWallNormal.x );
	vec2 o = vec2( dot( opposite, T ), opposite.y );
	float house = hash11( floor( o.x / 7.0 ) + 17.0 );
	vec2 w = abs( fract( o / vec2( 2.6, 3.4 ) ) - 0.5 );
	float hole = smoothstep( 0.27, 0.23, w.x ) * smoothstep( 0.36, 0.32, w.y );
	hole = mix( 0.33, hole, smoothstep( 0.3, 0.7, away ) );
	vec3 facade = iblIrradiance * RECIPROCAL_PI * mix( vec3( 0.75, 0.66, 0.52 ), vec3( 0.6, 0.5, 0.42 ), house ) * ( 1.0 - 0.75 * hole );
	float roofline = vFacadePosition.y - vPanelUv.y + vMisc.x + 8.0 + 5.0 * house;
	radiance = mix( radiance, facade, fGlass * ( 1.0 - fRough * uNight ) * smoothstep( roofline + 0.4, roofline - 0.4, opposite.y ) );
}
#endif
iblIrradiance *= fAo;
irradiance *= fAo;
radiance *= mix( fAo, 1.0, fGlass );
`;
