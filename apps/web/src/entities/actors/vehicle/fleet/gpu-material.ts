import { InstancedMesh, type MeshStandardMaterial } from "three";
import {
  abs,
  attribute,
  dot,
  float,
  floor,
  fract,
  instanceColor,
  length,
  materialNormal,
  max,
  min,
  mix,
  positionViewDirection,
  select,
  smoothstep,
  step,
  texture,
  normalView,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshStandardNodeMaterial, type Node, type NodeBuilder } from "three/webgpu";

import { fleetCrease, fleetDamage } from "./gpu-damage";
import type { FleetUniforms } from "./material";

// The normal node-material path multiplies every texel by instanceColor. Fleet
// paint applies that colour only to the paint mask, not the windows or lamps.
class FleetNodeMaterial extends MeshStandardNodeMaterial {
  override setupDiffuseColor(builder: NodeBuilder) {
    const object = builder.object;
    if (!(object instanceof InstancedMesh)) return super.setupDiffuseColor(builder);
    const colors = object.instanceColor;
    object.instanceColor = null;
    try {
      super.setupDiffuseColor(builder);
    } finally {
      object.instanceColor = colors;
    }
  }
}

/** Node material for the same per-instance paint, plates and lamps as the WebGL fleet. */
export function dressGpuBody(source: MeshStandardMaterial, plate: number[] | undefined, uniforms: FleetUniforms) {
  const material = fleetMaterial(source);
  const inputs = fleetInputs(uniforms);
  const { signal, hurt, spot, swatch } = inputs;
  let mapUv: Node<"vec2"> = uv();
  if (plate) {
    const isPlate = mapUv.x.greaterThan(plate[0]! - 0.0002).and(
      float(1)
        .sub(mapUv.y)
        .greaterThan(plate[1]! - 0.0002),
    );
    const offset = vec2(float(plate[2]!).mul(signal.w.mod(2)), float(-plate[3]!).mul(floor(signal.w.mul(0.5))));
    mapUv = mapUv.add(select(isPlate, offset, vec2(0)));
  }
  const base = (source.map ? texture(source.map, mapUv) : vec4(1)).mul(vec4(uniform(source.color), source.opacity));
  const kind = source.roughnessMap ? texture(source.roughnessMap, uv()) : vec4(1);
  const paint = plate ? kind.r : float(swatch.equal(1));
  const damage = fleetDamage(spot, hurt.xyz) as Node<"vec4">;
  const pane = plate ? step(0.5, kind.r).mul(float(1).sub(smoothstep(0.054, 0.066, kind.g))) : float(swatch.equal(2));
  const hole = pane.mul(step(0.99, hurt.z)).mul(step(0.07, damage.z));
  const bare = damage.x.mul(plate ? smoothstep(0.3, 0.6, base.r) : paint);
  const cracked = mix(
    base.rgb.mul(mix(vec3(1), instanceColor, paint)),
    vec3(0.2, 0.22, 0.22),
    pane
      .mul(damage.y)
      .mul(smoothstep(0.05, 0.4, hurt.z))
      .mul(float(1).sub(hole)),
  );
  const darkened = plate
    ? cracked.mul(float(1).sub(max(hole, float(1).sub(pane).mul(float(1).sub(kind.r)).mul(hurt.z)).mul(0.75)))
    : cracked;
  material.colorNode = vec4(mix(darkened, vec3(0.13, 0.125, 0.12), bare.mul(float(1).sub(hole))), base.a);
  if (plate && source.roughnessMap) material.roughnessNode = mix(mix(kind.g, 0.55, bare), 1, hole);
  material.normalNode = fleetCrease(spot, hurt.y, materialNormal) as Node<"vec3">;

  const emission = fleetEmission(source, plate, inputs);
  material.emissive.setRGB(1, 1, 1);
  material.emissiveNode = emission.mul(float(1).sub(min(hurt.z, 1)));
  return material;
}

function fleetMaterial(source: MeshStandardMaterial) {
  return new FleetNodeMaterial({
    color: source.color,
    map: source.map,
    normalMap: source.normalMap,
    normalScale: source.normalScale,
    roughness: source.roughness,
    roughnessMap: source.roughnessMap,
    metalness: source.metalness,
    metalnessMap: source.metalnessMap,
    emissiveMap: source.emissiveMap,
    side: source.side,
    transparent: source.transparent,
    opacity: source.opacity,
    alphaTest: source.alphaTest,
    depthWrite: source.depthWrite,
    depthTest: source.depthTest,
  });
}

function fleetInputs(uniforms: FleetUniforms) {
  const signal = attribute("aSignal", "vec4");
  const hurt = attribute("aHurt", "vec4");
  const spot = attribute("position", "vec3");
  const sideSignal = select(spot.x.lessThan(0), signal.y, signal.z);
  const night = uniform(uniforms.uNight.value).onRenderUpdate(() => uniforms.uNight.value);
  const swatch = floor(uv().x.mul(8));
  return { signal, hurt, spot, sideSignal, night, swatch };
}

function fleetEmission(
  source: MeshStandardMaterial,
  plate: number[] | undefined,
  inputs: ReturnType<typeof fleetInputs>,
) {
  const nodes = emissionInputs(inputs);
  return plate ? plateEmission(source, nodes) : plainEmission(nodes);
}

function emissionInputs(inputs: ReturnType<typeof fleetInputs>) {
  const { signal, spot, sideSignal, night, swatch } = inputs;
  const cell = abs(fract(spot.xy.mul(vec2(7, 10)).add(0.5)).sub(0.5));
  const core = float(1)
    .sub(smoothstep(0.12, 0.54, length(cell)))
    .mul(mix(0.12, 1, max(dot(normalView, positionViewDirection), 0).pow(2)));
  const frontColor = vec3(1, 0.9, 0.76);
  const rearColor = vec3(1, 0.03, 0.01);
  const amberColor = vec3(1, 0.34, 0.02);
  return { signal, spot, sideSignal, night, swatch, core, frontColor, rearColor, amberColor };
}

function plateEmission(source: MeshStandardMaterial, nodes: ReturnType<typeof emissionInputs>) {
  const { signal, spot, sideSignal, night, core, frontColor, rearColor, amberColor } = nodes;
  const lamp = (source.emissiveMap ? texture(source.emissiveMap, uv()) : vec4(0)).rgb;
  const front = step(spot.z, 0);
  const tail = smoothstep(0.25, 0.45, lamp.g);
  const brake = smoothstep(0.65, 0.92, lamp.g).mul(signal.x);
  return frontColor
    .mul(smoothstep(0.45, 0.9, lamp.r))
    .mul(front)
    .mul(night)
    .mul(float(4.5).add(core.mul(30)))
    .add(
      rearColor.mul(float(1).sub(front)).mul(
        tail
          .mul(night)
          .mul(0.7)
          .add(brake.mul(2.4))
          .add(night.mul(core).mul(tail.mul(11.3).add(brake.mul(12)))),
      ),
    )
    .add(
      amberColor
        .mul(smoothstep(0.45, 0.85, lamp.b))
        .mul(sideSignal)
        .mul(3),
    );
}

function plainEmission(nodes: ReturnType<typeof emissionInputs>) {
  const { signal, sideSignal, night, swatch, core, frontColor, rearColor, amberColor } = nodes;
  const head = float(swatch.equal(5));
  const tail = float(swatch.equal(3));
  return frontColor
    .mul(head)
    .mul(night)
    .mul(float(4.5).add(core.mul(30)))
    .add(
      rearColor.mul(tail).mul(
        night
          .mul(0.7)
          .add(signal.x.mul(2.4))
          .add(night.mul(core).mul(float(11.3).add(signal.x.mul(12)))),
      ),
    )
    .add(
      amberColor
        .mul(float(swatch.equal(4)))
        .mul(sideSignal)
        .mul(3),
    );
}
