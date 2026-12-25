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

export const FACADE_FRAGMENT_PARS = /* glsl */ `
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
${LAYER_SCALE}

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

void shadeWall( vec2 m, vec2 uv, vec2 p, float cellSeed ) {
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

// Louvred leaf spanning [-0.5, 0.5] * size, x from hinge to edge.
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

// Room, curtain and lamp light behind a pane. s is the view slope, z the depth of the glass.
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

// Sash of w x h centred on x, standing on y = 0. Returns frame coverage and sets the bevel.
float sashFrame( vec2 q, float w, float h, float bar, out vec2 bevel ) {
	float ex = 0.5 * w - abs( q.x );
	float ey = min( q.y, h - q.y );
	float e = min( ex, ey );
	bevel = ex < ey ? vec2( sign( q.x ), 0.0 ) : vec2( 0.0, q.y < 0.5 * h ? -1.0 : 1.0 );
	bevel *= smoothstep( bar - 0.018, bar, e ) * step( e, bar + 0.002 );
	return clamp( ( bar - e ) / max( fPixel.x, fPixel.y ) + 0.5, 0.0, 1.0 );
}

void paintFrame( float mask, vec2 bevel, vec3 color ) {
	fAlbedo = mix( fAlbedo, color, mask );
	fEmit *= 1.0 - mask;
	fGlass *= 1.0 - mask;
	fRough = mix( fRough, 0.5, mask );
	fNormal = normalize( mix( fNormal, vec3( bevel * 0.6, 1.0 ), mask ) );
}

void shadeOpening( vec2 p, vec2 s, vec2 cell, float cellSeed ) {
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
	fAo = 1.0;

	// Layers in front of the window, from the outside in.
	float drop = 0.0;
	if ( type == 5 ) drop = 1.0;
	else if ( type == 4 || type == 12 ) drop = shut && type == 4 ? 1.0 : 0.0;
	else if ( shutter == 1 ) drop = shut ? ( amount < 0.45 ? 1.0 : 0.25 + 0.6 * amount ) : ( amount < 0.4 ? 0.0 : 0.08 + 0.32 * amount );
	else if ( shutter == 3 ) drop = shut ? 0.75 + 0.2 * amount : 0.12 + 0.25 * amount;
	if ( drop > 0.0 ) {
		float z = shutter == 3 && type < 4 ? 0.02 : R * 0.45;
		vec2 q = p + s * z;
		float bottom = oh * ( 1.0 - drop );
		if ( abs( q.x ) < hw && q.y > bottom && q.y < archTop( q.x ) + 0.02 ) {
			float rail = clamp( ( bottom + 0.05 - q.y ) / fPixel.y + 0.5, 0.0, 1.0 );
			if ( type == 4 || type == 5 ) {
				shadeSlats( q.y, 0.085, vFrame.rgb, 1.0 );
				float wear = textureGrad( uLayerColor, vec3( ( cell + p ) * vec2( 0.4, 0.17 ) + cellSeed, 1.0 ), dFdx( p ) * 0.4, dFdy( p ) * 0.4 ).g * 2.0;
				fAlbedo *= mix( 0.68, 1.05, smoothstep( 0.55, 1.05, wear ) ) * mix( 0.55, 1.0, smoothstep( 0.0, 0.5, q.y ) );
				fMetal = 0.35;
			} else shadeSlats( q.y, shutter == 3 ? 0.032 : 0.05, vShutter.rgb, 0.0 );
			fAlbedo *= mix( 1.0, 0.8, rail );
			fHit = vec3( q, z );
			fAo = mix( 0.72, 1.0, smoothstep( 0.0, 0.25, min( hw - abs( q.x ), archTop( q.x ) - q.y ) ) );
			return;
		}
	}
	if ( shutter == 2 && type < 4 ) {
		// 0 both folded back on the wall, 1 both closed, 2 one closed.
		float z = 0.05;
		vec2 q = p + s * z;
		bool closed = shut || ( down > 0.86 && q.x * ( amount - 0.5 ) > 0.0 );
		if ( closed && abs( q.x ) < hw && q.y > 0.01 && q.y < archTop( q.x ) ) {
			shadeLouvre( vec2( abs( q.x ) - 0.5 * hw, q.y - 0.5 * oh ), vec2( hw - 0.008, oh ), vShutter.rgb );
			fHit = vec3( q, z );
			fAo = mix( 0.7, 1.0, smoothstep( 0.0, 0.12, min( hw - abs( q.x ), oh - q.y ) ) );
			return;
		}
	}

	vec2 q = p + s * R;
	if ( abs( q.x ) > hw || q.y < 0.0 || q.y > archTop( q.x ) ) {
		float tx = ( hw - sign( s.x ) * p.x ) / max( abs( s.x ), 1e-4 );
		float ty = ( s.y > 0.0 ? oh - p.y : p.y ) / max( abs( s.y ), 1e-4 );
		float z = min( min( tx, ty ), R );
		fNormal = z == tx ? vec3( -sign( s.x ), 0.0, 0.05 ) : vec3( 0.0, -sign( s.y ), 0.05 );
		if ( z == R ) fNormal = vec3( 0.0, -1.0, 0.05 );
		fHit = vec3( p + s * z, z );
		bool sill = fNormal.y > 0.5;
		fAlbedo = ( vTrim.a > 0.01 || sill ? vTrim.rgb : vWall.rgb ) * 0.92;
		if ( type == 4 || type == 5 || type == 8 || type == 12 ) fAlbedo = mix( fAlbedo, vFrame.rgb, 0.35 );
		if ( sill ) fAlbedo *= 0.72;
		fRough = 0.85;
		fAo = mix( 1.0, 0.5, z / max( R, 1e-3 ) ) * mix( 0.75, 1.0, smoothstep( 0.0, 0.4, oh - fHit.y ) );
		return;
	}

	fHit = vec3( q, R );
	float edge = min( hw - abs( q.x ), archTop( q.x ) - q.y );
	float recess = mix( 0.5, 0.95, smoothstep( 0.0, 0.32, edge ) );
	fAo = recess;
	vec2 bevel;
	float pane = 0.0;
	float mask = 0.0;
	vec3 frame = vFrame.rgb;

	if ( type == 1 || type == 2 ) {
		float solid = type == 2 ? 0.52 : 0.0;
		float leafW = hw;
		vec2 l = vec2( abs( q.x ) - 0.5 * hw, q.y );
		pane = sign( q.x );
		mask = sashFrame( l, leafW, oh, 0.062, bevel );
		bevel.x *= sign( q.x );
		float bars = type == 2 ? stripe( q.y, solid + ( oh - solid ) * 0.72, 0.016, fPixel.y ) : stripe( q.y, oh * 0.68, 0.016, fPixel.y );
		mask = max( mask, bars );
		if ( q.y < solid ) {
			// Wooden lower panel of a balcony door.
			vec2 d = vec2( 0.5 * hw - abs( l.x ), min( q.y, solid - q.y ) ) - 0.1;
			float inner = min( d.x, d.y );
			fAlbedo = frame * mix( 0.8, 1.0, smoothstep( -0.01, 0.02, abs( inner ) ) );
			fNormal = vec3( 0.0, 0.0, 1.0 );
			fRough = 0.55;
			return;
		}
		if ( mask < 1.0 ) shadeInterior( p, s, R, cellSeed, -vOpen.x - 0.1, oh + 0.35, 3.4, false );
	} else if ( type == 3 || type == 8 ) {
		float leaves = max( 2.0, floor( vCell.z / 1.15 + 0.5 ) );
		float w = vCell.z / leaves;
		float k = floor( ( q.x + hw ) / w );
		pane = k;
		mask = sashFrame( vec2( q.x + hw - ( k + 0.5 ) * w, q.y ), w, oh, type == 3 ? 0.05 : 0.035, bevel );
		if ( mask < 1.0 ) shadeInterior( p, s, R, cellSeed, -vOpen.x - 0.1, oh + 0.3, 4.0, false );
	} else if ( type == 4 ) {
		float leaves = max( 1.0, floor( vCell.z / 1.45 + 0.5 ) );
		float w = vCell.z / leaves;
		float k = floor( ( q.x + hw ) / w );
		float doorLeaf = floor( hash11( cellSeed + 0.77 ) * leaves );
		float kick = k == doorLeaf ? 0.06 : 0.12 + 0.38 * step( 0.45, amount );
		pane = k;
		vec2 l = vec2( q.x + hw - ( k + 0.5 ) * w, q.y );
		mask = sashFrame( l, w, oh, 0.04, bevel );
		mask = max( mask, stripe( q.y, min( 2.25, oh - 0.3 ), 0.025, fPixel.y ) );
		mask = max( mask, clamp( ( kick - q.y ) / fPixel.y + 0.5, 0.0, 1.0 ) );
		if ( k == doorLeaf ) mask = max( mask, stripe( l.x, w * 0.36, 0.016, fPixel.x ) * step( 0.7, q.y ) * step( q.y, 1.5 ) );
		if ( mask < 1.0 ) shadeInterior( p, s, R, cellSeed, 0.0, oh + 0.25, 4.5, true );
	} else if ( type == 6 || type == 12 ) {
		float fan = min( 2.2, oh * 0.8 );
		if ( type == 12 || q.y > fan ) {
			bool top = q.y > fan;
			vec2 l = top ? vec2( q.x, q.y - fan ) : vec2( abs( q.x ) - 0.5 * hw, q.y );
			mask = sashFrame( l, top ? vCell.z : hw, top ? oh - fan : fan, 0.055, bevel );
			if ( type == 6 ) mask = max( mask, groove( q.x + 0.045, 0.09, 0.012, fPixel.x ) );
			else mask = max( mask, stripe( abs( q.x ), 0.09, 0.014, fPixel.x ) * step( 0.6, q.y ) * step( q.y, 1.7 ) );
			if ( mask < 1.0 ) shadeInterior( p, s, R, cellSeed, 0.0, oh + 0.4, 5.0, false );
		} else {
			// Two panelled leaves.
			vec2 l = vec2( abs( q.x ) - 0.5 * hw, q.y );
			float row = q.y < 0.85 ? 0.0 : 1.0;
			vec2 lo = row < 0.5 ? vec2( 0.14, 0.75 ) : vec2( 0.95, fan - 0.12 );
			vec2 d = vec2( 0.5 * hw - 0.1 - abs( l.x ), min( q.y - lo.x, lo.y - q.y ) );
			float inner = min( d.x, d.y );
			float moulding = smoothstep( 0.0, 0.012, inner ) * ( 1.0 - smoothstep( 0.028, 0.045, inner ) );
			float grain = textureGrad( uLayerColor, vec3( q * vec2( 1.3, 0.12 ) + cellSeed, 1.0 ), dFdx( q ) * 1.3, dFdy( q ) * 1.3 ).g * 2.0;
			fAlbedo = frame * mix( 0.78, 1.08, grain ) * ( 1.0 - 0.45 * moulding );
			fAlbedo *= 1.0 - 0.8 * stripe( q.x, 0.0, 0.004, fPixel.x );
			vec2 dir = d.x < d.y ? vec2( sign( l.x ) * sign( q.x ), 0.0 ) : vec2( 0.0, q.y - lo.x < lo.y - q.y ? -1.0 : 1.0 );
			fNormal = normalize( vec3( dir * moulding * 0.7, 1.0 ) );
			float knob = 1.0 - smoothstep( 0.022, 0.03, length( vec2( abs( q.x ) - 0.09, q.y - 1.05 ) ) );
			fAlbedo = mix( fAlbedo, vec3( 0.55, 0.4, 0.18 ), knob );
			fMetal = knob;
			fRough = mix( 0.48, 0.3, knob );
			fAlbedo *= mix( 0.6, 1.0, smoothstep( 0.0, 0.35, q.y ) );
			return;
		}
	} else if ( type == 7 ) {
		float ribs = groove( q.y, 0.52, 0.016, fPixel.y );
		float fineRibs = groove( q.y, 0.13, 0.008, fPixel.y );
		fAlbedo = frame * ( 1.0 - 0.6 * ribs ) * ( 1.0 - 0.3 * fineRibs ) * mix( 0.62, 1.0, smoothstep( 0.0, 0.6, q.y ) );
		fNormal = vec3( 0.0, 0.0, 1.0 );
		fRough = 0.5;
		return;
	} else if ( type == 9 ) {
		// Leaded glass between stone mullions.
		float tracery = max( stripe( abs( q.x ), 0.0, 0.06, fPixel.x ) * step( q.y, oh - vOpen.z * 0.9 ), clamp( ( 0.09 - edge ) / fPixel.x + 0.5, 0.0, 1.0 ) );
		vec2 r = vec2( q.x + q.y, q.x - q.y ) / 0.22;
		vec2 id = floor( r );
		vec2 f = abs( fract( r ) - 0.5 );
		float lead = clamp( ( max( f.x, f.y ) - 0.44 ) * 0.22 / fPixel.x + 0.5, 0.0, 1.0 );
		float hue = hash31( vec3( id, cellSeed ) );
		vec3 glass = mix( vec3( 0.05, 0.09, 0.2 ), vec3( 0.22, 0.05, 0.04 ), step( 0.6, hue ) );
		glass = mix( glass, vec3( 0.2, 0.16, 0.05 ), step( 0.82, hue ) );
		float far = smoothstep( 0.05, 0.2, fPixel.x );
		fAlbedo = mix( glass * ( 1.0 - 0.8 * lead ), vec3( 0.07, 0.07, 0.09 ), far ) * 0.7;
		fEmit = glass * uNight * 0.35 * ( 1.0 - lead );
		fNormal = normalize( vec3( ( hue - 0.5 ) * 0.12, ( fract( hue * 9.0 ) - 0.5 ) * 0.12, 1.0 ) );
		fRough = 0.16;
		fGlass = 0.6;
		paintFrame( tracery, vec2( 0.0 ), vTrim.rgb * 0.8 );
		return;
	} else if ( type == 10 ) {
		// Belfry: slanted boards with darkness behind.
		float a = fract( q.y / 0.34 );
		float gap = smoothstep( 0.5, 0.62, a );
		fAlbedo = vec3( 0.17, 0.12, 0.08 ) * ( 1.0 - 0.9 * gap );
		fNormal = normalize( vec3( 0.0, 0.8 * ( 1.0 - gap ), 1.0 ) );
		fRough = 0.9;
		fAo = 0.5;
		return;
	} else {
		// Steel factory window.
		vec2 g = vec2( vCell.z / max( 2.0, floor( vCell.z / 0.45 ) ), 0.42 );
		vec2 id = floor( ( q + vec2( hw, 0.0 ) ) / g );
		pane = id.x + id.y * 7.0;
		mask = max( groove( q.x + hw, g.x, 0.035, fPixel.x ), groove( q.y, g.y, 0.035, fPixel.y ) );
		mask = max( mask, clamp( ( 0.05 - edge ) / fPixel.x + 0.5, 0.0, 1.0 ) );
		bevel = vec2( 0.0 );
		shadeInterior( p, s, R, cellSeed, -vOpen.x, oh + 1.0, 7.0, false );
		fAlbedo = mix( fAlbedo, vec3( 0.16, 0.17, 0.16 ), 0.35 + 0.5 * step( 0.8, hash31( vec3( id, cellSeed ) ) ) );
		fRough = 0.2;
	}

	if ( fGlass > 0.0 ) {
		// Old and new panes never sit perfectly flat: slightly different reflections per pane.
		float a = hash11( cellSeed * 11.0 + pane * 3.7 );
		float b = hash11( cellSeed * 13.0 + pane * 5.1 );
		float wobble = type < 3 || type == 11 ? 0.035 : 0.014;
		fNormal = normalize( vec3( ( a - 0.5 ) * wobble * 2.0 + 0.006 * sin( q.y * 5.0 + a * 9.0 ), ( b - 0.5 ) * wobble * 2.0 + 0.006 * sin( q.x * 6.0 + b * 9.0 ), 1.0 ) );
		fHit.z = max( fHit.z, R );
	}
	if ( mask > 0.0 ) {
		float keep = fHit.z;
		vec2 keepXy = fHit.xy;
		paintFrame( mask, bevel, frame );
		fAo = mix( fAo, recess, mask );
		fHit = mix( vec3( keepXy, keep ), vec3( q, R ), step( 0.5, mask ) );
	}
}

// Shutter position, reveal, dark pane and lamp only; same random choices as the full version.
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

void evaluateFacade() {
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

// Sunlight reaching the hit point: through the opening, then through the shadow map at the wall face.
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
