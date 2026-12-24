import {
  AddEquation,
  CustomBlending,
  DoubleSide,
  MeshDepthMaterial,
  MeshStandardMaterial,
  OneMinusSrcAlphaFactor,
  ShaderChunk,
  SrcAlphaFactor,
  type IUniform,
  type WebGLProgramParametersWithUniforms,
} from "three";
import {
  FACADE_FRAGMENT_PARS,
  FACADE_REFLECTION,
  FACADE_VERTEX,
  FACADE_VERTEX_PARS,
  LAYER_SCALE,
} from "./facade-shader";
import { unmoved } from "../chunk-mesh";
import type { BuildingTextures } from "./textures";

export interface BuildingMaterials {
  facade: MeshStandardMaterial;
  solid: MeshStandardMaterial;
  /** `solid`, dissolving with distance. */
  detail: MeshStandardMaterial;
  rail: MeshStandardMaterial;
  /** Shadow pass of everything but the railings. */
  depth: MeshDepthMaterial;
  /** Texels per side of the shadow map, so faces step back by as much as its filter reaches. */
  shadowMap: IUniform<number>;
  railDepth: MeshDepthMaterial;
  /** 0 by day, 1 with every lamp on. */
  night: IUniform<number>;
  dispose(): void;
}

/** Small parts dissolve between these distances, in metres. */
export const DETAIL_FADE = [60, 110] as const;
const FADE = `smoothstep( ${DETAIL_FADE[1].toFixed(1)}, ${DETAIL_FADE[0].toFixed(1)}, length( vViewPosition ) )`;

/** Moves faces along the sunlight, in the sun's orthographic view: lit ones back, the others a little forward. */
const SHADOW_STEP = /* glsl */ `
vec3 sunNormal = normalize( mat3( viewMatrix ) * normal );
float texel = 2.0 / ( projectionMatrix[ 0 ][ 0 ] * uShadowMap );
float slope = min( length( sunNormal.xy ) / max( abs( sunNormal.z ), 1e-3 ), 12.0 );
gl_Position.z += projectionMatrix[ 2 ][ 2 ] * ( sunNormal.z > 0.0 ? - 0.02 - 2.5 * texel * slope : 0.05 );
`;

const after = (chunk: string, code: string) => `#include <${chunk}>\n${code}`;

/** The sun loop, with the shadow lookup moved from the wall face to where the ray enters the opening. */
const SUN_LIGHTS = ShaderChunk.lights_fragment_begin.replace(
  "getSunLightInfo( sunLight, directLight );",
  "getSunLightInfo( sunLight, directLight );\n\t\tdirectLight.color *= facadeSun( directLight.direction );",
);
const SUN_SHADOW = ShaderChunk.shadowmap_pars_fragment.replace(
  "vSunShadowWorldPosition.xyz +",
  "vSunShadowWorldPosition.xyz + facadeShadowOffset +",
);

const SOLID_PARS = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray uLayerColor;
uniform sampler2DArray uLayerNormal;
uniform sampler2D uSigns;
uniform float uNight;
flat varying vec4 vSolidColor;
varying vec2 vSolidUv;
varying vec3 vSolidPosition;
vec3 solidNormal = vec3( 0.0, 0.0, 1.0 );
${LAYER_SCALE}
`;

const SOLID_SURFACE = /* glsl */ `
int layer = int( vSolidColor.a );
float solidRough = 0.8;
float solidMetal = 0.0;
diffuseColor.rgb = vSolidColor.rgb;
if ( layer < 9 ) {
	float s = 1.0 / LAYER_SCALE[ layer ];
	vec2 dx = dFdx( vSolidUv ) * s, dy = dFdy( vSolidUv ) * s;
	vec3 tex = textureGrad( uLayerColor, vec3( vSolidUv * s, vSolidColor.a ), dx, dy ).rgb * 2.0;
	vec3 nr = textureGrad( uLayerNormal, vec3( vSolidUv * s, vSolidColor.a ), dx, dy ).rgb;
	vec2 stainUv = vSolidPosition.xz * 0.11 + vSolidPosition.y * 0.05;
	float stain = textureGrad( uLayerColor, vec3( stainUv, 1.0 ), dFdx( stainUv ), dFdy( stainUv ) ).g * 2.0;
	diffuseColor.rgb *= mix( vec3( 1.0 ), tex, layer < 2 ? 0.8 : 1.0 ) * mix( 1.0, stain, layer == 6 ? 0.35 : 0.6 );
	solidNormal = vec3( nr.xy * 2.0 - 1.0, 1.0 );
	solidRough = clamp( nr.b, 0.4, 1.0 );
} else if ( layer == 254 ) {
	diffuseColor.rgb = texture2D( uSigns, vSolidUv * vec2( 1., 16. / 18. ) ).rgb * 0.9;
	totalEmissiveRadiance += diffuseColor.rgb * uNight * 0.05;
	solidRough = 0.45;
} else if ( layer == 253 ) {
	solidRough = 0.55;
	solidMetal = 0.2;
} else if ( layer == 252 ) {
	// Fan grille of an air conditioner; uv spans the front in metres from its centre.
	vec2 c = vSolidUv - vec2( -0.12, 0.0 );
	float r = length( c );
	float w = max( fwidth( r ), 1e-4 );
	float disc = clamp( ( 0.2 - r ) / w + 0.5, 0.0, 1.0 );
	float rings = smoothstep( 0.25, 0.75, abs( fract( r / 0.022 ) - 0.5 ) * 2.0 );
	rings = mix( rings, 0.5, smoothstep( 0.004, 0.014, w ) );
	diffuseColor.rgb *= mix( 1.0, 0.18 + 0.3 * rings, disc );
	solidRough = 0.5;
} else if ( layer == 248 || layer == 249 || layer == 250 ) {
	// Curtain wall: keep the storeys continuous around corners and across cadastral seams.
	vec2 grid = vec2( vSolidUv.x / 1.32, ( vSolidUv.y - 6.0 ) / 3.08 );
	// The Paraires elevation has two staggered strips between the outer bays.
	float u = vSolidUv.x;
	if ( layer == 249 && vSolidUv.y > 32.0 ) {
		grid.y += u < 4.4 || u > 13.2 ? 0.0 : u < 8.8 ? 0.21 : -0.13;
	}
	vec2 width = max( fwidth( grid ), vec2( 0.0001 ) );
	vec2 seam = abs( fract( grid + 0.5 ) - 0.5 );
	vec2 joint = clamp( ( vec2( 0.019, 0.009 ) - seam ) / width + 0.5, 0.0, 1.0 );
	float y = vSolidUv.y;
	float window = smoothstep( 0.24 - width.y, 0.24 + width.y, abs( fract( grid.y ) - 0.5 ) );
	if ( layer == 248 || y > 67.8 || y < 10.0 ) window = 1.0;
	if ( layer == 249 && y > 62.5 ) {
		window = ( u < 4.4 || ( u > 8.8 && u < 13.2 ) ) && y < 66.8 ? 1.0 : 0.13;
	}
	float room = fract( sin( dot( floor( grid ), vec2( 13.31, 78.17 ) ) ) * 4321.0 );
	vec3 glass = vSolidColor.rgb * ( 0.91 + 0.14 * room );
	diffuseColor.rgb = mix( vec3( 0.46, 0.51, 0.56 ), glass, window );
	diffuseColor.rgb *= 1.0 - 0.52 * max( joint.x, joint.y );
	solidMetal = mix( 0.28, 0.64, window );
	solidRough = mix( 0.42, 0.16, window );
	totalEmissiveRadiance += vec3( 0.56, 0.42, 0.26 ) * uNight * window * step( 0.79, room ) * ( 1.0 - joint.x );
} else if ( layer == 251 ) {
	float w = max( fwidth( vSolidUv.x ), 1e-4 ) / 0.22;
	float band = abs( fract( vSolidUv.x / 0.44 ) - 0.5 ) * 2.0;
	float stripe = mix( clamp( ( band - 0.5 ) / w + 0.5, 0.0, 1.0 ), 0.5, smoothstep( 0.6, 1.6, w ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.72, 0.68, 0.58 ), stripe );
	solidRough = 0.95;
}
`;

const SOLID_NORMAL = /* glsl */ `
if ( layer < 9 ) {
	vec3 q0 = dFdx( - vViewPosition ), q1 = dFdy( - vViewPosition );
	vec2 st0 = dFdx( vSolidUv ), st1 = dFdy( vSolidUv );
	vec3 q1perp = cross( q1, normal ), q0perp = cross( normal, q0 );
	vec3 T = q1perp * st0.x + q0perp * st1.x;
	vec3 B = q1perp * st0.y + q0perp * st1.y;
	float det = max( dot( T, T ), dot( B, B ) );
	float scale = det == 0.0 ? 0.0 : inversesqrt( det );
	normal = normalize( ( T * solidNormal.x + B * solidNormal.y ) * scale + normal * solidNormal.z );
}
`;

const RAIL_VERTEX_PARS = /* glsl */ `
attribute vec4 aRail;
attribute vec4 aColor;
flat varying vec4 vRail;
flat varying vec4 vRailColor;
varying vec2 vRailUv;
`;

const RAIL_VERTEX = /* glsl */ `
vRail = vec4( aRail.xy * 0.001, aRail.zw );
vRailColor = vec4( pow( aColor.rgb, vec3( 2.2 ) ), aColor.a );
vRailUv = uv;
`;

const RAIL_FRAGMENT_PARS = /* glsl */ `
flat varying vec4 vRail;
flat varying vec4 vRailColor;
varying vec2 vRailUv;
// Rounded shading direction across a bar, -1 to 1.
float railTurn = 0.0;

float railBand( float x, float c, float h, float w ) {
	return clamp( ( h - abs( x - c ) ) / w + 0.5, 0.0, 1.0 ) * min( 1.0, 2.0 * h / w );
}
float railRing( vec2 p, float r, float h, float w ) {
	return railBand( length( p ), r, h, w );
}
// Bars repeated every pitch, x measured from the nearest one; settles on their share once they merge.
float railBars( float x, float h, float pitch, float w ) {
	return mix( railBand( x, 0.0, h, w ), 2.0 * h / pitch, smoothstep( 0.4, 1.0, w / pitch ) );
}

float railCoverage() {
	vec2 p = vRailUv;
	vec2 size = vRail.xy;
	vec2 w = max( vec2( length( vec2( dFdx( p.x ), dFdy( p.x ) ) ), length( vec2( dFdx( p.y ), dFdy( p.y ) ) ) ), vec2( 1e-4 ) );
	float wm = max( w.x, w.y );
	int style = int( vRail.z + 0.5 );

	if ( style == 4 ) {
		// Yagi aerial: mast, boom and shortening elements.
		float x = p.x - 0.5 * size.x;
		float a = railBand( x, 0.0, 0.018, w.x );
		float top = size.y - 0.35;
		a = max( a, railBand( p.y, top, 0.012, w.y ) );
		float inBoom = step( top - 0.24, p.y ) * step( p.y, top + 0.24 );
		float span = 0.24 * ( 1.0 - 0.45 * p.x / size.x );
		a = max( a, railBand( fract( p.x / 0.16 ) * 0.16, 0.08, 0.006, w.x ) * inBoom * step( abs( p.y - top ), span ) );
		a = max( a, railBand( p.y, top - 0.75, 0.01, w.y ) * step( abs( x ), 0.35 ) );
		return a;
	}

	if ( p.y > size.y + w.y ) return 0.0;
	float handrail = railBand( p.y, size.y - 0.022, 0.022, w.y );
	if ( style == 3 ) {
		float post = railBand( fract( p.x / 1.2 ) * 1.2, 0.0, 0.02, w.x );
		return max( max( handrail, post ), 0.34 * clamp( ( size.y - p.y ) / w.y + 0.5, 0.0, 1.0 ) );
	}
	float foot = railBand( p.y, 0.07, 0.01, w.y );
	if ( style == 2 ) {
		float gap = ( size.y - 0.1 ) / 6.0;
		float line = railBars( fract( p.y / gap ) * gap - 0.5 * gap, 0.009, gap, w.y ) * step( p.y, size.y );
		float post = railBand( fract( p.x / 1.1 + 0.5 ) * 1.1, 0.55, 0.018, w.x );
		return max( max( handrail, line ), post );
	}
	if ( style == 5 ) {
		// Turned stone balusters.
		float pitch = size.x / max( 1.0, floor( size.x / 0.24 + 0.5 ) );
		float x = fract( p.x / pitch ) * pitch - 0.5 * pitch;
		float t = p.y / size.y;
		float belly = 0.035 + 0.05 * exp( -pow( ( t - 0.32 ) * 5.5, 2.0 ) ) + 0.03 * step( 0.86, t ) + 0.03 * step( t, 0.1 );
		railTurn = clamp( x / belly, -1.0, 1.0 );
		return max( railBars( x, belly, pitch, w.x ) * step( p.y, size.y ), railBand( p.y, size.y - 0.06, 0.06, w.y ) );
	}

	float pitch = size.x / max( 1.0, floor( size.x / 0.115 + 0.5 ) );
	float x = fract( p.x / pitch ) * pitch - 0.5 * pitch;
	railTurn = clamp( x / 0.008, -1.0, 1.0 ) * ( 1.0 - smoothstep( 0.004, 0.012, w.x ) );
	float bars = railBars( x, 0.0075, pitch, w.x ) * step( 0.02, p.y ) * step( p.y, size.y );
	float a = max( max( handrail, foot ), bars );
	float plain = a;
	float ornament = 1.0 - smoothstep( 0.012, 0.03, wm );
	if ( style == 1 && ornament > 0.0 ) {
		a = max( a, railBand( p.y, size.y - 0.17, 0.008, w.y ) );
		a = max( a, railBand( p.y, 0.26, 0.008, w.y ) );
		a = max( a, railRing( vec2( x, p.y - size.y + 0.107 ), 0.045, 0.006, wm ) );
		float wide = pitch * 2.0;
		vec2 c = vec2( fract( p.x / wide ) * wide - pitch, p.y - 0.165 );
		a = max( a, railRing( c, 0.078, 0.006, wm ) );
		a = max( a, railRing( vec2( abs( c.x ) - 0.036, c.y ), 0.032, 0.006, wm ) );
		// Cast collar halfway up every bar.
		a = max( a, clamp( ( 1.0 - length( vec2( x / 0.019, ( p.y - 0.58 * size.y ) / 0.035 ) ) ) * 0.019 / wm + 0.5, 0.0, 1.0 ) );
	}
	// Too small to resolve: a slightly denser band where the scrolls are.
	if ( style == 1 ) {
		float band = step( p.y, 0.26 ) + step( size.y - 0.17, p.y ) * step( p.y, size.y );
		a = mix( max( plain, 0.24 * band ), a, ornament );
	}
	return a;
}
`;

export function createMaterials(textures: BuildingTextures): BuildingMaterials {
  const night: IUniform<number> = { value: 0 };
  const uniforms = {
    uLayerColor: { value: textures.color },
    uLayerNormal: { value: textures.normal },
    uSigns: { value: textures.signs },
    uNight: night,
  };

  const facade = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
  facade.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace("#include <common>", after("common", FACADE_VERTEX_PARS))
      .replace("#include <project_vertex>", after("project_vertex", FACADE_VERTEX));
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", after("common", FACADE_FRAGMENT_PARS))
      .replace("#include <shadowmap_pars_fragment>", SUN_SHADOW)
      .replace(
        "#include <map_fragment>",
        "evaluateFacade();\ndiffuseColor.rgb = fAlbedo;\ntotalEmissiveRadiance += fEmit;",
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = fRough;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = fMetal;")
      .replace(
        "#include <normal_fragment_maps>",
        `vec3 facadeT = vec3( vWallNormal.z, 0.0, - vWallNormal.x );
normal = normalize( ( viewMatrix * vec4( facadeT * fNormal.x + vec3( 0.0, fNormal.y, 0.0 ) + vWallNormal * fNormal.z, 0.0 ) ).xyz );`,
      )
      .replace(
        "#include <lights_physical_fragment>",
        after(
          "lights_physical_fragment",
          "material.specularColorBlended = mix( material.specularColorBlended, vec3( 0.085 ), fGlass );",
        ),
      )
      .replace("#include <lights_fragment_begin>", SUN_LIGHTS)
      .replace("#include <lights_fragment_maps>", after("lights_fragment_maps", FACADE_REFLECTION));
  };

  const compileSolid = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace(
        "#include <common>",
        after(
          "common",
          "attribute vec4 aColor;\nflat varying vec4 vSolidColor;\nvarying vec2 vSolidUv;\nvarying vec3 vSolidPosition;",
        ),
      )
      .replace(
        "#include <project_vertex>",
        after(
          "project_vertex",
          "vSolidColor = vec4( pow( aColor.rgb, vec3( 2.2 ) ), floor( aColor.a * 255.0 + 0.5 ) );\nvSolidUv = uv;\nvSolidPosition = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;",
        ),
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", after("common", SOLID_PARS))
      .replace(
        "#include <map_fragment>",
        `#ifdef DETAIL_FADE\ndiffuseColor.a = ${FADE};\nif ( diffuseColor.a < 0.01 ) discard;\n#endif\n${SOLID_SURFACE}`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = solidRough;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = solidMetal;")
      .replace("#include <normal_fragment_maps>", SOLID_NORMAL);
  };
  const solid = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
  solid.onBeforeCompile = compileSolid;
  // Blended but flagged opaque: drawn once after the walls, without the extra passes that
  // post-processing spends on transparent objects.
  const blended = {
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: SrcAlphaFactor,
    blendDst: OneMinusSrcAlphaFactor,
  } as const;
  const detail = new MeshStandardMaterial({ roughness: 1, metalness: 0, ...blended });
  detail.defines = { ...detail.defines, DETAIL_FADE: "" };
  detail.onBeforeCompile = compileSolid;

  // Ironwork over ironwork needs no sorting, so it leaves the depth buffer alone.
  const rail = new MeshStandardMaterial({
    roughness: 0.62,
    metalness: 0,
    side: DoubleSide,
    depthWrite: false,
    ...blended,
  });
  rail.onBeforeCompile = (shader) => {
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace("#include <common>", after("common", RAIL_VERTEX_PARS))
      .replace("#include <project_vertex>", after("project_vertex", RAIL_VERTEX));
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", after("common", RAIL_FRAGMENT_PARS))
      .replace(
        "#include <map_fragment>",
        `diffuseColor = vec4( vRailColor.rgb, railCoverage() * ${FADE} );\nif ( diffuseColor.a < 0.004 ) discard;`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        "vec3 railSide = normalize( dFdx( - vViewPosition ) * dFdx( vRailUv.x ) + dFdy( - vViewPosition ) * dFdy( vRailUv.x ) + vec3( 1e-6 ) );\nnormal = normalize( normal + railSide * railTurn * 0.9 );",
      );
  };

  // Both faces of a wall cast. The far one alone lets a line of light through every inner corner, where what it
  // should cover starts right behind it. The near one steps back by what the filter reaches, or it would speckle itself.
  for (const material of [facade, solid, detail]) material.shadowSide = DoubleSide;
  const shadowMap: IUniform<number> = { value: 4096 };
  const depth = new MeshDepthMaterial();
  depth.onBeforeCompile = (shader) => {
    shader.uniforms.uShadowMap = shadowMap;
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace("#include <common>", after("common", "uniform float uShadowMap;"))
      .replace("#include <project_vertex>", after("project_vertex", SHADOW_STEP));
  };
  const railDepth = new MeshDepthMaterial({ side: DoubleSide });
  railDepth.onBeforeCompile = (shader) => {
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace("#include <common>", after("common", RAIL_VERTEX_PARS))
      .replace("#include <project_vertex>", after("project_vertex", RAIL_VERTEX));
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", after("common", RAIL_FRAGMENT_PARS))
      .replace(
        "#include <map_fragment>",
        "if ( railCoverage() < fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) + 0.02 ) discard;",
      );
  };

  return {
    facade,
    solid,
    detail,
    rail,
    depth,
    shadowMap,
    railDepth,
    night,
    dispose() {
      facade.dispose();
      solid.dispose();
      detail.dispose();
      rail.dispose();
      depth.dispose();
      railDepth.dispose();
      textures.color.dispose();
      textures.normal.dispose();
      textures.signs.dispose();
    },
  };
}
