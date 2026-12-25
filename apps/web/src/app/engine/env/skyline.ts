import { BackSide, CylinderGeometry, Float32BufferAttribute, Mesh, MeshBasicMaterial } from "three";

const WALL_SEGMENTS = 192;
/** Segments of equal height; a different height in each one would mirror a row of spikes on the paint of a car. */
const WALL_BLOCK = 6;
export const WALL_RADIUS = 300;

/**
 * Skyline seen from the middle of a street. Without it every surface would see the full sky dome, which turns shade
 * blue and flat and fills reflections with a bright horizon no one can see from between buildings.
 */
export function makeSkyline(night: { value: number }): Mesh<CylinderGeometry, MeshBasicMaterial> {
  const geometry = new CylinderGeometry(WALL_RADIUS, WALL_RADIUS, 1, WALL_SEGMENTS, 1, true);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const block = Math.floor(((i % (WALL_SEGMENTS + 1)) % WALL_SEGMENTS) / WALL_BLOCK);
    const height = 95 + 45 * Math.sin(block * 2.4) * Math.sin(block * 0.7 + 1);
    position.setY(i, i <= WALL_SEGMENTS ? height : -6);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(new Float32Array(position.count * 3), 3));
  const material = new MeshBasicMaterial({ vertexColors: true, side: BackSide });
  // Small bright sources in the reflection probe, not a second specular layer on the paint.
  material.onBeforeCompile = (shader) => {
    shader.uniforms.streetNight = night;
    shader.vertexShader = `varying vec3 streetPosition;\n${shader.vertexShader}`.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
       streetPosition = position;`,
    );
    shader.fragmentShader =
      `uniform float streetNight;\nvarying vec3 streetPosition;\n${shader.fragmentShader}`.replace(
        "#include <opaque_fragment>",
        `vec3 ray = normalize(streetPosition);
       float azimuth = atan(ray.z, ray.x);
       // Eight warm street lights and wider windows give curved panels edges to reflect.
       vec2 delta = vec2(fract(azimuth * (4.0 / PI) + 0.5) - 0.5, ray.y - 0.126 - 0.035 * sin(azimuth * 3.0));
       float radius = length(delta);
       float lamp = 1.0 - smoothstep(0.004, 0.015, radius);
       float halo = 1.0 - smoothstep(0.01, 0.085, radius);
       vec2 windowEdge = abs(vec2(fract(azimuth * (12.0 / PI)) - 0.5, ray.y - 0.055));
       float shop = 1.0 - smoothstep(0.8, 1.0, max(windowEdge.x * 4.0, windowEdge.y * 28.0));
       float frontage = smoothstep(-0.45, 0.7, cos(5.0 * azimuth));
       outgoingLight += streetNight * (vec3(8.5, 5.7, 3.1) * (lamp + 0.006 * halo)
                     + vec3(0.12, 0.15, 0.2) * shop * frontage);
       #include <opaque_fragment>`,
      );
  };
  return new Mesh(geometry, material);
}
