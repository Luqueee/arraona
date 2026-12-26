import { type CanvasTexture, Color, Matrix4, type MeshStandardMaterial, type Texture, Vector3, Vector4 } from "three";

import type { RearView } from "../cabin";
import { CONTROLS } from "./paint-material";
import { CABIN, CABIN_LIGHT, GLOW, PANES, surface, trimName } from "./palette-definitions";
import { panePalette, solidPalette } from "./palette-node";

/** Front, rear and side lenses retain separate finishes but share the same emission. */
function signalKey(name: string) {
  if (!name.startsWith("lamp_signal_") && !name.startsWith("zenki_amber_")) return name;
  return name.endsWith("_left") ? "lamp_signal_left" : "lamp_signal_right";
}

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
  /** Both front covers and rear bands use lamp-local UVs on diffuser-equipped models. */
  diffused = false;
  /** Rear pods carry lamp-cell UVs and are drawn as round lenses under smoked glass. */
  roundLamps = false;
  private readonly lamps = new Map<string, { color: Color; shown: Color }>();

  private emission(key: string) {
    const known = this.lamps.get(key);
    if (known) return known.shown;
    const glow = GLOW[key];
    if (!glow) return new Color(0);
    const color = new Color(glow[0]);
    const shown = color.clone().multiplyScalar(glow[1]);
    this.lamps.set(key, { color, shown });
    return shown;
  }

  /** Register a material by name and return its stable shader-table index. */
  index(material: MeshStandardMaterial, name = trimName(material.name)) {
    const { color, roughness, metalness, map } = material;
    const known = this.names.indexOf(name);
    if (known >= 0) return known;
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
    this.glow.value.push(this.emission(signalKey(name)));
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
  panes(beams: readonly { intensity: number }[], rear?: RearView) {
    return panePalette(this, this.names, beams, rear);
  }
}
