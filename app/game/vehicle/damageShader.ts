/**
 * GLSL shared by everything that can be dented. `aHurt` holds bare metal, folds and broken glass or lamp, 0 to 1. A mesh
 * without the attribute reads zeros and looks whole.
 */
export const HURT_VERTEX = {
  common: `attribute vec4 aHurt;
varying vec3 vHurt;`,
  begin: "vHurt = aHurt.xyz;",
};

/** Smooth noise with a direction, from -0.5 to 0.5 on each axis. */
export const NOISE = `vec3 grainCell( vec3 p ) {
  p = fract( p * vec3( 0.1031, 0.1030, 0.0973 ) );
  p += dot( p, p.yxz + 33.33 );
  return fract( ( p.xxy + p.yxx ) * p.zyx ) - 0.5;
}
vec3 grainAt( vec3 p ) {
  vec3 i = floor( p );
  vec3 f = fract( p );
  f = f * f * ( 3.0 - 2.0 * f );
  return mix(
    mix( mix( grainCell( i ), grainCell( i + vec3( 1, 0, 0 ) ), f.x ), mix( grainCell( i + vec3( 0, 1, 0 ) ), grainCell( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( grainCell( i + vec3( 0, 0, 1 ) ), grainCell( i + vec3( 1, 0, 1 ) ), f.x ), mix( grainCell( i + vec3( 0, 1, 1 ) ), grainCell( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
    f.z );
}`;

/** Needs NOISE and the varying vSpot, the place on the car. */
export const HURT_FRAGMENT = `varying vec3 vHurt;
/** Share of the paint that is gone: long scratches at the edge of a contact, plain metal in its middle. */
float bareMetal() {
  if ( vHurt.x < 0.01 ) return 0.0;
  float scratches = grainAt( vSpot * vec3( 14.0, 260.0, 14.0 ) ).x * 0.8 + grainAt( vSpot * 7.0 ).y * 0.9;
  return smoothstep( 0.62, 0.8, vHurt.x * 0.66 + scratches );
}
/** Small creases between the folds that the mesh can show. */
vec3 creased( vec3 n ) {
  if ( vHurt.y < 0.01 ) return n;
  return normalize( n + vHurt.y * ( 0.45 * grainAt( vSpot * 9.0 ) + 0.16 * grainAt( vSpot * 31.0 ) ) );
}
/** x: how near a crack is, 0 to 1. y: a number for the splinter. */
vec2 cracked( float amount ) {
  vec2 p = vec2( vSpot.x + vSpot.z, vSpot.y ) * mix( 16.0, 46.0, amount );
  vec2 cell = floor( p );
  vec2 inside = fract( p );
  vec2 nearest = vec2( 0.0 );
  vec2 id = vec2( 0.0 );
  float best = 9.0;
  for ( int j = -1; j <= 1; j ++ ) for ( int i = -1; i <= 1; i ++ ) {
    vec2 step = vec2( i, j );
    vec2 to = step + grainCell( vec3( cell + step, 7.0 ) ).xy + 0.5 - inside;
    float d = dot( to, to );
    if ( d < best ) { best = d; nearest = to; id = cell + step; }
  }
  float edge = 9.0;
  for ( int j = -2; j <= 2; j ++ ) for ( int i = -2; i <= 2; i ++ ) {
    vec2 step = vec2( i, j );
    vec2 to = step + grainCell( vec3( cell + step, 7.0 ) ).xy + 0.5 - inside;
    vec2 across = to - nearest;
    if ( dot( across, across ) > 0.0001 ) edge = min( edge, dot( 0.5 * ( to + nearest ), normalize( across ) ) );
  }
  float width = max( 0.018, fwidth( p.y ) + fwidth( p.x ) ) * 0.6;
  // Seen from afar the cracks run together into a haze.
  float haze = clamp( width, 0.0, 0.32 );
  return vec2( max( haze, 1.0 - smoothstep( 0.0, width, edge ) ), fract( grainCell( vec3( id, 3.0 ) ).x + 0.5 ) );
}`;
