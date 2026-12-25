import { Color, DoubleSide, MeshStandardMaterial } from "three";

/** Configure translucent street furniture glass. */
export function createGlassMaterial(): MeshStandardMaterial {
  const material = new MeshStandardMaterial({
    color: new Color(0.61, 0.77, 0.74),
    roughness: 0.06,
    metalness: 0,
    transparent: true,
    opacity: 0.18,
    depthWrite: false,
    side: DoubleSide,
  });
  // Frosted canopy and clear vertical panes share the same breakable instance.
  material.onBeforeCompile = (shader) => {
    shader.vertexShader =
      "varying float vRoof;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\nvRoof = step(2.25, position.y);",
      );
    shader.fragmentShader =
      "varying float vRoof;\n" +
      shader.fragmentShader
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
       diffuseColor = mix(diffuseColor, vec4(.66, .86, .77, .68), vRoof);`,
        )
        .replace(
          "#include <roughnessmap_fragment>",
          "#include <roughnessmap_fragment>\nroughnessFactor += .34 * vRoof;",
        );
  };
  return material;
}
