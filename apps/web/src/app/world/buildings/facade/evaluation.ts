export const OPENING_FAR = /* glsl */ `// Shutter position, reveal, dark pane and lamp only; same random choices as the full version.
void shadeOpeningFar( vec2 p, vec2 s, float cellSeed ) {
	float hw = 0.5 * vCell.z;
	float oh = vCell.w;
	float R = vOpen.y;
	int type = int( vOpen.w + 0.5 );
	int shutter = int( vShutter.a + 0.5 );
	float down = hash11( cellSeed * 1.7 + 0.31 );
	float amount = hash11( cellSeed * 2.9 + 4.1 );
	bool shut = down < vFrame.a;
	fInside = 1.0;
	fMetal = 0.0;
	fGlass = 0.0;
	fEmit = vec3( 0.0 );
	fNormal = vec3( 0.0, 0.0, 1.0 );
	fRough = 0.6;

	float drop = 0.0;
	if ( type == 5 || type == 7 || type == 10 || type == 6 ) drop = 1.0;
	else if ( type == 4 || type == 12 ) drop = shut && type == 4 ? 1.0 : 0.0;
	else if ( shutter == 1 ) drop = shut ? ( amount < 0.45 ? 1.0 : 0.25 + 0.6 * amount ) : ( amount < 0.4 ? 0.0 : 0.08 + 0.32 * amount );
	else if ( shutter == 3 ) drop = shut ? 0.75 + 0.2 * amount : 0.12 + 0.25 * amount;
	else if ( shutter == 2 && type < 4 ) drop = shut || ( down > 0.86 && p.x * ( amount - 0.5 ) > 0.0 ) ? 1.0 : 0.0;
	bool cover = shutter == 1 || shutter == 2 || shutter == 3;

	float z = drop > 0.0 && cover && type < 4 ? 0.05 : drop > 0.0 && type != 6 ? R * 0.45 : R;
	vec2 q = p + s * z;
	if ( drop > 0.0 && abs( q.x ) < hw && q.y > oh * ( 1.0 - drop ) && q.y < archTop( q.x ) ) {
		fAlbedo = type == 10 ? vec3( 0.09, 0.065, 0.045 ) : ( cover && type != 4 && type != 5 && type != 6 && type != 7 ? vShutter.rgb * ( shutter == 2 ? 0.8 : 0.9 ) : vFrame.rgb * 0.82 );
		fHit = vec3( q, z );
		fAo = 0.92;
		return;
	}
	q = p + s * R;
	fHit = vec3( q, R );
	if ( abs( q.x ) > hw || q.y < 0.0 || q.y > archTop( q.x ) ) {
		fHit = vec3( clamp( q, vec2( -hw, 0.0 ), vec2( hw, oh ) ), R * 0.5 );
		fAlbedo = ( vTrim.a > 0.01 ? vTrim.rgb : vWall.rgb ) * ( q.y < 0.0 ? 0.66 : 0.92 );
		fRough = 0.85;
		fAo = 0.68;
		return;
	}
	// Curtain, room and sash blended by the area they cover.
	float kind = hash11( cellSeed * 5.7 + 2.3 );
	bool shop = type == 4;
	float curtain = shop || type > 10 ? 0.0 : kind < 0.28 ? 0.0 : kind < 0.62 ? 0.45 : kind < 0.86 ? 1.0 : 0.55;
	fAlbedo = mix( shop ? vec3( 0.09, 0.08, 0.065 ) : vec3( 0.045, 0.043, 0.04 ), vec3( 0.36, 0.345, 0.31 ), curtain );
	float edge = min( hw - abs( q.x ), min( q.y, archTop( q.x ) - q.y ) );
	float sash = max( clamp( ( 0.06 - edge ) / max( fPixel.x, fPixel.y ) + 0.5, 0.0, 1.0 ), type < 4 || type == 8 ? stripe( q.x, 0.0, 0.05, fPixel.x ) : 0.12 );
	float lampOn = shop ? 1.0 - step( 3.0, mod( floor( vMisc.w * 0.5 ), 5.0 ) ) : step( hash11( fLampSeed * 7.3 + 1.7 ), 0.34 );
	vec3 lamp = mix( vec3( 1.0, 0.56, 0.24 ), vec3( 1.0, 0.78, 0.52 ), hash11( fLampSeed * 3.1 + 9.2 ) );
	fEmit = lamp * lampOn * ( shop ? mix( 0.045, 0.18, uNight ) : 0.14 * uNight ) * ( 1.0 - sash );
	fAlbedo = mix( fAlbedo, vFrame.rgb, sash );
	fGlass = 1.0 - sash;
	fRough = mix( 0.08, 0.5, sash );
	fAo = mix( 0.42, 0.75, sash );
}

void shadeOpeningAt( vec2 p, vec2 s, vec2 cell, float cellSeed ) {
	if ( fLod <= 0.0 ) {
		shadeOpening( p, s, cell, cellSeed );
		return;
	}
	shadeOpeningFar( p, s, cellSeed );
	if ( fLod >= 1.0 ) return;
	vec3 a = fAlbedo, n = fNormal, e = fEmit, h = fHit;
	vec4 k = vec4( fRough, fMetal, fAo, fGlass );
	shadeOpening( p, s, cell, cellSeed );
	fAlbedo = mix( fAlbedo, a, fLod );
	fNormal = mix( fNormal, n, fLod );
	fEmit = mix( fEmit, e, fLod );
	fHit = mix( fHit, h, fLod );
	k = mix( vec4( fRough, fMetal, fAo, fGlass ), k, fLod );
	fRough = k.x;
	fMetal = k.y;
	fAo = k.z;
	fGlass = k.w;
}

`;

export const FACADE_EVALUATION = /* glsl */ `void evaluateFacade() {
	vec3 N = normalize( vWallNormal );
	vec3 T = vec3( N.z, 0.0, -N.x );
	vec3 ray = vFacadePosition - cameraPosition;
	vec3 d = vec3( dot( ray, T ), ray.y, dot( ray, N ) );
	fLod = smoothstep( 60.0, 85.0, length( ray ) );
	vec2 slope = clamp( d.xy / max( -d.z, 1e-3 ), -40.0, 40.0 );

	vec2 uv = vPanelUv;
	fPixel = max( vec2( length( vec2( dFdx( uv.x ), dFdy( uv.x ) ) ), length( vec2( dFdx( uv.y ), dFdy( uv.y ) ) ) ), vec2( 1e-4 ) );
	vec2 cell = floor( uv / vCell.xy );
	vec2 p = vec2( uv.x - ( cell.x + 0.5 ) * vCell.x, uv.y - cell.y * vCell.y - vOpen.x );
	float cellSeed = hash31( vec3( cell, vMisc.w * 0.37 ) ) * 91.0 + 1.0;
	vec2 m = vec2( dot( vFacadePosition, T ), vFacadePosition.y );

	fEmit = vec3( 0.0 );
	fMetal = fGlass = fInside = 0.0;
	fHit = vec3( p, 0.0 );
	fEntry = p;

	float hw = 0.5 * vCell.z;
	bool pierced = vOpen.w > 0.5;
	float crisp = pierced ? openingAt( p, fPixel ) : 0.0;
	float far = pierced ? smoothstep( 0.12, 0.4, max( fPixel.x / vCell.z, fPixel.y / vCell.w ) ) : 1.0;
	if ( crisp > 0.999 && far <= 0.0 ) {
		// Entirely inside an opening: the wall behind it is never seen.
		fLampSeed = hash31( vec3( floor( cell.x * 0.5 ), cell.y, vMisc.w * 0.37 ) ) * 91.0 + 1.0;
		shadeOpeningAt( p, slope, cell, cellSeed );
		return;
	}
	shadeWall( m, uv, p, cellSeed );
	if ( ! pierced ) return;

	if ( vShutter.a > 1.5 && vShutter.a < 2.5 && hash11( cellSeed * 1.7 + 0.31 ) >= vFrame.a && fPixel.x < 0.5 ) {
		// Leaves folded back against the wall.
		float down = hash11( cellSeed * 1.7 + 0.31 );
		float amount = hash11( cellSeed * 2.9 + 4.1 );
		bool here = down <= 0.86 || p.x * ( amount - 0.5 ) <= 0.0;
		vec2 l = vec2( abs( p.x ) - 1.5 * hw - 0.02, p.y - 0.5 * vCell.w );
		vec2 e = vec2( 0.5 * hw - 0.02, 0.5 * vCell.w ) - abs( l );
		float leaf = here ? clamp( min( e.x / fPixel.x, e.y / fPixel.y ) + 0.5, 0.0, 1.0 ) : 0.0;
		if ( leaf > 0.0 ) {
			vec3 a = fAlbedo, n = fNormal;
			float r = fRough;
			shadeLouvre( l, vec2( hw - 0.04, vCell.w ), vShutter.rgb );
			fNormal.x *= sign( p.x );
			fAlbedo = mix( a, fAlbedo, leaf );
			fNormal = mix( n, fNormal, leaf );
			fRough = mix( r, fRough, leaf );
		} else if ( here ) fAo *= 1.0 - 0.45 * exp( -length( max( -e, 0.0 ) ) * 24.0 );
	}

	float area = ( vCell.z / vCell.x ) * min( 1.0, vCell.w / vCell.y );
	float coverage = mix( crisp, area, smoothstep( 0.45, 1.3, max( fPixel.x / vCell.x, fPixel.y / vCell.y ) ) );
	if ( coverage <= 0.001 ) return;

	// Wall-only fragments do not need a household lighting seed.
	fLampSeed = hash31( vec3( floor( cell.x * 0.5 ), cell.y, vMisc.w * 0.37 ) ) * 91.0 + 1.0;

	vec3 a = fAlbedo, n = fNormal;
	float r = fRough, ao = fAo;
	if ( far < 1.0 && crisp > 0.0 ) shadeOpeningAt( p, slope, cell, cellSeed );
	else { fEmit = vec3( 0.0 ); fGlass = 0.0; fHit = vec3( p, 0.0 ); far = 1.0; }
	if ( far > 0.0 ) {
		bool closed = vOpen.w == 5.0 || vOpen.w == 7.0;
		vec3 average = closed ? vFrame.rgb * 0.7 : mix( vec3( 0.075, 0.075, 0.075 ), vShutter.a > 0.5 ? vShutter.rgb : vFrame.rgb, vShutter.a > 0.5 ? 0.3 + 0.35 * vFrame.a : 0.16 );
		float lit = vOpen.w == 4.0 ? ( 1.0 - step( 3.0, mod( floor( vMisc.w * 0.5 ), 5.0 ) ) ) * ( 1.0 - vFrame.a ) : closed || vOpen.w == 6.0 ? 0.0 : step( hash11( fLampSeed * 7.3 + 1.7 ), 0.34 ) * ( 1.0 - 0.6 * vFrame.a );
		fAlbedo = mix( fAlbedo, average, far );
		fNormal = mix( fNormal, vec3( 0.0, 0.0, 1.0 ), far );
		fRough = mix( fRough, 0.5, far );
		fGlass *= 1.0 - far;
		fAo = mix( fAo, 0.7, far );
		fEmit = mix( fEmit, vec3( 1.0, 0.62, 0.32 ) * 0.16 * lit * uNight, far );
		fHit.z *= 1.0 - far;
	}
	fAlbedo = mix( a, fAlbedo, coverage );
	fNormal = mix( n, fNormal, coverage );
	fRough = mix( r, fRough, coverage );
	fAo = mix( ao, fAo, coverage );
	fEmit *= coverage;
	fGlass *= coverage;
	fMetal *= coverage;
	fInside *= step( 0.5, coverage );
}

`;
