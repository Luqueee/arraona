export const INTERIOR_LIGHTING = /* glsl */ `// Room, curtain and lamp light behind a pane. s is the view slope, z the depth of the glass.
void shadeInterior( vec2 p, vec2 s, float z, float seed, float roomFloor, float roomTop, float depth, bool shop ) {
	float lampOn = shop ? 1.0 - step( 3.0, mod( floor( vMisc.w * 0.5 ), 5.0 ) ) : step( hash11( fLampSeed * 7.3 + 1.7 ), 0.34 );
	float warmth = hash11( fLampSeed * 3.1 + 9.2 );
	vec3 lamp = mix( vec3( 1.0, 0.56, 0.24 ), vec3( 1.0, 0.78, 0.52 ), warmth );
	float hw = 0.5 * vCell.z;
	fNormal = vec3( 0.0, 0.0, 1.0 );
	fRough = 0.06;
	fGlass = 1.0;

	if ( ! shop && vOpen.w < 10.5 ) {
		vec2 c = p + s * ( z + 0.14 );
		float kind = hash11( seed * 5.7 + 2.3 );
		float cover = kind < 0.28 ? 0.0 : kind < 0.62 ? smoothstep( 0.0, 0.02, abs( c.x ) - hw * mix( 0.3, 0.72, warmth ) ) : kind < 0.86 ? 1.0 : smoothstep( 0.0, 0.02, vCell.w * 0.55 - c.y );
		if ( cover > 0.0 && abs( c.x ) < hw + 0.2 ) {
			float folds = 0.5 + 0.5 * sin( c.x * 46.0 + 1.8 * sin( c.x * 13.0 + seed ) );
			folds = mix( folds, 0.5, smoothstep( 0.02, 0.09, fPixel.x ) );
			vec3 cloth = mix( vec3( 0.72, 0.69, 0.62 ), vec3( 0.55, 0.42, 0.3 ), step( 0.8, warmth ) );
			fAlbedo = cloth * ( 0.42 + 0.3 * folds );
			fAo *= 0.62;
			fEmit = lamp * cloth * ( 0.14 + 0.14 * folds ) * lampOn * uNight;
			fHit = vec3( c, z + 0.14 );
			if ( cover > 0.99 ) return;
		} else cover = 0.0;
	}

	float side = shop ? 0.5 * vCell.x : hw + 0.9;
	float tx = ( s.x > 0.0 ? side - p.x : side + p.x ) / max( abs( s.x ), 1e-3 );
	float ty = ( s.y > 0.0 ? roomTop - p.y : p.y - roomFloor ) / max( abs( s.y ), 1e-3 );
	float t = min( min( tx, ty ), z + depth );
	vec3 h = vec3( p + s * t, t );
	float fall = exp( -( t - z ) * ( shop ? 0.22 : 0.5 ) );
	vec3 paint = mix( vec3( 0.55, 0.5, 0.42 ), vec3( 0.42, 0.45, 0.46 ), warmth );
	if ( t == ty ) paint = s.y > 0.0 ? vec3( 0.62 ) : vec3( 0.30, 0.2, 0.13 );
	else if ( shop ) {
		// Shelving units, bare wall and framed pictures, in runs along the walls.
		// Shops lean towards one of three fittings: shelves, pictures, or a panelled bar.
		float fitting = hash11( seed * 1.9 + 6.7 );
		vec2 g = vec2( t == tx ? h.z : h.x, h.y - roomFloor );
		float run = floor( g.x / 1.4 );
		float use = hash31( vec3( run, seed, 3.0 ) );
		float soft = 1.0 - smoothstep( 0.02, 0.09, fPixel.x );
		float inRun = fract( g.x / 1.4 );
		if ( fitting > 0.72 && g.y < 1.15 ) {
			vec3 wood = mix( vec3( 0.33, 0.19, 0.1 ), vec3( 0.16, 0.2, 0.2 ), step( 0.86, fitting ) );
			paint = wood * ( 1.0 - 0.5 * soft * step( abs( fract( g.x / 0.35 ) - 0.5 ), 0.03 ) ) * mix( 1.0, 1.7, step( 1.08, g.y ) );
		} else if ( use < ( fitting < 0.45 ? 0.75 : fitting > 0.72 ? 0.0 : 0.2 ) && g.y < 2.15 ) {
			vec2 size = vec2( mix( 0.09, 0.2, fract( use * 17.0 ) ), 0.36 );
			vec2 id = floor( g / size );
			vec2 f = fract( g / size );
			float r = hash31( vec3( id, seed ) );
			vec3 tone = 0.5 + 0.5 * cos( 6.283 * ( fract( r * 5.0 ) * 0.35 + fract( use * 29.0 ) + vec3( 0.0, 0.2, 0.42 ) ) );
			vec3 goods = mix( vec3( dot( tone, vec3( 0.33 ) ) ), tone, 0.38 ) * mix( 0.5, 1.0, r );
			float item = smoothstep( 0.04, 0.1, f.x ) * smoothstep( 0.98, 0.9, f.x ) * step( 0.06, f.y ) * step( f.y, 0.45 + 0.4 * fract( r * 7.0 ) );
			vec3 board = mix( vec3( 0.5, 0.36, 0.22 ), vec3( 0.6 ), step( 0.5, warmth ) );
			paint = mix( board * 0.45, goods, mix( 0.5, item, soft ) );
			paint = mix( paint, board, soft * max( step( f.y, 0.06 ), step( abs( inRun - 0.5 ), 0.5 ) * step( 0.485, abs( inRun - 0.5 ) ) ) );
		} else if ( use > ( fitting < 0.45 ? 0.85 : 0.4 ) ) {
			vec2 f = abs( vec2( inRun - 0.5, ( g.y - 1.55 ) / 1.4 ) );
			paint = mix( paint, vec3( 0.3, 0.28, 0.25 ) * ( 0.6 + use ), step( f.x, 0.26 ) * step( f.y, 0.28 ) );
		}
	}
	fAlbedo = paint * fall * ( shop ? 0.55 : 0.32 );
	fAo *= shop ? 0.5 : 0.36;
	float glow = shop ? 0.55 + 0.45 * smoothstep( 0.0, 1.0, ( h.y - roomFloor ) / ( roomTop - roomFloor ) ) : 0.45 + 0.55 * exp( -length( h - vec3( 0.0, roomTop, z + 1.6 ) ) * 0.55 );
	float strength = shop ? mix( 0.10, 0.32, uNight ) : 0.34 * uNight;
	fEmit = lamp * paint * glow * lampOn * strength;
	if ( shop && s.y > 0.0 && t == ty ) {
		// Ceiling light strips.
		float tube = stripe( fract( h.x / 1.3 ) * 1.3, 0.65, 0.09, fPixel.x * 2.0 ) * step( z + 0.4, h.z );
		fEmit += vec3( 1.0, 0.93, 0.82 ) * tube * lampOn * 0.55;
	}
	fHit = h;
}

`;
