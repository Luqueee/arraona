import { MeshStandardMaterial } from "three";

import { unmoved } from "../../chunk-mesh";
import { FACADE_FRAGMENT_PARS, FACADE_REFLECTION, FACADE_VERTEX, FACADE_VERTEX_PARS } from "../facade-shader";
import { SUN_LIGHTS, SUN_SHADOW } from "./shaders";
import { after, type BuildingUniforms } from "./shared";

/** Creates the wall material with facade lighting and reflections. */
export function createFacade(uniforms: BuildingUniforms): MeshStandardMaterial {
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

  return facade;
}
