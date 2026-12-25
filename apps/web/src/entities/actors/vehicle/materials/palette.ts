import { CanvasTexture, Color, Matrix4, MeshStandardMaterial, type Texture, Vector3, Vector4 } from "three";

import * as Engine from "@arraona/engine";
import { runtime } from "@arraona/shared";

import { type RearView } from "../cabin";
import { OPTICAL_CORE } from "../optics";
import { CONTROLS, CONTROL_NORMAL, CONTROL_POSITION, OUTSIDE, shelter } from "./paint-material";
import { CABIN, CABIN_LIGHT, GLOW, PANES, surface, trimName } from "./palette-definitions";
import { panePalette, solidPalette } from "./palette-node";
import { SURFACE_DETAIL } from "./surface-detail";
import { WINDOW_GLASS } from "./window-glass";

type Shader = Parameters<MeshStandardMaterial["onBeforeCompile"]>[0];

/** The plain materials of one car as shader tables, so that everything rigid and opaque is a single draw call. */
export class Palette {
  readonly names: string[] = [];
  /** Colour and roughness. */
  readonly tint: { value: Vector4[] } = { value: [] };
  private readonly decals: Texture[] = [];
  /** Metalness, grain (-1 for dashboard, -2 and below for GLB maps), cabin light; opacity and reflection for panes. */
  readonly finish: { value: Vector3[] } = { value: [] };
  readonly glow: { value: Color[] } = { value: [] };
  /** Pose of each of CONTROLS against its place at rest. */
  readonly moves: { value: Matrix4[] } = { value: CONTROLS.map(() => new Matrix4()) };
  readonly backlight = { value: 0 };
  readonly optics = { value: 0 };
  private readonly lamps = new Map<string, { color: Color; shown: Color }>();

  /** Register a material by name and return its stable shader-table index. */
  index(material: MeshStandardMaterial) {
    const { color, roughness, metalness, map } = material;
    const name = trimName(material.name);
    const known = this.names.indexOf(name);
    if (known >= 0) return known;
    const [lamp, intensity] = GLOW[name] ?? ["#000000", 0];
    const shown = new Color(lamp).multiplyScalar(intensity);
    if (name in GLOW) this.lamps.set(name, { color: new Color(lamp), shown });
    const pane = PANES[name];
    const tint = new Vector4(color.r, color.g, color.b, roughness);
    // Keep the cabin side cool and dark rather than adding a milky veil over the road.
    if (name === "glass_inside") tint.set(color.r * 0.06, color.g * 0.16, color.b * 0.18, roughness);
    this.tint.value.push(tint);
    const grain = pane ? 0 : surface(name, map, this.decals);
    this.finish.value.push(
      pane
        ? new Vector3(...pane, 0)
        : new Vector3(metalness, grain, name === "mirror" ? -1 : CABIN.includes(name) ? CABIN_LIGHT : 0),
    );
    this.glow.value.push(shown);
    return this.names.push(name) - 1;
  }

  /** Set the intensity of a registered emissive material. */
  light(name: string, intensity: number) {
    const lamp = this.lamps.get(name);
    if (lamp) lamp.shown.copy(lamp.color).multiplyScalar(intensity);
  }

  /** Bind palette uniforms and common shader transformations. */
  private bind(shader: Shader) {
    shader.uniforms.uTint = this.tint;
    shader.uniforms.uFinish = this.finish;
    shader.uniforms.uGlow = this.glow;
    shader.uniforms.uMove = this.moves;
    shader.uniforms.uBacklight = this.backlight;
    shader.uniforms.uOptics = this.optics;
    this.bindVertex(shader);
    this.bindFragment(shader);
  }

  private bindVertex(shader: Shader) {
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec4 uTint[ ${this.names.length} ];
uniform vec3 uFinish[ ${this.names.length} ];
uniform vec3 uGlow[ ${this.names.length} ];
uniform mat4 uMove[ ${CONTROLS.length} ];
// Row of the tables; which control it moves with, from 1 up; how far it follows, 0-255.
attribute vec4 aPart;
attribute float aSky;
varying vec4 vTint;
varying vec3 vFinish;
varying vec4 vGlow;
varying vec3 vSpot;
varying vec2 vPartUv;
varying float vSky;
${Engine.HURT_VERTEX.common}`,
      )
      .replace("#include <beginnormal_vertex>", CONTROL_NORMAL)
      .replace(
        "#include <begin_vertex>",
        `${CONTROL_POSITION}
int part = int( aPart.x + 0.5 );
vTint = uTint[ part ];
vFinish = uFinish[ part ];
vGlow = vec4( uGlow[ part ], aPart.w );
vSpot = position;
vPartUv = uv;
vSky = aSky;
${Engine.HURT_VERTEX.begin}`,
      );
  }

  private bindFragment(shader: Shader) {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform sampler2D uPage;
uniform float uBacklight;
uniform float uOptics;
varying vec4 vTint;
varying vec3 vFinish;
varying vec4 vGlow;
varying vec3 vSpot;
varying vec2 vPartUv;
varying float vSky;
${Engine.NOISE}
${Engine.HURT_FRAGMENT}
${OPTICAL_CORE}`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = vTint.w;");
  }

  /** Call once every part has its index. A normal map applies where the UVs run; elsewhere they are constant. */
  solid(page: CanvasTexture, normalMap: Texture | null, rear?: RearView) {
    if (runtime.webgpu) return solidPalette(this, page, this.decals, normalMap, rear);
    const material = new MeshStandardMaterial({ normalMap });
    material.onBeforeCompile = (shader: Shader) => this.compileSolid(shader, page, rear);
    material.customProgramCacheKey = () => `car-solid-${this.names.length}-${this.decals.length}-${!!rear}`;
    return material;
  }

  private compileSolid(shader: Shader, page: CanvasTexture, rear?: RearView) {
    this.bind(shader);
    shader.uniforms.uPage = { value: page };
    // Static sampler indices work on WebGL 2 without splitting the merged car into draw calls.
    const maps = this.decals.map((map, i) => {
      shader.uniforms[`uDecal${i}`] = { value: map };
      return `if (abs(vFinish.y + ${i + 2}.0) < 0.5) diffuseColor.rgb *= texture2D(uDecal${i}, vPartUv).rgb;`;
    });
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>\n${maps.map((_, i) => `uniform sampler2D uDecal${i};`).join("\n")}`,
      )
      .replace(
        "#include <color_fragment>",
        `bool dashboard = abs(vFinish.y + 1.0) < 0.5;
vec3 page = dashboard ? texture2D( uPage, vPartUv ).rgb : vec3(1.0);
// Broken lamps are black holes; what is scraped outside the cabin turns grey.
diffuseColor.rgb = ( dashboard ? page * 0.8 : vTint.rgb ) * ( 1.0 - 0.8 * vHurt.z );
${maps.join("\n")}
if ( vFinish.z == 0.0 ) diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.16 ), 0.8 * bareMetal() );`,
      )
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = vFinish.x;")
      .replace("#include <normal_fragment_maps>", SURFACE_DETAIL)
      .replace(
        "#include <emissivemap_fragment>",
        `vec3 mask = vFinish.y < -1.5 ? diffuseColor.rgb : page;
totalEmissiveRadiance = vGlow.rgb * mask * ( 1.0 - vHurt.z );
if ( vGlow.w > 0.0 && ( uOptics > 0.0 || vGlow.w == 3.0 ) ) {
  totalEmissiveRadiance *= 1.0 + abs( uOptics ) * vGlow.w * opticalCore( normal, vViewPosition );
}`,
      )
      .replace(
        "#include <aomap_fragment>",
        `${shelter(`max( vFinish.z, 1.0 ) * ${OUTSIDE}`)}
if ( vFinish.z > 0.0 ) reflectedLight.indirectDiffuse += uBacklight * diffuseColor.rgb;`,
      );
    this.bindRear(shader, rear);
  }

  private bindRear(shader: Shader, rear?: RearView) {
    if (rear) {
      shader.uniforms.uRearView = rear.image;
      shader.uniforms.uSeated = rear.seated;
      shader.uniforms.uReverse = rear.reverse;
      shader.fragmentShader = `uniform sampler2D uRearView;
uniform bool uSeated;
uniform bool uReverse;
${shader.fragmentShader}`.replace(
        "#include <opaque_fragment>",
        `if ( uSeated && vFinish.z < 0.0 ) {
  vec2 rearUv = vPartUv;
  if ( uReverse ) rearUv.y = 0.5 + 0.5 * rearUv.y;
  vec3 street = texture2D( uRearView, rearUv ).rgb;
  outgoingLight = mix( street * vec3( 0.82, 0.88, 0.91 ), outgoingLight, 0.06 );
}
#include <opaque_fragment>`,
      );
    }
  }

  /** Create the transparent material after all parts have been indexed. */
  panes(rear?: RearView) {
    if (runtime.webgpu) return panePalette(this, this.names, rear);
    const inside = this.names.indexOf("glass_inside");
    const outside = this.names.indexOf("glass");
    const material = new MeshStandardMaterial({
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      metalness: 0,
    });
    material.onBeforeCompile = (shader: Shader) => this.compilePanes(shader, inside, outside, rear);
    material.customProgramCacheKey = () => `car-panes-${this.names.length}-${inside}-${outside}`;
    return material;
  }

  private compilePanes(shader: Shader, inside: number, outside: number, rear?: RearView) {
    this.bind(shader);
    shader.uniforms.uSeated = rear?.seated ?? { value: false };
    shader.vertexShader = shader.vertexShader
      .replace(
        "#include <common>",
        `#include <common>
uniform bool uSeated;
varying vec3 vCabinRay;
varying float vWindow;`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
vCabinRay = vec3( 0.0 );
float tint = max( smoothstep( 0.55, 0.85, abs( objectNormal.x ) ), smoothstep( 0.25, 0.95, position.z ) );
vWindow = part == ${outside} ? 1.0 + tint : ( part == ${inside} ? -1.0 : 0.0 );
// Both skins can face the driver on imported models. Keep door glass and lamp lenses.
bool windscreen = position.z < 0.0 && abs( objectNormal.z ) > abs( objectNormal.x );
if ( uSeated && windscreen && ( part == ${inside} || part == ${outside} ) ) {
  vFinish.xy = vec2( 0.0 );
} else if ( part == ${inside} ) {
  vec3 incident = normalize( mvPosition.xyz );
  vec3 reflected = reflect( incident, normalize( normalMatrix * objectNormal ) );
  float front = position.z < 0.0 ? smoothstep( 0.0, 0.12, objectNormal.z - abs( objectNormal.x ) ) : 0.0;
  vFinish.xy = mix( vFinish.xy, vec2( 0.012, 0.035 ), front );
  vCabinRay = ( reflected * mat3( modelViewMatrix ) ) * ( 1.0 - front );
}`,
      );
    this.compilePaneFragment(shader);
  }

  private compilePaneFragment(shader: Shader) {
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vCabinRay;
varying float vWindow;`,
      )
      .replace(
        "#include <color_fragment>",
        `if ( vFinish.x == 0.0 && vHurt.z <= 0.01 ) discard;
// Glass absorbs transmitted light, but scatters very little of it.
diffuseColor = vec4( vTint.rgb * (abs(vWindow) > 0.5 ? 0.035 : 1.0), vFinish.x );
if ( vHurt.z > 0.01 ) diffuseColor = mix( diffuseColor, vec4( 0.7, 0.76, 0.76, 0.85 ), cracked( vHurt.z ).x * smoothstep( 0.05, 0.4, vHurt.z ) );`,
      )
      .replace("#include <opaque_fragment>", WINDOW_GLASS)
      .replace("#include <premultiplied_alpha_fragment>", "");
  }
}
