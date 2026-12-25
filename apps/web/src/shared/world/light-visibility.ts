import type { Chunked } from "@arraona/engine";

/** Separate bridge-level lamps from shops and ground surfaces below a bridge. */
export function addLightVisibility(
  layers: Map<unknown, Chunked>,
  decks: readonly { at(x: number, z: number): number }[],
  terrainHeight: (x: number, z: number) => number,
): void {
  if (!decks.length) return;
  for (const layer of layers.values()) {
    const positions = layer.attributes.find((attribute) => attribute.name === "position")!.array as Float32Array;
    const visibility = new Uint8Array((positions.length / 3) * 2);
    visibility.fill(255);
    for (let i = 0; i < positions.length / 3; i++) {
      const x = positions[i * 3]!;
      const y = positions[i * 3 + 1]!;
      const z = positions[i * 3 + 2]!;
      let top = -Infinity;
      for (const deck of decks) top = Math.max(top, deck.at(x, z));
      if (top === -Infinity) continue;
      if (top > y + 0.6) visibility[i * 2] = 0;
      if (y > terrainHeight(x, z) + 0.6) visibility[i * 2 + 1] = 0;
    }
    layer.attributes.push({ name: "lightVisibility", array: visibility, size: 2, normalized: true });
  }
}
