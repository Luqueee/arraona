import { CELL } from "@arraona/shared";
import type { DataTexture, IUniform } from "three";
import type { MeshStandardNodeMaterial, Node } from "three/webgpu";
import {
  abs,
  Fn,
  attribute,
  diffuseColor,
  exp2,
  float,
  normalView,
  positionLocal,
  positionViewDirection,
  positionWorld,
  reference,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import type { TailSpill } from "./tail-spill";

/**
 * The light map of the cell being drawn. Its size is read per object, so that one material serves every cell.
 */
export function cellLightMap(map: DataTexture, level?: Node) {
  const scale = uniform(0).onObjectUpdate(
    ({ object }) => (1 - 2 / (object!.userData.streetLight as DataTexture).image.width) / CELL,
  );
  const node = texture(map, positionLocal.xz.mul(scale).add(0.5), level);
  node.onObjectUpdate(({ object }) => object!.userData.streetLight);
  return node;
}

/** Apply the same baked street irradiance and moving tail-light lobes to a node material. */
export function litGroundNode(
  material: MeshStandardNodeMaterial,
  asphalt: boolean,
  { spill, map, night }: { spill: TailSpill; map?: DataTexture; night?: IUniform<number> },
) {
  const rear = reference("value", "vec4", spill.rear);
  const axis = reference("value", "vec3", spill.axis);
  const v = positionWorld.sub(rear.xyz);
  const along = v.xz.dot(axis.xz);
  const side = abs(v.xz.dot(vec2(axis.z, axis.x.negate()))).sub(axis.y);
  const falloff = exp2(side.mul(side).mul(-4.5).sub(along.mul(along).mul(0.85)));
  const tail = rear.w
    .mul(falloff)
    .mul(float(1).sub(smoothstep(0.7, 1.6, abs(v.y))))
    .mul(v.dot(v).lessThan(9).select(1, 0));
  const streetNight = night ? reference("value", "float", night) : float(0);
  let street: Node<"vec3"> = vec3(0);
  let sheen: Node<"vec3"> = vec3(0);
  if (map) {
    const visibility = Fn((builder) =>
      builder.geometry.hasAttribute("lightVisibility") ? attribute("lightVisibility", "vec2") : vec2(1),
    )();
    const sources = cellLightMap(map).rg.mul(visibility);
    // Squared falloff: lamp pools meet each other instead of leaving black gaps.
    const pool = sources.r.mul(sources.r).mul(0.9);
    street = vec3(0.86, 0.6, 0.37)
      .mul(pool)
      .add(vec3(0.38, 0.3, 0.22).mul(sources.g))
      .mul(1 / Math.PI);
    if (asphalt) {
      const grazing = float(1).sub(normalView.dot(positionViewDirection).clamp(0, 1));
      sheen = vec3(0.86, 0.6, 0.37)
        .mul(pool)
        .mul(float(0.008).add(grazing.pow(4).mul(0.04)));
    }
  }
  const tailLight = vec3(1, 0.015, 0.004).mul(tail);
  material.emissiveNode = diffuseColor.rgb
    .mul(1 - material.metalness)
    .mul(street.mul(streetNight).add(tailLight))
    .add(sheen.mul(streetNight))
    .mul(streetNight.greaterThan(0).select(1, 0));
}
