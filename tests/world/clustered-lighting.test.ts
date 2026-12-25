import { describe, expect, test } from "bun:test";
import { AmbientLight, DirectionalLight, MeshStandardMaterial, PointLight, Scene, SpotLight, Texture } from "three";
import type { Light } from "three";
import { Lighting, type NodeBuilder, type WebGPURenderer } from "three/webgpu";
import type ClusteredLightsNode from "three/addons/tsl/lighting/ClusteredLightsNode.js";
import { installClusteredLighting } from "../../apps/web/src/app/engine/env/clustered-lighting";

function installedNode() {
  const previous = new Lighting();
  const renderer = { lighting: previous } as WebGPURenderer;
  const uninstall = installClusteredLighting(renderer);
  const node = renderer.lighting.getNode(new Scene()) as ClusteredLightsNode;
  return { renderer, previous, node, uninstall };
}

function pointLights(count: number): PointLight[] {
  return Array.from({ length: count }, () => new PointLight());
}

describe("overflow-safe clustered lighting", () => {
  test("retains every light when all tiles and depth slices could overlap", () => {
    const { node, uninstall } = installedNode();
    const lights = pointLights(70);
    node.setLights(lights);

    expect(node.tileSize).toBe(32);
    expect(node.zSlices).toBe(24);
    expect(node.maxLights).toBe(64);
    expect(node.maxLightsPerCluster).toBe(64);
    expect(node.clusteredLights).toEqual(lights.slice(0, 64));
    expect(node.getBuiltinLights()).toEqual(lights.slice(64));
    expect(node.getLights()).toEqual(lights);
    uninstall();
  });

  test("preserves mixed light types and routes only eligible overflow to ordinary lighting", () => {
    const { node, uninstall } = installedNode();
    const points = pointLights(63);
    const spot = new SpotLight();
    const overflow = new SpotLight();
    const ambient = new AmbientLight();
    const directional = new DirectionalLight();
    const shadow = new PointLight();
    shadow.castShadow = true;
    const mapped = new SpotLight();
    mapped.map = new Texture();
    const lights: Light[] = [ambient, ...points, shadow, spot, directional, overflow, mapped];
    node.setLights(lights);

    expect(node.clusteredLights).toEqual([...points, spot]);
    expect(node.getBuiltinLights()).toEqual([ambient, shadow, directional, mapped, overflow]);
    expect(new Set([...node.clusteredLights, ...node.getBuiltinLights()])).toEqual(new Set(lights));
    uninstall();
  });
});

describe("overflow-safe clustered lighting", () => {
  test("updates both paths when lights disappear, move across capacity, or return", () => {
    const { node, uninstall } = installedNode();
    const lights = pointLights(66);
    node.setLights(lights);
    node.setLights(lights.slice(1, 65));
    expect(node.clusteredLights).toEqual(lights.slice(1, 65));
    expect(node.getBuiltinLights()).toEqual([]);
    node.setLights([lights[65]!, lights[0]!]);
    expect(node.clusteredLights).toEqual([lights[65]!, lights[0]!]);
    expect(node.getBuiltinLights()).toEqual([]);
    node.setLights([]);
    expect(node.hasLights).toBe(false);
    expect(node.clusteredLights).toEqual([]);
    expect(node.getBuiltinLights()).toEqual([]);
    node.setLights(lights);
    expect(node.clusteredLights).toEqual(lights.slice(0, 64));
    expect(node.getBuiltinLights()).toEqual(lights.slice(64));
    uninstall();
  });

  test("registers real ordinary light nodes for opaque and transparent materials", () => {
    const { node, renderer, previous, uninstall } = installedNode();
    const clustered = pointLights(64);
    const overflow = new PointLight();
    const ambient = new AmbientLight();
    node.setLights([...clustered, overflow, ambient]);

    for (const transparent of [false, true]) {
      const material = new MeshStandardMaterial({ transparent });
      const builder = {
        context: { material, materialLightings: [] },
        getDataFromNode: () => ({}),
      } as unknown as NodeBuilder;
      const ordinaryNodes = node.setupLightsNode(builder);
      expect(ordinaryNodes.map((lightNode) => ("light" in lightNode ? lightNode.light : undefined))).toEqual([
        overflow,
        ambient,
      ]);
      expect(node.clusteredLights).toEqual(clustered);
      material.dispose();
    }
    uninstall();
    expect(renderer.lighting).toBe(previous);
  });
});
