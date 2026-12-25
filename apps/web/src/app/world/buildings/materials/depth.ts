import { DoubleSide, MeshDepthMaterial, type IUniform } from "three";

import { unmoved } from "../../chunk-mesh";
import { RAIL_VERTEX_PARS, RAIL_VERTEX, RAIL_FRAGMENT_PARS } from "./rail-shader";
import { SHADOW_STEP } from "./shaders";
import { after } from "./shared";

/** Creates the shadow materials and their shared shadow-map uniform. */
export function createDepth() {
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

  return { depth, railDepth, shadowMap };
}
