import type { WebGLProgramParametersWithUniforms } from "three";

import type { GroundLayer as Layer } from "@arraona/engine";

import { unmoved } from "../../chunk-mesh";
import { COMMON } from "../surface-shader";
import { DETAIL_COLORS } from "./detail-colors";
import { SURFACE_COLORS } from "./surface-colors";
import type { Photo, TextureSet } from "./textures";

const COLOR: Record<Layer, string> = { ...SURFACE_COLORS, ...DETAIL_COLORS };

/** Adds ground coordinates to the vertex shader. */
function groundVertex(source: string, data: boolean) {
  return unmoved(source)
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
        vData = ${data ? "data" : "vec4(0.0)"};`,
    );
}

/** Patches a surface shader while preserving its shared uniforms. */
export function patch(layer: Layer, textures: TextureSet, photo: Photo) {
  const decal = layer === "marking" || layer === "cover";
  return (shader: WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uNoise = { value: textures.noise };
    shader.uniforms.uSecondMap = { value: layer === "marking" ? textures.symbols : textures.cracks_c };
    shader.uniforms.uSecondNormal = { value: textures.cracks_n };
    shader.uniforms.uPhoto = photo.map;
    shader.uniforms.uPhotoFrame = photo.frame;
    shader.vertexShader = groundVertex(shader.vertexShader, layer === "asphalt" || decal);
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
