import { FABRIC_LAYER, PRINT_LAYER, SHRUB_LAYER } from "./textures";

export const FURNITURE_CUTOUT = /* glsl */ `
float layer = floor( vSurface.z + 0.5 );
vec4 texel = texture( uColor, vec3( vSurface.xy, layer ) );
bool shrub = layer == ${SHRUB_LAYER}.0;
if ( shrub && texel.a < 0.42 ) discard;`;

export const FURNITURE_FRAGMENT = [
  [
    "map_fragment",
    /* glsl */ `
crossFade();
${FURNITURE_CUTOUT}
vec3 paint = mix( pow( vPaint.rgb, vec3( 2.2 ) ), vTint, vPaint.a );
diffuseColor.rgb = texel.rgb * paint;
if ( shrub ) {
  // Darker leaves inside the bush receive less transmitted light.
  transmitted = diffuseColor.rgb * vec3( 0.52, 0.56, 0.26 ) * mix( 0.7, 1.0, texel.g );
}
if ( layer == ${FABRIC_LAYER}.0 ) transmitted = diffuseColor.rgb * vPaint.a * 0.8;`,
  ],
  // The detail texture darkens dirt and wear; those spots are also less smooth.
  [
    "roughnessmap_fragment",
    "float roughnessFactor = clamp( vResponse.x + ( 0.75 - texel.g ) * 0.35, shrub ? 0.7 : 0.05, 1.0 );",
  ],
  ["metalnessmap_fragment", "float metalnessFactor = vResponse.y;"],
  [
    "normal_fragment_begin",
    /* glsl */ `
vec3 normal = normalize( vNormal );
if ( ! shrub && ! gl_FrontFacing ) normal = - normal;
vec3 relief = texture( uNormal, vec3( vSurface.xy, layer ) ).xyz * 2.0 - 1.0;
normal = perturb( - vViewPosition, normal, vSurface.xy, relief );
vec3 nonPerturbedNormal = normal;`,
  ],
  [
    "emissivemap_fragment",
    /* glsl */ `
if ( vGlow.x > 0.5 ) {
  float facing = saturate( dot( normal, normalize( vViewPosition ) ) );
  float lamp = vGlow.y * mix( 1.0, 0.22 + 0.82 * facing * facing, uNight );
  if ( vGlow.x < 1.5 ) totalEmissiveRadiance += vec3( 1.0, 0.68, 0.36 ) * ( 10.0 + 8.0 * facing ) * uNight;
  else if ( vGlow.x < 2.5 ) totalEmissiveRadiance += vec3( 1.0, 0.03, 0.012 ) * 3.6 * lamp;
  else if ( vGlow.x < 3.5 ) totalEmissiveRadiance += vec3( 1.0, 0.33, 0.015 ) * 3.6 * lamp;
  else if ( vGlow.x < 4.5 ) totalEmissiveRadiance += vec3( 0.03, 0.9, 0.42 ) * 3.0 * lamp;
  else if ( vGlow.x > 6.5 ) totalEmissiveRadiance += vec3( 0.03, 0.9, 0.42 ) * 2.4 * lamp;
  else if ( vGlow.x > 5.5 ) totalEmissiveRadiance += vec3( 1.0, 0.04, 0.015 ) * 2.4 * lamp;
  else if ( layer == ${PRINT_LAYER}.0 ) totalEmissiveRadiance += texel.rgb * 0.45 * uNight;
}`,
  ],
] as const;
