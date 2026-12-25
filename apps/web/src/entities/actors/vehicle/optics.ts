/** Stored in the spare byte of aPart. Brake lights can illuminate independently. */
export function opticalGain(name: string) {
  switch (name) {
    case "lamp_head":
      return 5;
    case "lamp_beam":
      return 1;
    case "lamp_tail":
      return 6;
    case "lamp_brake":
      return 3;
    default:
      return 0;
  }
}

/** Fixed to the lens in model space, not to the camera or the screen. */
export const OPTICAL_CORE = /* glsl */ `
float opticalCore( vec3 surfaceNormal, vec3 viewDirection ) {
  vec2 cell = abs( fract( vSpot.xy * vec2( 7.0, 10.0 ) + 0.5 ) - 0.5 );
  float core = 1.0 - smoothstep( 0.12, 0.54, length( cell ) );
  float facing = saturate( dot( surfaceNormal, normalize( viewDirection ) ) );
  return core * mix( 0.12, 1.0, facing * facing );
}`;
