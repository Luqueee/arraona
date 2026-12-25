import { DoubleSide, MeshStandardMaterial } from "three";

import { unmoved } from "../../chunk-mesh";
import { RAIL_VERTEX_PARS, RAIL_VERTEX, RAIL_FRAGMENT_PARS } from "./rail-shader";
import { after, blended } from "./shared";

/** Creates the blended railing material. */
export function createRail(fade: string): MeshStandardMaterial {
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
        `diffuseColor = vec4( vRailColor.rgb, railCoverage() * ${fade} );\nif ( diffuseColor.a < 0.004 ) discard;`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        "vec3 railSide = normalize( dFdx( - vViewPosition ) * dFdx( vRailUv.x ) + dFdy( - vViewPosition ) * dFdy( vRailUv.x ) + vec3( 1e-6 ) );\nnormal = normalize( normal + railSide * railTurn * 0.9 );",
      );
  };

  return rail;
}
