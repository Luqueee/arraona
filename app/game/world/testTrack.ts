import { CELL, HALF, TREE_SPECIES, type PropsFile, type StreetsFile } from "../contracts";
import { prepareCellPhysics, TILE } from "../player/physics/cellPhysics";
import { LANES, launch, START_Z } from "../mode";
import { nextTask, runSliced } from "./ground/slices";

// A flat surface per physics tile, not a city terrain raster or a single kilometre-wide collider.
function circuitFloor() {
  const n = CELL / TILE;
  const positions = new Float32Array((n + 1) ** 2 * 3);
  const indices = new Uint32Array(6 * n * n);
  let offset = 0;
  for (let j = 0; j <= n; j++) {
    for (let i = 0; i <= n; i++) {
      const a = i + j * (n + 1);
      positions[a * 3] = i * TILE - HALF;
      positions[a * 3 + 2] = j * TILE - HALF;
      if (i === n || j === n) continue;
      const b = a + n + 1;
      indices.set([a, b, a + 1, b, b + 1, a + 1], offset);
      offset += 6;
    }
  }
  return { positions, indices };
}

export async function makeTestTrack(signal: AbortSignal) {
  const props: PropsFile = { trees: [], items: [] };
  const streets: StreetsFile = {
    ways: LANES.map(({ x, name }, id) => ({
      id: id + 1,
      name,
      highway: "unclassified",
      oneway: true,
      lanes: 1,
      width: 7,
      maxspeed: 0,
      path: [x, START_Z + 15, x, x === 0 ? -440 : 90],
    })),
    parking: [launch(0)],
    markings: [],
    crossings: [],
    signals: [],
    surfaces: [],
  };
  // Only the start bay is parallel to a street. The impact targets stand crosswise to the lane.
  for (let i = 0; i < 10; i++) {
    streets.parking.push({ x: 48, z: 350 - 12 * i, heading: Math.PI / 2 });
    props.items.push({ type: "bollard", x: -24 + (i % 2 ? 1.65 : -1.65), z: 360 - i * 18, heading: 0, variant: 0 });
  }
  const targets = [
    "container",
    "bench",
    "bin",
    "hydrant",
    "sign",
    "lamp_post",
    "planter",
    "bus_pole",
    "bus_shelter",
    "terrace_set",
    "fountain",
    "signal",
  ] as const;
  targets.forEach((type, i) => props.items.push({ type, x: 24, z: 355 - i * 18, heading: Math.PI, variant: 0 }));
  for (let i = 0; i < 4; i++)
    props.items.push({ type: "container", x: 14 + i * 2.6, z: 372, heading: Math.PI, variant: i });
  for (const x of [-36, 60])
    TREE_SPECIES.forEach((species, i) => {
      props.trees.push({ x, z: 385 - i * 22, height: 7 + (i % 3), crown: 2.7, species });
    });
  const world = { props, streets, buildings: { parts: [] } };
  const physics = await runSliced(
    prepareCellPhysics("0_0", world, circuitFloor(), () => 0),
    nextTask,
    signal,
  );
  return { physics, world };
}
