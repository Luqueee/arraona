import { MeshStandardMaterial, type WebGLProgramParametersWithUniforms } from "three";

import { unmoved } from "../../chunk-mesh";
import { SOLID_PARS, SOLID_SURFACE, SOLID_NORMAL } from "./shaders";
import { after, blended, type BuildingUniforms } from "./shared";

/** Creates the shared solid and distance-fading detail materials. */
export function createSolid(uniforms: BuildingUniforms, fade: string) {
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
        `#ifdef DETAIL_FADE\ndiffuseColor.a = ${fade};\nif ( diffuseColor.a < 0.01 ) discard;\n#endif\n${SOLID_SURFACE}`,
      )
      .replace("#include <roughnessmap_fragment>", "float roughnessFactor = solidRough;")
      .replace("#include <metalnessmap_fragment>", "float metalnessFactor = solidMetal;")
      .replace("#include <normal_fragment_maps>", SOLID_NORMAL);
  };
  const solid = new MeshStandardMaterial({ roughness: 1, metalness: 0 });
  solid.onBeforeCompile = compileSolid;
  // Blended while opaque to avoid extra post-processing passes.
  const detail = new MeshStandardMaterial({ roughness: 1, metalness: 0, ...blended });
  detail.defines = { ...detail.defines, DETAIL_FADE: "" };
  detail.onBeforeCompile = compileSolid;

  return { solid, detail };
}
