import RAPIER from "@dimforge/rapier3d-compat";
import { runtime } from "@arraona/shared";
import { idleControls, Simulation, type CellPhysics, type Controls } from "@arraona/simulation";
import { rasterSurfaces } from "@arraona/physics";
import { specOf } from "@arraona/vehicles";
import { packStreets } from "@arraona/world";
import { track } from "../../tests/vehicle/track";

export type ReplayScene = "track" | "city";

export interface ReplayResult {
  ticks: number;
  position: number[];
  velocity: number[];
  gear: number;
  impact: number;
  renderedPosition: number[];
}

/** A paved city block with raised pavements and building fronts beside the roadway. */
export function replaySimulation(scene: ReplayScene): Simulation {
  const car = specOf("vallesa", null);
  if (scene === "track") return track(car);
  const physics: CellPhysics = {
    tiles: [
      {
        bounds: [-500, 500, -500, 500],
        ground: {
          positions: new Float32Array([
            -500, 0, -500, -500, 0, 500, 500, 0, 500, 500, 0, -500, -12, 0.15, -500, -12, 0.15, 500, -7, 0.15, 500, -7,
            0.15, -500, 7, 0.15, -500, 7, 0.15, 500, 12, 0.15, 500, 12, 0.15, -500,
          ]),
          indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]),
        },
        walls: {
          positions: new Float32Array([
            -12, 0, -500, -12, 8, -500, -12, 8, 500, -12, 0, 500, 12, 0, -500, 12, 8, -500, 12, 8, 500, 12, 0, 500,
          ]),
          indices: new Uint32Array([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]),
        },
        shapes: new Float32Array(),
      },
    ],
    props: {
      kinds: new Uint8Array(),
      places: new Float32Array(),
      variants: new Uint8Array(),
    },
    surfaces: rasterSurfaces([]),
    streets: packStreets([]),
    parked: [],
    start: null,
    lowest: 0,
  };
  return new Simulation(
    RAPIER,
    {
      cells: [],
      loaded: [{ id: "0_0", x: 0, z: 0, physics }],
      groundHeight: () => 0,
    },
    { x: 0, z: 0, heading: 0 },
    car,
  );
}

/** Inputs change on whole seconds, so each display rate sees the same inputs on every fixed tick. */
export function replay(rate: 30 | 60 | 120, seconds = 6, scene: ReplayScene = "track"): ReplayResult {
  const sim = replaySimulation(scene);
  let ticks = 0;
  const step = sim.step.bind(sim);
  sim.step = (controls: Controls, stream?: boolean) => {
    ticks++;
    step(controls, stream);
  };
  try {
    for (let frame = 0; frame < rate * seconds; frame++) {
      const second = Math.floor(frame / rate);
      sim.advance(1 / rate, {
        ...idleControls,
        forward: second < 3 ? 1 : 0,
        back: second >= 4 ? 1 : 0,
        steer: second >= 1 && second < 3 ? 0.2 : 0,
      });
    }
    sim.publish(runtime);
    const { position, velocity, drivetrain } = sim.vehicle;
    return {
      ticks,
      position: [position.x, position.y, position.z],
      velocity: [velocity.x, velocity.y, velocity.z],
      gear: drivetrain.gear,
      impact: sim.impact,
      renderedPosition: [...runtime.car.position],
    };
  } finally {
    sim.dispose();
  }
}
