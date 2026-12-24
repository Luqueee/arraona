import type { WorldData } from "@arraona/shared";
import { type Chunked, chunk } from "../chunked";
import { deckParts } from "../decks";
import type { Ground } from "../ground-geometry";
import { type DecalPart, buildCovers, buildMarkings } from "./decals";
import { Lanes } from "./lanes";
import type { Layer } from "./layer";
import { parkAccessParts } from "./parc-catalunya";
import { promenadeSteps } from "./promenade";
import type { Steps } from "@arraona/world";
import { type Part, apronPart, buildKerbs, buildSurfaces } from "./geometry/surfaces";

/** Everything visible of the ground, one set of buffers per material. (east, north) is the middle of the cell. */
export function* buildLayers(
  world: Pick<WorldData, "streets" | "props">,
  { mesh, apron }: Ground,
  east: number,
  north: number,
): Steps<Map<Layer, Chunked>> {
  const parts = new Map<Layer, (Part | DecalPart)[]>();
  const add = (layer: Layer, part: Part | DecalPart) => {
    if (part.indices.length === 0) return;
    const list = parts.get(layer);
    if (list) list.push(part);
    else parts.set(layer, [part]);
  };
  add("apron", apronPart(mesh, apron, east, north));
  const lanes = new Lanes(world.streets.ways);
  yield;
  for (const surface of buildSurfaces(mesh, lanes, east, north)) {
    if (surface) add(surface.material, surface.part);
    yield;
  }
  for (const part of yield* buildKerbs(mesh)) add("kerb", part);
  for (const part of buildMarkings(world, mesh, lanes)) {
    if (part) add("marking", part);
    yield;
  }
  add("cover", yield* buildCovers(world, mesh));
  if (east === -1000 && north === 1000) add("stone", promenadeSteps(mesh));
  for (const { layer, part } of parkAccessParts(mesh, east, north)) add(layer, part);
  for (const deck of world.streets.decks ?? []) {
    const way = world.streets.ways.find(({ id }) => id === deck.way);
    for (const { layer, part } of deckParts(deck, way, lanes, east, north)) add(layer, part);
  }

  const layers = new Map<Layer, Chunked>();
  for (const [layer, list] of parts) {
    yield;
    layers.set(
      layer,
      chunk(
        list.map((part) => ({
          attributes: [
            { name: "position", array: part.positions, size: 3 },
            { name: "normal", array: part.normals, size: 4 },
            { name: "uv", array: part.uvs, size: 2 },
            ...("data" in part ? [{ name: "data", array: part.data, size: 4 }] : []),
            ...("lanes" in part && part.lanes ? [{ name: "data", array: part.lanes, size: 2 }] : []),
          ],
          indices: part.indices,
        })),
      ),
    );
  }
  return layers;
}
