import {
  type IUniform,
  MeshStandardMaterial,
  type Texture,
  type Vector4,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { unmoved } from "../chunk-mesh";

export const TEXTURES = {
  asphalt_c: "/textures/ground/asphalt_c.webp",
  asphalt_n: "/textures/ground/asphalt_n.jpg",
  cracks_c: "/textures/ground/cracks_c.webp",
  cracks_n: "/textures/ground/cracks_n.jpg",
  panot_c: "/textures/ground/panot_c.webp",
  panot_n: "/textures/ground/panot_n.jpg",
  stone_c: "/textures/ground/stone_c.webp",
  stone_n: "/textures/ground/stone_n.jpg",
  cobble_c: "/textures/ground/cobble_c.webp",
  cobble_n: "/textures/ground/cobble_n.jpg",
  concrete_c: "/textures/ground/concrete_c.webp",
  concrete_n: "/textures/ground/concrete_n.jpg",
  soil_c: "/textures/ground/soil_c.webp",
  soil_n: "/textures/ground/soil_n.jpg",
  grass_c: "/textures/ground/grass_c.webp",
  grass_n: "/textures/ground/grass_n.jpg",
  kerb_c: "/textures/ground/kerb_c.webp",
  kerb_n: "/textures/ground/kerb_n.jpg",
  covers_c: "/textures/ground/covers_c.webp",
  covers_n: "/textures/ground/covers_n.jpg",
  noise: "/textures/ground/noise.webp",
} as const;
export const TEXTURE_NAMES = Object.keys(TEXTURES) as (keyof typeof TEXTURES)[];
/** `symbols`: the sheet of the painted signs, white on black. */
export type TextureSet = Record<keyof typeof TEXTURES | "symbols", Texture>;

import type { GroundLayer as Layer } from "@arraona/engine";

const COMMON = /* glsl */ `
  uniform sampler2D uNoise;
  uniform sampler2D uSecondMap;
  uniform sampler2D uSecondNormal;
  uniform sampler2D uPhoto;
  uniform vec4 uPhotoFrame;
  /** The photograph already has the sunlight in it. */
  const float PHOTO_ALBEDO = 0.62;
  varying vec2 vGround;
  varying vec2 vPlan;
  varying vec4 vData;
  // Set by the colour block, read by the roughness and normal blocks further down.
  vec2 gSlope;
  float gRough;

  const mat2 TURN = mat2(0.8, 0.6, -0.6, 0.8);

  void blendIn(inout vec3 color, sampler2D map, sampler2D normals, vec2 p, mat2 turn, float amount) {
    vec2 uv = turn * p;
    vec3 n = texture2D(normals, uv).rgb;
    color = mix(color, texture2D(map, uv).rgb, amount);
    gSlope = mix(gSlope, (n.rg * 2.0 - 1.0) * turn, amount);
    gRough = mix(gRough, n.b, amount);
  }
  void first(out vec3 color, vec2 uv) {
    vec3 n = texture2D(normalMap, uv).rgb;
    color = texture2D(map, uv).rgb;
    gSlope = n.rg * 2.0 - 1.0;
    gRough = n.b;
  }
  // One random value per paving unit that fades to the average once units shrink below a pixel.
  float unitTone(vec2 id, vec2 p) {
    return textureGrad(uNoise, (id * vec2(37.0, 57.0) + 0.5) / 256.0, dFdx(p) * 0.2, dFdy(p) * 0.2).b;
  }
  float jointLine(float position, float width) {
    float w = fwidth(position);
    float d = abs(fract(position + 0.5) - 0.5);
    return (1.0 - smoothstep(width, width + w * 1.2, d)) * clamp(width * 2.5 / max(w, 1e-5), 0.0, 1.0);
  }
`;

/** Colour of each layer. Inputs: vGround, metres along the paving grid; vPlan, metres east and south. */
const COLOR: Record<Layer, string> = {
  asphalt: /* glsl */ `
    first(color, vGround / 4.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.35);
    blendIn(color, map, normalMap, vGround / 5.3 + 0.37, TURN, swap);
    // Older stretches have lost their binder and cracked.
    float aged = smoothstep(0.54, 0.68, wide.r * 0.6 + mid.r * 0.4 + (fine.b - 0.5) * 0.12);
    blendIn(color, uSecondMap, uSecondNormal, vGround / 3.0, transpose(TURN), aged * 0.85);
    color *= mix(0.74, 1.24, wide.g) * mix(0.9, 1.1, fine.r);
    float lane = abs(fract(vData.x) - 0.5);
    float streaks = 0.55 + 0.9 * texture2D(uNoise, vPlan / 9.0).r;
    float wheel = (1.0 - smoothstep(0.05, 0.15, abs(lane - 0.225))) * vData.y * streaks;
    float drip = (1.0 - smoothstep(0.0, 0.11, lane)) * vData.y * smoothstep(0.4, 0.8, mid.r + fine.g * 0.3);
    // Traffic polishes the aggregate and deposits warmer rubber and oil in the wheel paths.
    color *= 1.0 - 0.3 * wheel - 0.22 * drip;
    color *= mix(vec3(1.0), vec3(0.96, 0.95, 0.92), wheel * 0.45 + drip * 0.3);
    float exposed = smoothstep(0.12, 0.42, length(gSlope));
    gRough = clamp(gRough * 0.25 + 0.72 + 0.035 * exposed - 0.07 * wheel - 0.08 * drip, 0.0, 1.0);
    gSlope *= 1.0 - 0.3 * wheel;
  `,
  panot: /* glsl */ `
    first(color, vGround / 2.0);
    vec2 forecourt = vPlan - vec2(235.27, -941.02);
    if (abs(dot(forecourt, vec2(.866, .5))) < 21. && abs(dot(forecourt, vec2(.5, -.866)) - 3.) < 5.)
      color *= vec3(1.33, .77, .63);
    if (abs(vPlan.y + 713.) < 41. && abs(vPlan.x + 741. - .095 * (vPlan.y + 713.)) < 6.)
      color *= vec3(1.31, .76, .58);
    vec2 unit = floor(vGround / 0.2);
    float tone = unitTone(unit, vGround);
    color *= mix(0.84, 1.16, tone) * mix(0.8, 1.16, mid.r) * mix(0.88, 1.1, wide.g);
    // A few replaced tiles are still pale.
    color *= 1.0 + 0.22 * smoothstep(0.74, 0.78, tone) * step(0.5, wide.r);
    // Dirt collects in the joints rather than uniformly over the raised tile faces.
    float joint = max(jointLine(vGround.x / 0.2, 0.012), jointLine(vGround.y / 0.2, 0.012));
    color *= 1.0 - joint * mix(0.1, 0.24, mid.g);
    // Spilled drinks, then trodden chewing gum.
    float stain = smoothstep(0.62, 0.78, fine.r * 0.55 + mid.g * 0.45);
    color *= mix(vec3(1.0), vec3(0.68, 0.66, 0.63), stain);
    vec2 cell = floor(vPlan / 0.45);
    vec2 random = fract(sin(vec2(dot(cell, vec2(127.1, 311.7)), dot(cell, vec2(269.5, 183.3)))) * 43758.5453);
    float gum = length(vPlan / 0.45 - cell - 0.2 - 0.6 * random) * 0.45;
    float gumSize = 0.008 + 0.014 * random.x;
    float blur = fwidth(vPlan.x) + fwidth(vPlan.y);
    gum = (1.0 - smoothstep(gumSize, gumSize + 0.004 + blur, gum)) * step(0.62, random.y) * (1.0 - smoothstep(0.01, 0.03, blur));
    color *= 1.0 - 0.45 * gum;
    gRough = clamp(gRough - 0.12 * stain + 0.05 * joint, 0.0, 1.0);
  `,
  stone: /* glsl */ `
    first(color, vGround / 2.4);
    // Passeig de la Plaça Major, west of the service lane. Only pedestrian stone reaches this block.
    const mat2 paving = mat2(1.0, 0.065, -0.065, 1.0);
    const vec2 size = vec2(0.6, 0.4);
    vec2 grid = paving * vPlan;
    vec2 footprint = fwidth(grid);
    bool passeig = vPlan.y >= 5.0 && vPlan.y < 154.0 && grid.x >= 143.0 && grid.x < 170.0;
    if (passeig) {
      // Signed distance to the joint in metres. Widen subpixel bevels but reduce their contrast.
      vec2 cell = grid / size;
      vec2 offset = (fract(cell + 0.5) - 0.5) * size;
      vec2 width = 0.006 + 0.5 * footprint;
      vec2 t = clamp(offset / width, -1.0, 1.0);
      vec2 groove = (1.0 - t * t) * (0.006 / width);
      float joint = max(groove.x, groove.y);
      float slab = unitTone(floor(cell), grid);
      float detail = 1.0 - smoothstep(0.08, 0.4, max(footprint.x, footprint.y));
      color = vec3(0.46, 0.455, 0.445) * (1.0 + 0.22 * (slab - 0.5) * detail);
      color *= mix(0.86, 1.12, fine.r) * (1.0 - 0.50 * joint);
      // The bevel faces into the joint. Replace the staggered stone normal, not just its colour.
      gSlope = (-0.65 * t * groove) * paving + (fine.gb - 0.5) * 0.045;
      gRough = 0.84 + 0.1 * joint;
    } else {
      float row = floor(vGround.y / 0.4);
      vec2 unit = vec2(floor((vGround.x + mod(row + 1.0, 2.0) * 0.3) / 0.6), row);
      float tone = unitTone(unit, vGround * 0.4);
      color *= mix(0.78, 1.22, tone) * mix(0.84, 1.12, mid.r) * mix(0.9, 1.08, wide.g);
      float stain = smoothstep(0.62, 0.8, fine.r * 0.5 + mid.g * 0.5);
      color *= mix(vec3(1.0), vec3(0.74, 0.72, 0.68), stain);
      gRough = clamp(gRough - 0.1 * stain, 0.0, 1.0);
    }
  `,
  cobble: /* glsl */ `
    first(color, vGround / 2.02);
    color *= mix(0.72, 1.3, mid.r) * mix(0.85, 1.12, fine.g) * mix(0.9, 1.1, wide.g);
  `,
  concrete: /* glsl */ `
    first(color, vGround / 3.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.3);
    blendIn(color, map, normalMap, vGround / 4.1 + 0.37, TURN, swap);
    color *= mix(0.7, 1.22, mid.r) * mix(0.84, 1.12, fine.r) * mix(0.88, 1.1, wide.g);
    float joint = max(jointLine(vGround.x / 3.0, 0.0012), jointLine(vGround.y / 3.0, 0.0012));
    color *= 1.0 - 0.6 * joint;
    float stain = smoothstep(0.6, 0.8, fine.g * 0.45 + mid.b * 0.25 + wide.r * 0.3);
    color *= mix(vec3(1.0), vec3(0.74, 0.71, 0.67), stain);
    gRough = clamp(gRough * 0.3 + 0.62, 0.0, 1.0);
  `,
  soil: /* glsl */ `
    first(color, vGround / 2.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.35);
    blendIn(color, map, normalMap, vGround / 2.9 + 0.37, TURN, swap);
    color *= mix(0.76, 1.2, mid.r) * mix(0.88, 1.1, fine.r);
    // Leaf litter and damp patches.
    color = mix(color, color * vec3(0.7, 0.72, 0.68), smoothstep(0.55, 0.75, fine.g * 0.5 + wide.r * 0.5));
    gRough = clamp(gRough * 0.3 + 0.7, 0.0, 1.0);
  `,
  grass: /* glsl */ `
    first(color, vGround / 2.0);
    float swap = smoothstep(0.42, 0.58, mid.g + (fine.b - 0.5) * 0.35);
    blendIn(color, map, normalMap, vGround / 2.7 + 0.37, TURN, swap);
    color *= mix(0.72, 1.3, mid.r) * mix(0.85, 1.15, fine.r);
    // Lawns here dry out in patches.
    float dry = smoothstep(0.48, 0.74, mid.b * 0.35 + wide.r * 0.65);
    color = mix(color, vec3(dot(color, vec3(0.4, 0.5, 0.1))) * vec3(1.55, 1.25, 0.62), dry * 0.75);
    // Dry blades scatter light more diffusely than the darker, fresher patches.
    gRough = clamp(gRough * 0.25 + 0.72 + 0.045 * dry, 0.0, 1.0);
  `,
  kerb: /* glsl */ `
    first(color, vGround);
    float stone = floor(vGround.x);
    float tone = texture2D(uNoise, vec2(stone * 0.377, 0.31 + floor(vPlan.x / 40.0) * 0.17)).b;
    color *= mix(0.78, 1.2, tone) * mix(0.85, 1.1, mid.r);
    color *= 1.0 - 0.7 * jointLine(vGround.x, 0.004);
    // Tyres and splashes darken the face, most of all at the foot.
    float face = smoothstep(0.16, 0.18, vGround.y);
    color *= mix(1.0, 1.0 - 0.28 * smoothstep(0.21, 0.31, vGround.y + fine.r * 0.06), face);
    gRough = clamp(gRough, 0.0, 1.0);
  `,
  apron: /* glsl */ `
    // Land out of reach: the photograph from the air, which gives way to soil where one comes close to it.
    first(color, vGround / 6.0);
    float swap = smoothstep(0.42, 0.58, mid.g);
    blendIn(color, map, normalMap, vGround / 9.1 + 0.37, TURN, swap);
    float near = 1.0 - smoothstep(20.0, 160.0, length(vViewPosition));
    color = mix(vec3(dot(color, vec3(0.333))), color, 0.5) * mix(0.65, 1.1, wide.g) * mix(0.75, 1.15, mid.r);
    vec2 seen = (vPlan - uPhotoFrame.xy) / uPhotoFrame.zw;
    vec3 photo = texture2D(uPhoto, vec2(seen.x, 1.0 - seen.y)).rgb * PHOTO_ALBEDO;
    color = mix(photo, color, near * 0.75);
    gSlope *= 0.6 * near;
    gRough = 0.95;
  `,
  marking: /* glsl */ `
    first(color, vPlan / 4.0);
    float grit = texture2D(uNoise, vPlan / 1.3).b;
    float crumb = texture2D(uNoise, vPlan.yx / 0.31).g;
    float edge = vData.x - abs(vGround.y);
    float soft = fwidth(vGround.y) + 0.002;
    // On signs vGround is the place in their sheet.
    float shape = texture2D(uSecondMap, vGround).r;
    if (vData.w > 4.5 && vData.w < 6.5) {
      // Four studs per 20 cm panot, or continuous ribs pointing across the street.
      vec2 pad = fract(vGround * 20.0) - 0.5;
      float d = vData.w < 5.5 ? length(pad) : abs(pad.y);
      float detail = 1.0 - smoothstep(0.008, 0.032, max(fwidth(vGround.x), soft));
      float ridge = (1.0 - smoothstep(0.18, 0.33, d)) * detail;
      float seam = max(jointLine(vGround.x * 5.0, 0.012), jointLine(vGround.y * 5.0, 0.012));
      color = vec3(0.19, 0.185, 0.17) * (0.72 + 0.36 * grit + 0.24 * mid.r);
      color *= 1.0 - 0.46 * seam + 0.25 * ridge - 0.28 * detail * (1.0 - smoothstep(0.0, 0.1, abs(d - 0.32)));
      gRough = 0.87;
      gSlope *= 0.3;
    } else if (abs(vData.w - 1.0) > 0.5) {
      bool sign = vData.w > 7.5;
      float tint = sign ? vData.w - 8.0 : vData.w;
      float lane = abs(fract(vData.y) - 0.5);
      float wheel = (1.0 - smoothstep(0.05, 0.15, abs(lane - 0.225))) * vData.z;
      float wear = 0.16 + 0.13 * wheel + 0.26 * (mid.r - 0.45) + 0.12 * (wide.g - 0.5);
      float cover = smoothstep(wear - 0.07, wear + 0.13, grit * 0.55 + crumb * 0.45);
      cover *= sign ? smoothstep(0.35, 0.65, shape - 0.08 * crumb) : smoothstep(-soft, soft, edge - 0.012 * crumb);
      float relief = clamp(dot(color, vec3(2.6)), 0.7, 1.15);
      vec3 paint = tint < 1.0 ? vec3(0.62, 0.615, 0.59) : tint < 2.5 ? vec3(0.62, 0.36, 0.035) : tint < 3.5 ? vec3(0.03, 0.13, 0.42) : vec3(0.42, 0.05, 0.035);
      color = paint * relief * mix(0.82, 1.0, grit) * (1.0 - 0.14 * wheel);
      diffuseColor.a = cover * 0.95;
      gRough = 0.72;
      gSlope *= 0.7;
    } else {
      edge = min(edge, vData.y - abs(vGround.x)) - 0.02 * (grit - 0.5);
      float inside = smoothstep(-soft, soft, edge);
      float seal = 1.0 - smoothstep(0.035, 0.05 + soft, edge);
      seal *= smoothstep(0.3, 0.45, grit + 0.2 * vData.z);
      color *= mix(0.42, 0.85, vData.z) * mix(0.85, 1.15, mid.g);
      color = mix(color, vec3(0.018), seal * 0.85);
      gRough = mix(0.9, 0.82, seal);
      diffuseColor.a = inside * mix(0.86, 0.95, seal);
    }
  `,
  cover: /* glsl */ `
    vec4 iron = texture2D(map, vGround);
    first(color, vGround);
    diffuseColor.a = iron.a;
    color *= mix(0.8, 1.15, mid.r);
  `,
  parkPlaza: /* glsl */ `
    first(color, vGround / 2.4);
    vec2 p = vGround;
    float band = 1.0 - smoothstep(0.16, 0.20, abs(mod(p.x + 2.0, 4.0) - 2.0));
    float joints = max(jointLine(p.x / 0.4, 0.009), jointLine(p.y / 0.4, 0.009));
    color = mix(vec3(0.48, 0.22, 0.17), vec3(0.67, 0.62, 0.53), band);
    color *= mix(0.83, 1.13, fine.r) * (1.0 - joints * 0.24);
    // Cycle track on the avenue side of the square.
    float line = abs(p.x - 269.0);
    float paint = min(abs(line - 1.35), mod(p.y, 2.0) < 1.0 ? line : 2.0);
    color = mix(color, vec3(0.76, 0.73, 0.65), 1.0 - smoothstep(0.034, 0.034 + fwidth(p.x), paint));
    gRough = 0.87;
  `,
  parkBlue: /* glsl */ `
    first(color, vGround / 2.4);
    color = vec3(0.035, 0.105, 0.30) * mix(0.85, 1.12, fine.r);
    gSlope *= 0.15;
    gRough = 0.76;
  `,
  parkWall: /* glsl */ `
    first(color, vGround / 2.4);
    vec2 p = vGround;
    float row = floor(p.y / 0.34);
    float stagger = (unitTone(vec2(row, 2.0), p) - 0.5) * 0.55;
    float mortar = max(jointLine(p.y / 0.34 + 0.035 * (fine.r - 0.5), 0.025),
                       jointLine((p.x + stagger) / 0.55 + 0.035 * (fine.g - 0.5), 0.025));
    float tone = unitTone(vec2(floor((p.x + stagger) / 0.55), row), p);
    color = vec3(0.43, 0.34, 0.23) * mix(0.72, 1.26, tone) * mix(0.82, 1.18, fine.r);
    color = mix(color, vec3(0.27, 0.24, 0.19), mortar * 0.65);
    gRough = 0.94;
  `,
};

/** Photograph of the map from the air. */
export interface Photo {
  map: IUniform<Texture>;
  /** x and z of its north-west corner, width and height, metres. */
  frame: IUniform<Vector4>;
}

function patch(layer: Layer, textures: TextureSet, photo: Photo) {
  const decal = layer === "marking" || layer === "cover";
  return (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uNoise = { value: textures.noise };
    shader.uniforms.uSecondMap = { value: layer === "marking" ? textures.symbols : textures.cracks_c };
    shader.uniforms.uSecondNormal = { value: textures.cracks_n };
    shader.uniforms.uPhoto = photo.map;
    shader.uniforms.uPhotoFrame = photo.frame;
    shader.vertexShader = unmoved(shader.vertexShader)
      .replace(
        "#include <common>",
        `#include <common>
        attribute vec4 data;
        varying vec2 vGround;
        varying vec2 vPlan;
        varying vec4 vData;`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        vGround = uv;
        vPlan = ( modelMatrix * vec4( position, 1.0 ) ).xz;
        vData = ${layer === "asphalt" || decal ? "data" : "vec4(0.0)"};`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <clipping_planes_pars_fragment>", `#include <clipping_planes_pars_fragment>\n${COMMON}`)
      .replace(
        "#include <map_fragment>",
        /* glsl */ `
        vec3 color;
        // Same tileable noise at three scales, none a multiple of another or of a paving unit.
        vec3 wide = texture2D(uNoise, vPlan / 173.0).rgb;
        vec3 mid = texture2D(uNoise, vPlan.yx / 47.0 + 0.31).rgb;
        vec3 fine = texture2D(uNoise, vPlan / 6.7 + 0.63).rgb + texture2D(uNoise, TURN * vPlan / 9.3).gbr;
        fine = clamp(fine * 0.75 - 0.25, 0.0, 1.0);
        ${COLOR[layer]}
        diffuseColor.rgb *= color;`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = roughness * gRough;")
      .replace(
        "#include <normal_fragment_maps>",
        /* glsl */ `
        ${
          layer === "stone"
            ? /* glsl */ `
        // Project east/south onto the mesh's local paving axes.
        if (passeig) {
          vec3 tilt = mat3(viewMatrix) * vec3(gSlope.x, 0.0, gSlope.y);
          gSlope = vec2(dot(tilt, tbn[0]), dot(tilt, tbn[1]));
        }`
            : ""
        }
        vec2 slope = gSlope * normalScale;
        normal = normalize(tbn * vec3(slope, sqrt(max(0.05, 1.0 - dot(slope, slope)))));`,
      );
    if (layer !== "apron") return;
    // The land ends in the haze, however clear the air is.
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <fog_fragment>",
      /* glsl */ `#include <fog_fragment>
      vec2 toEdge = min(vPlan - uPhotoFrame.xy, uPhotoFrame.xy + uPhotoFrame.zw - vPlan);
      gl_FragColor.rgb = mix(fogColor, gl_FragColor.rgb, smoothstep(0.0, 900.0, min(toEdge.x, toEdge.y)));`,
    );
  };
}

export function createMaterial(layer: Layer, textures: TextureSet, photo: Photo): MeshStandardMaterial {
  const image =
    layer === "marking"
      ? "asphalt"
      : layer === "cover"
        ? "covers"
        : layer === "apron"
          ? "soil"
          : layer === "parkPlaza" || layer === "parkWall" || layer === "parkBlue"
            ? "stone"
            : layer;
  const decal = layer === "marking" || layer === "cover";
  const material = new MeshStandardMaterial({
    map: textures[`${image}_c`],
    normalMap: textures[`${image}_n`],
    metalness: layer === "cover" ? 0.35 : 0,
    roughness: 1,
    transparent: decal,
    depthWrite: !decal,
    polygonOffset: decal || layer === "kerb",
    polygonOffsetFactor: -1,
    polygonOffsetUnits: decal ? -4 : -2,
  });
  material.onBeforeCompile = patch(layer, textures, photo);
  material.customProgramCacheKey = () => `ground-${layer}`;
  return material;
}
