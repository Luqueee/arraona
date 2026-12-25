import RAPIER from "@dimforge/rapier3d-compat";
import { type CellPhysics, Simulation } from "@arraona/simulation";
import type { CarSpec } from "@arraona/vehicles";
import { packStreets } from "@arraona/world";
import { rasterSurfaces } from "@arraona/physics";

await RAPIER.init();

/** A square of asphalt of 16 km without walls. */
export function track(car: CarSpec): Simulation {
  const far = 8000;
  const ground = {
    positions: new Float32Array([-far, 0, -far, -far, 0, far, far, 0, far, far, 0, -far]),
    indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
  };
  const physics: CellPhysics = {
    tiles: [{ ground, walls: null, shapes: new Float32Array(0), bounds: [-far, far, -far, far] }],
    props: { kinds: new Uint8Array(0), places: new Float32Array(0), variants: new Uint8Array(0) },
    surfaces: rasterSurfaces([]),
    streets: packStreets([]),
    parked: [],
    start: null,
    lowest: 0,
  };
  // A map without cells has no end.
  const map = { cells: [], loaded: [{ id: "0_0" as const, x: 0, z: 0, physics }], groundHeight: () => 0 };
  return new Simulation(RAPIER, map, { x: 0, z: 0, heading: 0 }, car);
}
