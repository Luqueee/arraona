import { BackSide, CylinderGeometry, Float32BufferAttribute, Mesh } from "three";
import { MeshBasicNodeMaterial } from "three/webgpu";
import {
  abs,
  atan,
  cos,
  float,
  fract,
  max,
  normalize,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vertexColor,
} from "three/tsl";

const WALL_SEGMENTS = 192;
/** Segments of equal height; a different height in each one would mirror a row of spikes on the paint of a car. */
const WALL_BLOCK = 6;
export const WALL_RADIUS = 300;

function makeGpuMaterial(night: { value: number }) {
  const nodeMaterial = new MeshBasicNodeMaterial({ side: BackSide });
  const streetNight = uniform(night.value).onRenderUpdate(() => night.value);
  const ray = normalize(positionLocal);
  const azimuth = atan(ray.z, ray.x);
  const delta = vec2(
    fract(azimuth.mul(4 / Math.PI).add(0.5)).sub(0.5),
    ray.y.sub(0.126).sub(sin(azimuth.mul(3)).mul(0.035)),
  );
  const radius = delta.length();
  const lamp = float(1).sub(smoothstep(0.004, 0.015, radius));
  const halo = float(1).sub(smoothstep(0.01, 0.085, radius));
  const edge = abs(vec2(fract(azimuth.mul(12 / Math.PI)).sub(0.5), ray.y.sub(0.055)));
  const shop = float(1).sub(smoothstep(0.8, 1, max(edge.x.mul(4), edge.y.mul(28))));
  const frontage = smoothstep(-0.45, 0.7, cos(azimuth.mul(5)));
  // Bake recessed windows into the shared environment, not each reflective surface.
  const pane = abs(fract(vec2(azimuth.mul(64 / Math.PI), ray.y.mul(14))).sub(0.5));
  const windows = smoothstep(0.22, 0.29, pane.x)
    .oneMinus()
    .mul(smoothstep(0.26, 0.34, pane.y).oneMinus());
  const glazing = windows.mul(smoothstep(0.08, 0.12, ray.y)).add(shop.mul(0.8));
  // Lamp-lit lower walls: a warm band for paint and glass to reflect after dark.
  const litWalls = smoothstep(0.02, 0.17, ray.y).oneMinus().mul(frontage.mul(0.6).add(0.4));
  nodeMaterial.colorNode = vertexColor()
    .rgb.mul(vec3(1).sub(vec3(0.68, 0.59, 0.46).mul(glazing)))
    .add(
      streetNight.mul(
        vec3(8.5, 5.7, 3.1)
          .mul(lamp.add(halo.mul(0.025)))
          .add(vec3(0.12, 0.15, 0.2).mul(shop).mul(frontage))
          .add(vec3(0.1, 0.063, 0.034).mul(litWalls)),
      ),
    );
  return nodeMaterial;
}

/**
 * Skyline seen from the middle of a street. Without it every surface would see the full sky dome, which turns shade
 * blue and flat and fills reflections with a bright horizon no one can see from between buildings.
 */
export function makeSkyline(night: { value: number }) {
  const geometry = new CylinderGeometry(WALL_RADIUS, WALL_RADIUS, 1, WALL_SEGMENTS, 1, true);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const block = Math.floor(((i % (WALL_SEGMENTS + 1)) % WALL_SEGMENTS) / WALL_BLOCK);
    const height = 95 + 45 * Math.sin(block * 2.4) * Math.sin(block * 0.7 + 1);
    position.setY(i, i <= WALL_SEGMENTS ? height : -6);
  }
  geometry.setAttribute("color", new Float32BufferAttribute(new Float32Array(position.count * 3), 3));
  return new Mesh(geometry, makeGpuMaterial(night));
}
