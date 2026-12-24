export const WINDOW_GLASS = `totalSpecular *= vFinish.y;
// Approximate the opposite aperture in car space. The reflected sightline
// moves across the glass with the viewer, without another scene render.
if ( dot( vCabinRay, vCabinRay ) > 0.01 ) {
  vec3 ray = normalize( vCabinRay );
  float side = smoothstep( 0.38, 0.63, abs( vSpot.x ) );
  float grazing = 1.0 - abs( dot( normal, normalize( vViewPosition ) ) );
  vec3 farSide = vSpot + ray * ( 2.0 * abs( vSpot.x ) / max( abs( ray.x ), 0.25 ) );
  float opening = smoothstep( 0.77, 0.86, farSide.y ) * ( 1.0 - smoothstep( 1.16, 1.31, farSide.y ) );
  opening *= smoothstep( 0.025, 0.095, abs( farSide.z - 0.35 ) );
  opening *= 1.0 - smoothstep( 0.76, 0.95, abs( farSide.z - 0.25 ) );
  float light = clamp( 2.4 * dot( totalDiffuse, vec3( 0.3, 0.6, 0.1 ) ), 0.055, 0.16 );
  // On steeply curved windows the opposite pane falls below the reflection.
  // Catch a softer strip of light along the near pillar as well.
  float pillar = vSpot.z - 0.56 * ( vSpot.y - 1.0 ) + 0.12 * ray.z;
  float edge = smoothstep( -0.22, -0.20, pillar ) * ( 1.0 - smoothstep( -0.20, -0.065, pillar ) );
  edge += 0.32 * ( 1.0 - smoothstep( 0.0, 0.009, abs( pillar + 0.235 ) ) );
  float sheen = opening * ( 0.8 + grazing ) + edge * ( 0.85 + grazing );
  totalSpecular += vec3( 0.68, 0.88, 1.0 ) * light * side * sheen;
  diffuseColor.a += side * ( 0.085 + 0.18 * grazing * grazing );
}
float glint = min( 1.0, max( totalSpecular.r, max( totalSpecular.g, totalSpecular.b ) ) ) * 0.6;
if ( vWindow > 0.5 && vFinish.x > 0.0 ) {
  // Both faces of a window reflect the sky. Lift the environment response
  // without amplifying direct sun or doubling Fresnel at grazing angles.
  float cosine = clamp( abs( dot( normal, normalize( vViewPosition ) ) ), 0.0, 1.0 );
  float fresnel = 0.04 + 0.96 * pow( 1.0 - cosine, 5.0 );
  // Upright side windows already catch the bright horizon.
  float baseReflectance = mix( 0.22, 0.085, vWindow - 1.0 );
  glint = mix( baseReflectance, 1.0, pow( 1.0 - cosine, 3.0 ) );
  totalSpecular += reflectedLight.indirectSpecular * ( glint / fresnel - 1.0 );
  diffuseColor.a = mix( diffuseColor.a, 0.42, (vWindow - 1.0) * (1.0 - vHurt.z) );
  totalSpecular *= vec3( 0.76, 0.94, 1.0 );
}
gl_FragColor = vec4( totalDiffuse * diffuseColor.a + totalSpecular, diffuseColor.a + ( 1.0 - diffuseColor.a ) * glint );`;
