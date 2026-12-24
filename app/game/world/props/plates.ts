import { BufferGeometry, Float32BufferAttribute, MeshDepthMaterial, MeshStandardMaterial } from "three";
import type { PlateSheet } from "../../signs/plateArt";
import { PLATE_CLEARANCE, PLATE_CODES, PLATE_GAP, PLATES_PER_POST } from "../../signs/plates";
import { FADE_FRAGMENT, INSTANCE_VERTEX, type Patch, patched, type PropUniforms } from "./materials";

/** From the axis of the pole to the face of the plates, metres: clear of the clamps of the model. */
const FACE = 0.08;
/** From the middle of a plate to the wall that holds it. */
const ARM = 0.42;

/** Front and back of every plate, unit squares that the shader makes as large as they are, and the arm. */
export function plateGeometry(): BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const parts: number[] = [];
  const index: number[] = [];
  const quad = (corners: number[][], normal: number[], slot: number, front: number) => {
    const first = positions.length / 3;
    for (const corner of corners) {
      positions.push(...corner);
      normals.push(...normal);
      parts.push(slot, front);
    }
    index.push(first, first + 1, first + 2, first, first + 2, first + 3);
  };
  for (let slot = 0; slot < PLATES_PER_POST; slot++) {
    // The front looks along -Z.
    quad(
      [
        [0.5, -0.5, 0],
        [-0.5, -0.5, 0],
        [-0.5, 0.5, 0],
        [0.5, 0.5, 0],
      ],
      [0, 0, -1],
      slot,
      1,
    );
    quad(
      [
        [-0.5, -0.5, 0],
        [0.5, -0.5, 0],
        [0.5, 0.5, 0],
        [-0.5, 0.5, 0],
      ],
      [0, 0, 1],
      slot,
      0,
    );
  }
  const slot = PLATES_PER_POST;
  quad(
    [
      [0, 1, -1],
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, -1],
    ],
    [0, 1, 0],
    slot,
    0,
  );
  quad(
    [
      [0, -1, 1],
      [0, -1, -1],
      [1, -1, -1],
      [1, -1, 1],
    ],
    [0, -1, 0],
    slot,
    0,
  );
  quad(
    [
      [1, -1, -1],
      [0, -1, -1],
      [0, 1, -1],
      [1, 1, -1],
    ],
    [0, 0, -1],
    slot,
    0,
  );
  quad(
    [
      [0, -1, 1],
      [1, -1, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    [0, 0, 1],
    slot,
    0,
  );
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("aPart", new Float32BufferAttribute(parts, 2));
  geometry.setIndex(index);
  return geometry;
}

const COUNT = PLATE_CODES.length + 1;

const VERTEX: readonly Patch[] = [
  [
    "common",
    /* glsl */ `#include <common>
${INSTANCE_VERTEX}
attribute vec2 aPart;
uniform vec4 uSizes[ ${COUNT} ];
uniform vec4 uCells[ ${COUNT} ];
varying vec3 vSpot;
varying vec4 vSize;
varying vec2 vCell;`,
  ],
  [
    "begin_vertex",
    /* glsl */ `
ivec3 number = ivec3( iTint + 0.5 );
vec4 one = uSizes[ number.x ], two = uSizes[ number.y ], three = uSizes[ number.z ];
float third = number.z > 0 ? three.y + ${PLATE_GAP} : 0.0;
float second = number.y > 0 ? two.y + ${PLATE_GAP} : 0.0;
vec3 middles = ${PLATE_CLEARANCE} + vec3( third + second + 0.5 * one.y, third + 0.5 * two.y, 0.5 * three.y );
vec3 transformed;
if ( aPart.x > 2.5 ) {
  float side = iState.z < 0.5 ? 0.0 : iState.z < 1.5 ? - 1.0 : 1.0;
  transformed = side == 0.0 ? vec3( 0.0 ) : vec3( side * position.x * ${ARM}, middles.x + position.y * 0.018, position.z * 0.018 );
  vSize = vec4( 0.0 );
  vCell = vec2( 0.0 );
  vSpot = vec3( 0.0 );
} else {
  int slot = int( aPart.x + 0.5 );
  int own = number[ slot ];
  vSize = uSizes[ own ];
  vec4 cell = uCells[ own ];
  vCell = cell.xy + cell.zw * ( 0.5 - position.xy );
  vSpot = vec3( position.xy * vSize.xy, aPart.y );
  transformed = vec3( vSpot.x, middles[ slot ] + vSpot.y, ${-FACE} );
}
vFade = iState.x;
vTint = iTint;`,
  ],
];

const PARS = /* glsl */ `#include <common>
uniform sampler2D uSheet;
uniform float uNight;
varying vec3 vSpot;
varying vec4 vSize;
varying vec2 vCell;
${FADE_FRAGMENT}
/** Metres beyond the edge of the plate, below zero on it. */
float beyond() {
  if ( vSize.x == 0.0 ) return - 1.0;
  vec2 half_ = vSize.xy * 0.5;
  vec2 p = abs( vSpot.xy );
  if ( vSize.z < 0.5 ) {
    vec2 q = p - half_ + 0.03;
    return length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) - 0.03;
  }
  if ( vSize.z < 1.5 ) return length( p ) - half_.x;
  if ( vSize.z > 3.5 ) return max( max( p.x, p.y ), ( p.x + p.y ) * 0.70711 ) - half_.x;
  float y = vSize.z < 2.5 ? vSpot.y : - vSpot.y;
  // Its corners are round.
  vec2 slope = normalize( vec2( vSize.y, half_.x ) );
  vec2 d = vec2( - y - half_.y, dot( vec2( p.x, y - half_.y ), slope ) ) + 0.035;
  float corner = min( length( vec2( p.x - half_.x + 0.061, y + half_.y - 0.035 ) ), length( vec2( p.x, y - half_.y + 0.074 ) ) );
  return max( max( d.x, d.y ) - 0.035, ( p.x > half_.x - 0.061 || y > half_.y - 0.074 ) && max( d.x, d.y ) > 0.0 ? corner - 0.036 : - 1.0 );
}`;

/** What the headlamps throw on the sheeting comes straight back to those who sit above them. */
const SHEETING = /* glsl */ `
#include <lights_physical_pars_fragment>
vec3 sheeting = vec3( 0.0 );
void RE_Direct_Sheeting( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight ) {
  RE_Direct_Physical( directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight );
  float back = smoothstep( 0.9, 0.995, dot( geometryViewDir, directLight.direction ) );
  reflectedLight.directDiffuse += directLight.color * sheeting * back * saturate( dot( geometryNormal, directLight.direction ) * 3.0 );
}
#undef RE_Direct
#define RE_Direct RE_Direct_Sheeting
`;

export function createPlateMaterials({ texture, sizes, cells }: PlateSheet, shared: PropUniforms) {
  const uniforms = {
    uTime: shared.uTime,
    uNight: shared.uNight,
    uSheet: { value: texture },
    uSizes: { value: sizes },
    uCells: { value: cells },
  };
  const lit = patched(new MeshStandardMaterial(), "props-plates", uniforms, VERTEX, [
    ["common", PARS],
    ["lights_physical_pars_fragment", SHEETING],
    [
      "map_fragment",
      /* glsl */ `
crossFade();
if ( beyond() > 0.0 ) discard;
bool front = vSpot.z > 0.5;
diffuseColor.rgb = front ? texture2D( uSheet, vCell ).rgb : vec3( 0.29, 0.3, 0.31 );
if ( front ) sheeting = diffuseColor.rgb * 0.9 * uNight;`,
    ],
    ["roughnessmap_fragment", "float roughnessFactor = front ? 0.42 : 0.5;"],
    ["metalnessmap_fragment", "float metalnessFactor = front ? 0.0 : 0.55;"],
  ]);
  const depth = patched(new MeshDepthMaterial(), "props-plates-depth", uniforms, VERTEX, [
    ["common", PARS],
    ["map_fragment", "crossFade();\nif ( beyond() > 0.0 ) discard;"],
  ]);
  return { lit, depth };
}
