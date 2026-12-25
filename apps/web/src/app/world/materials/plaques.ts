import { CanvasTexture, type Material, MeshStandardMaterial } from "three";
import { LETTERS, SHEET_ROW, SQUARE } from "@arraona/engine";
import { runtime } from "@arraona/shared";
import { lettering, loadLettering } from "../../signs/pictograms";
import { unmoved } from "../chunk-mesh";

const SIDE = 1024;

async function letterSheet(): Promise<CanvasTexture> {
  await loadLettering();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIDE;
  const c = canvas.getContext("2d")!;
  c.fillRect(0, 0, SIDE, SIDE);
  c.fillStyle = "#fff";
  const square = SIDE / SHEET_ROW;
  const size = square / SQUARE;
  c.font = lettering(size);
  c.textAlign = "center";
  [...LETTERS].forEach((letter, i) =>
    c.fillText(letter, ((i % SHEET_ROW) + 0.5) * square, (Math.floor(i / SHEET_ROW) + 0.5) * square + size * 0.32),
  );
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 8;
  return texture;
}

/** Pale stone with red letters. */
export async function createPlaqueMaterial(webgpu = runtime.webgpu): Promise<Material> {
  const map = await letterSheet();
  // Load the WebGPU backend only when selected.
  if (webgpu) return (await import("./plaques-webgpu")).createPlaqueNodeMaterial(map);
  const material = new MeshStandardMaterial({ map, roughness: 0.55 });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = unmoved(shader.vertexShader);
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <map_fragment>",
      /* glsl */ `
      vec3 stone = vec3(0.73, 0.71, 0.65);
      if (vMapUv.x < -1.5) {
        vec2 p = abs(vMapUv + vec2(2.0, 0.0));
        float screw = distance(p, vec2(0.329, 0.15));
        float edge = min(0.36 - p.x, 0.18 - p.y);
        stone *= 0.74 + 0.26 * smoothstep(0.0, 0.008, edge);
        stone *= 0.15 + 0.85 * smoothstep(0.009, 0.016, screw);
      }
      float ink = vMapUv.x < 0.0 ? 0.0 : smoothstep(0.22, 0.62, texture2D(map, vMapUv).r);
      diffuseColor.rgb = mix(stone, vec3(0.31, 0.016, 0.026), ink);`,
    );
  };
  material.customProgramCacheKey = () => "plaques";
  material.addEventListener("dispose", () => map.dispose());
  return material;
}
