import { type CanvasTexture, Color, Matrix4, type MeshStandardMaterial, type Texture, Vector3, Vector4 } from "three";

import type { RearView } from "../cabin";
import { CONTROLS } from "./paint-material";
import { CABIN, CABIN_LIGHT, GLOW, PANES, surface, trimName } from "./palette-definitions";
import { panePalette, solidPalette } from "./palette-node";

/** The plain materials of one car as shader tables. */
export class Palette {
  readonly names: string[] = [];
  readonly tint: { value: Vector4[] } = { value: [] };
  private readonly decals: Texture[] = [];
  readonly finish: { value: Vector3[] } = { value: [] };
  readonly glow: { value: Color[] } = { value: [] };
  readonly moves: { value: Matrix4[] } = { value: CONTROLS.map(() => new Matrix4()) };
  readonly backlight = { value: 0 };
  readonly optics = { value: 0 };
  private readonly lamps = new Map<string, { color: Color; shown: Color }>();

  /** Register a material by name and return its stable shader-table index. */
  index(material: MeshStandardMaterial) {
    const { color, roughness, metalness, map } = material;
    const name = trimName(material.name);
    const known = this.names.indexOf(name);
    if (known >= 0) return known;
    const [lamp, intensity] = GLOW[name] ?? ["#000000", 0];
    const shown = new Color(lamp).multiplyScalar(intensity);
    if (name in GLOW) this.lamps.set(name, { color: new Color(lamp), shown });
    const pane = PANES[name];
    const tint = new Vector4(color.r, color.g, color.b, roughness);
    if (name === "glass_inside") tint.set(color.r * 0.06, color.g * 0.16, color.b * 0.18, roughness);
    this.tint.value.push(tint);
    const grain = pane ? 0 : surface(name, map, this.decals);
    this.finish.value.push(
      pane
        ? new Vector3(...pane, 0)
        : new Vector3(metalness, grain, name === "mirror" ? -1 : CABIN.includes(name) ? CABIN_LIGHT : 0),
    );
    this.glow.value.push(shown);
    return this.names.push(name) - 1;
  }

  /** Set the intensity of a registered emissive material. */
  light(name: string, intensity: number) {
    const lamp = this.lamps.get(name);
    if (lamp) lamp.shown.copy(lamp.color).multiplyScalar(intensity);
  }

  /** Create the opaque material after all parts have been indexed. */
  solid(page: CanvasTexture, normalMap: Texture | null, rear?: RearView) {
    return solidPalette(this, page, this.decals, normalMap, rear);
  }

  /** Create the transparent material after all parts have been indexed. */
  panes(rear?: RearView) {
    return panePalette(this, this.names, rear);
  }
}
