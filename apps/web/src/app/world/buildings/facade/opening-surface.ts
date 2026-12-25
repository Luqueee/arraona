export const OPENING_SURFACE = /* glsl */ `// Sash of w x h centred on x, standing on y = 0. Returns frame coverage and sets the bevel.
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

`;
