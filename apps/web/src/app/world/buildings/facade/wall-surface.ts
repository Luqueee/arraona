export const WALL_SURFACE = /* glsl */ `void shadeWall( vec2 m, vec2 uv, vec2 p, float cellSeed ) {
	vec2 dx = dFdx( m ), dy = dFdy( m );
	float layer = vWall.a;
	vec3 tint = vWall.rgb;
	float hw = 0.5 * vCell.z;
	float band = vTrim.a;
	float up = uv.y - vMisc.x;
	float down = vMisc.y - uv.y;

	float plinth = clamp( ( vMisc.z - uv.y ) / fPixel.y + 0.5, 0.0, 1.0 );
	float surround = 0.0;
	float rim = 0.0;
	if ( vOpen.w > 0.5 && band > 0.01 ) {
		float sideways = abs( p.x ) - hw;
		float above = p.y - ( archTop( p.x ) + ( vOpen.z > 0.01 ? band * 0.15 * abs( p.x ) / hw : 0.0 ) );
		float below = vOpen.x > 0.1 ? -p.y - band * 0.55 : -1.0;
		float d = max( max( sideways, above ) - band, below );
		surround = clamp( -d / max( fPixel.x, fPixel.y ) + 0.5, 0.0, 1.0 );
		rim = surround * ( 1.0 - smoothstep( 0.0, 0.03, -d ) );
	}
	float dressed = max( surround, plinth );
	if ( dressed > 0.5 ) {
		// Odd seeds mark buildings with an ashlar base; the rest get a rendered one.
		bool ashlar = vWall.a == 4.0 || ( plinth > 0.5 && mod( vMisc.w, 2.0 ) > 0.5 );
		layer = ashlar ? 4.0 : 0.0;
		tint = vTrim.rgb;
	}

	vec3 tex = layerColor( layer, m, dx, dy );
	vec3 nr = vec3( 0.5, 0.5, 0.9 );
	if ( fLod < 1.0 ) nr = mix( layerNormal( layer, m, dx, dy ), nr, fLod );
	// Large soft stains and rain streaks come from the same weathered plaster at other scales.
	float stain = textureGrad( uLayerColor, vec3( m * 0.071 + vMisc.w * 0.013, 1.0 ), dx * 0.071, dy * 0.071 ).g * 2.0;
	vec2 streakScale = vec2( 0.55, 0.045 );
	float streak = 0.9;
	if ( fLod < 1.0 ) streak = mix( textureGrad( uLayerColor, vec3( m * streakScale + vMisc.w * 0.037, 1.0 ), dx * streakScale, dy * streakScale ).g * 2.0, streak, fLod );

	float detail = layer < 1.5 ? 0.75 : 1.0;
	fAlbedo = tint * mix( vec3( 1.0 ), tex, detail ) * mix( 1.0, stain, 0.28 );
	fNormal = vec3( ( nr.xy * 2.0 - 1.0 ) * ( layer < 1.5 ? 0.65 : 1.0 ), 1.0 );
	fRough = clamp( nr.b, 0.35, 1.0 );

	if ( layer == 8.0 ) {
		// Prefabricated cladding panels: filtered joints remain stable at distance.
		float vertical = groove( m.x, 3.0, 0.025, fPixel.x );
		float horizontal = groove( m.y, 2.4, 0.018, fPixel.y );
		float seam = max( vertical, horizontal );
		float panel = hash31( vec3( floor( m.x / 3.0 ), floor( m.y / 2.4 ), vMisc.w ) );
		fAlbedo *= mix( 0.95, 1.05, panel ) * ( 1.0 - 0.32 * seam );
		fRough = max( fRough, 0.68 );
	}

	if ( layer == 4.0 ) {
		// Ashlar courses drawn over the stone surface.
		float course = floor( m.y / 0.42 );
		float shift = hash11( course + vMisc.w ) * 0.9;
		float j = max( groove( m.y, 0.42, 0.014, fPixel.y ), groove( m.x + shift, 0.92, 0.012, fPixel.x ) );
		float block = hash31( vec3( floor( ( m.x + shift ) / 0.92 ), course, vMisc.w ) );
		fAlbedo *= ( 1.0 - 0.45 * j ) * mix( 0.86, 1.1, block );
	}
	fNormal.xy += rim * vec2( sign( p.x ) * step( hw, abs( p.x ) ), step( archTop( p.x ), p.y ) ) * 0.7;

	// Splash zone, soot under the eaves, drips below sills.
	float dirt = 0.0;
	dirt += 0.34 * exp( -max( up, 0.0 ) * 2.4 ) * clamp( 1.7 - stain, 0.2, 1.0 );
	dirt += 0.45 * smoothstep( 2.2, 0.0, down ) * smoothstep( 1.02, 0.72, streak );
	dirt += 0.1 * smoothstep( 1.0, 0.6, streak );
	if ( vOpen.w > 0.5 && vOpen.x > 0.1 ) {
		float y = -p.y - band * 0.5;
		dirt += 0.4 * smoothstep( hw + 0.15, hw - 0.1, abs( p.x ) ) * step( 0.0, y ) * exp( -y * 1.7 ) * smoothstep( 1.12, 0.75, streak );
	}
	dirt = min( dirt, 0.55 );
	fAlbedo *= mix( vec3( 1.0 ), vec3( 0.40, 0.365, 0.33 ), dirt );

	fAo = 1.0;
	if ( vOpen.w > 0.5 ) {
		// Contact darkening where the surround meets the wall.
		float e = max( abs( p.x ) - hw, max( -p.y, p.y - archTop( p.x ) ) ) - band;
		fAo *= 1.0 - 0.22 * ( 1.0 - surround ) * exp( -max( e, 0.0 ) * 26.0 );
	}
}

`;
