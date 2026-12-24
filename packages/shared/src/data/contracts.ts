// Shared by the Bun pipeline (tools/) and the game (app/). Keep it free of imports.
//
// Map coordinates, metres, three.js right-handed Y-up:
//   x = E - ORIGIN.e (east), z = ORIGIN.n - N (south), y = altitude - ORIGIN.alt   (EPSG:25831)
// Heading: three.js rotation.y in radians. 0 faces -Z (north), positive turns left.
// Every model file faces -Z.

export const ORIGIN = { e: 425500, n: 4600000, alt: 190 } as const;
/** Side of a cell. The map is a grid of them; 0_0 is the centre of the city. i grows east, j grows south. */
export const CELL = 1000;
/** A cell spans [-HALF, HALF] on x and z in its own coordinates, which its files use. y is the same everywhere. */
export const HALF = CELL / 2;
export type CellId = `${number}_${number}`;
export const cellId = (i: number, j: number): CellId => `${i}_${j}`;
/** The cell that holds a point of the map. It need not exist. */
export const cellAt = (x: number, z: number): CellId =>
  cellId(Math.floor((x + HALF) / CELL), Math.floor((z + HALF) / CELL));
/** Middle of a cell in map coordinates. */
export function cellCentre(id: CellId): { x: number; z: number } {
  const [i, j] = id.split("_") as [string, string];
  return { x: Number(i) * CELL, z: Number(j) * CELL };
}

/** /world/cells.json: what exists. */
export interface CellsFile {
  cells: { id: CellId; bytes: number }[];
}

export const CHUNK = 125;
export const CHUNKS = (2 * HALF) / CHUNK;
/** Sidewalks sit this far above the carriageway. */
export const KERB = 0.12;

const clampChunk = (v: number) => Math.min(CHUNKS - 1, Math.max(0, Math.floor((v + HALF) / CHUNK)));
/** Row-major chunk index, 0 at the north-west corner. */
export const chunkIndex = (x: number, z: number) => clampChunk(z) * CHUNKS + clampChunk(x);

// ---------- /world/cells/<id>/terrain.bin ----------
/** Ground beyond the cell that its file also holds, metres: slopes, walls and pits near a border need it. */
export const TERRAIN_MARGIN = 64;
/** Little-endian Float32 y, TERRAIN_N x TERRAIN_N, 1 m apart, row 0 = north (z = -HALF - TERRAIN_MARGIN), column 0 = west. */
export const TERRAIN_N = CELL + 2 * TERRAIN_MARGIN + 1;
export type Terrain = Float32Array;

/** Reads terrain.bin. Files from before the margin repeat their edge in it. */
export function readTerrain(file: ArrayBuffer): Terrain {
  const data = new Float32Array(file);
  if (data.length === TERRAIN_N * TERRAIN_N) return data;
  const n = CELL + 1;
  if (data.length !== n * n) throw new Error(`terrain.bin: ${data.length} samples`);
  const terrain = new Float32Array(TERRAIN_N * TERRAIN_N);
  const inside = (v: number) => Math.min(n - 1, Math.max(0, v - TERRAIN_MARGIN));
  for (let row = 0; row < TERRAIN_N; row++) {
    for (let column = 0; column < TERRAIN_N; column++)
      terrain[row * TERRAIN_N + column] = data[inside(row) * n + inside(column)]!;
  }
  return terrain;
}

export function sampleTerrain(t: Terrain, x: number, z: number): number {
  const fx = Math.min(TERRAIN_N - 1.001, Math.max(0, x + HALF + TERRAIN_MARGIN));
  const fz = Math.min(TERRAIN_N - 1.001, Math.max(0, z + HALF + TERRAIN_MARGIN));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const u = fx - ix;
  const v = fz - iz;
  const i = iz * TERRAIN_N + ix;
  return (t[i]! * (1 - u) + t[i + 1]! * u) * (1 - v) + (t[i + TERRAIN_N]! * (1 - u) + t[i + TERRAIN_N + 1]! * u) * v;
}

/** Flat [x0, z0, x1, z1, ...], not closed. Exterior rings are counter-clockwise seen from above with north up; holes clockwise. */
export type Ring = number[];

// ---------- /world/cells/<id>/buildings.json ----------
export type BuildingUse = "residential" | "industrial" | "office" | "retail" | "public" | "agriculture" | "other";
/** street: faces public space. court: faces a patio or block interior. party: blind wall against a neighbour. */
export type EdgeKind = "street" | "court" | "party";

export interface BuildingEdge {
  k: EdgeKind;
  /** The wall is only visible above this y (a neighbour hides the rest). Equals the part's y0 when fully exposed. */
  lo: number;
}

export interface Roof {
  kind: "flat" | "gable" | "shed";
  /** sRGB hex sampled from the orthophoto. */
  color: string;
  /** Highest roof y; equals y1 for flat roofs. */
  ridgeY: number;
  /** Heading of the ridge (gable) or of the downhill direction (shed). */
  axis: number;
}

export interface BuildingPart {
  id: string;
  /** Cadastral building reference; parts of one building share it. */
  ref: string;
  ring: Ring;
  holes: Ring[];
  /** Lowest terrain y under the footprint. */
  y0: number;
  /** Eaves / parapet y, measured with LiDAR. */
  y1: number;
  floors: number;
  year: number;
  use: BuildingUse;
  roof: Roof;
  /** edges[i] is the wall from ring vertex i to vertex i + 1. */
  edges: BuildingEdge[];
  /** Covered streets clipped to this footprint. Shared boundary segments are entrances; ceiling is in map y. */
  passages?: { ring: Ring; holes: Ring[]; ceiling: number }[];
  /** Real-world name for notable buildings (town hall, church, market...). */
  landmark?: string;
}

export interface BuildingsFile {
  parts: BuildingPart[];
}

// ---------- /world/cells/<id>/streets.json ----------
export type SurfaceKind = "road" | "sidewalk" | "pedestrian" | "parking" | "green" | "court";
export type SurfaceMaterial = "asphalt" | "panot" | "stone" | "cobble" | "concrete" | "soil" | "grass";

export interface Surface {
  kind: SurfaceKind;
  material: SurfaceMaterial;
  ring: Ring;
  holes: Ring[];
  /** Half degrees, see `gridAxis`: direction of the paving of a surface that a border has cut, measured before the cut. */
  axis?: number;
}

export type PaintColour = "white" | "yellow" | "blue" | "red";

export interface Marking {
  /** stop and yield run from the middle of the road to the right-hand kerb of those who have to stop or give way. */
  kind: "solid" | "dashed" | "stop" | "bay" | "yield";
  path: Ring;
  width: number;
  /** White when left out. */
  colour?: PaintColour;
  /** Metres painted and left free, for a dashed line that differs from a plain lane line. */
  dash?: [paint: number, gap: number];
}

/** A painted sign on the road, read by whoever drives towards its heading. Sizes are in packages/engine/src/signs/symbols.ts. */
export interface RoadSymbol extends Placed {
  kind: string;
  colour?: PaintColour;
}

/** A rule for those who leave one way for another where both meet. The same way twice is a U-turn. */
export interface Turn {
  /** Ids of ways. */
  from: number;
  to: number;
  /** The vertex they share. */
  x: number;
  z: number;
  /** The only way on that is allowed. Otherwise it is forbidden. */
  only?: true;
}

export interface StreetWay {
  id: number;
  name: string;
  highway: string;
  /** Travel follows path order when true. */
  oneway: boolean;
  lanes: number;
  /** Carriageway width in metres. */
  width: number;
  maxspeed: number;
  /** Part of a roundabout: who is inside goes first. */
  roundabout?: true;
  /** How many of the rightmost lanes are for buses, along the path and against it. `lanes` counts them too. */
  bus?: [forward: number, backward: number];
  path: Ring;
}

export interface Placed {
  x: number;
  z: number;
  heading: number;
}

/** A bridge, whole in one cell. Traffic runs on it and the ground goes on underneath. */
export interface Deck {
  /** Id of the way that runs on it; its pieces in `ways` keep that id. */
  way: number;
  /** Centre line of the carriageway as x, y, z triples; y is the asphalt, level with the road at both ends. */
  path: number[];
  /** Carriageway, metres. */
  width: number;
  /** Walkways left and right of it along the path, metres; 0 where the parapet stands at the edge of the road. */
  walks: [left: number, right: number];
  /** From the asphalt down to the underside, metres. */
  thickness: number;
  /** Height of the parapets on both edges, metres. They collide. */
  parapet: number;
  /** Pillars from the underside to the ground: centre, and size along and across the deck, metres. */
  piers: { x: number; z: number; along: number; across: number }[];
  /** A footbridge: concrete, without painted lines, with bar railings instead of solid parapets. */
  foot?: true;
}

/** A sheet of water over the ground: terrain.bin holds the bed, and `surfaces` go on underneath. */
export interface Water {
  kind: "pool" | "river" | "pond";
  ring: Ring;
  holes: Ring[];
  /** y of the water at every vertex, those of `ring` first and then those of each hole: a river falls along its way. */
  levels: number[];
}

/** A fence, railing or free-standing wall that stops cars. Gates are gaps in the line. */
export interface Fence {
  /** mesh: wire mesh on steel posts. rail: steel bars. wood: two split rails. guard: crash barrier. wall: masonry. */
  kind: "mesh" | "rail" | "wood" | "guard" | "wall";
  /** x, z of its line, with points only at corners; it follows the ground. */
  path: number[];
  /** Metres above the ground. */
  height: number;
}

export interface StreetsFile {
  /** Non-overlapping partition of all ground outside buildings. */
  surfaces: Surface[];
  /** Zebra crossings: centre, heading along the direction pedestrians walk, length walked, width of the band. */
  crossings: (Placed & { length: number; width: number })[];
  markings: Marking[];
  ways: StreetWay[];
  signals: Placed[];
  /** Paint that is no line: arrows, letters, figures. Listed like markings in every cell it comes close to. */
  symbols?: RoadSymbol[];
  turns?: Turn[];
  /** Kerbside bays that can hold a parked car. */
  parking: Placed[];
  /** Only in cells that have any. No surface, crossing or marking lies where one carries the road. */
  decks?: Deck[];
  /** Only in cells that have any, cut at the border, with the same vertices on both sides of it. */
  water?: Water[];
  /** Only in cells that have any, each line cut at the border. */
  fences?: Fence[];
}

// ---------- /world/cells/<id>/props.json ----------
/** Byte indices in far.bin. Append new species without reordering old ones. */
export const TREE_SPECIES = [
  "plane",
  "hackberry",
  "pine",
  "palm",
  "cypress",
  "generic",
  "oak",
  "melia",
  "aleppo",
] as const;
export interface Tree {
  x: number;
  z: number;
  /** Measured with LiDAR. */
  height: number;
  crown: number;
  species: (typeof TREE_SPECIES)[number];
}

export type PropType =
  | "lamp_wall"
  | "lamp_post"
  | "bench"
  | "bin"
  | "bollard"
  | "container"
  | "signal"
  | "sign"
  | "sign_wall"
  | "bus_shelter"
  | "bus_pole"
  | "planter"
  | "fountain"
  | "hydrant"
  | "manhole"
  | "terrace_set";

/** What hangs on one pole or bracket, from the top down. Codes are those of packages/engine/src/signs/plates.ts. */
export interface SignPost {
  plates: string[];
  /** Where it is known from. "rule": nobody has seen it, but the Spanish rules ask for it here. */
  source: "photo" | "osm" | "city" | "rule";
  /** Of a plate that stands out from a facade: 1 when the wall is to the right of those who read it, -1 to their left. */
  arm?: 1 | -1;
}

export interface PropsFile {
  trees: Tree[];
  items: (Placed & { type: PropType; variant: number })[];
  /** Of the items "sign" and "sign_wall", whose variant is SIGN_VARIANT + the index in this list. */
  posts?: SignPost[];
  /** Street names on the corners: places on the facades, looking out of them. */
  plaques?: (Placed & { name: string })[];
}

/** Variants below this are the plates of the old model, which has none for those above. */
export const SIGN_VARIANT = 100;

// ---------- /world/events.json, map coordinates ----------
export interface Checkpoint extends Placed {
  /** Gate width across the carriageway. */
  width: number;
}

export interface DrivingEvent {
  id: string;
  /** circuit: closed loop with laps. sprint: A to B. delivery: free route, each checkpoint is a stop. */
  kind: "circuit" | "sprint" | "delivery";
  name: string;
  laps: number;
  start: Placed;
  /** In driving order. The last one is the finish; on circuits it is also the start line. */
  checkpoints: Checkpoint[];
  /** Suggested line along real streets, legal in every one-way. Closed implicitly on circuits. */
  path: Ring;
  /** Metres driven in the whole event. */
  length: number;
  /** Seconds. */
  medals: { gold: number; silver: number; bronze: number };
}

export interface EventsFile {
  events: DrivingEvent[];
}

// ---------- /world/addresses.json, map coordinates, fetched the first time the address search opens ----------
export interface AddressStreet {
  /** Full Catalan name, e.g. "Carrer de Calderón". */
  name: string;
  /** Town, only when another town has a street of the same name. */
  place?: string;
  /** Doorways in numeric order; n keeps suffixes such as "20B". */
  numbers: { n: string; x: number; z: number }[];
}

export interface AddressFile {
  streets: AddressStreet[];
  /** Notable buildings of the whole map. */
  landmarks: { name: string; x: number; z: number }[];
}

/** The files of one cell, in its own coordinates. */
export interface WorldData {
  terrain: Terrain;
  buildings: BuildingsFile;
  streets: StreetsFile;
  props: PropsFile;
}

// ---------- shared dimensions ----------
export interface CarSize {
  length: number;
  width: number;
  height: number;
  wheelbase: number;
  track: number;
  wheelRadius: number;
  wheelWidth: number;
  mass: number;
}

/** Cars the player can drive. Model origin: ground level, midway between the axles. */
export type CarId = "vallesa" | "garbi";

export const CARS: Record<CarId, CarSize> = {
  /** Compact hatchback. */
  vallesa: {
    length: 4.05,
    width: 1.78,
    height: 1.46,
    wheelbase: 2.56,
    track: 1.52,
    wheelRadius: 0.315,
    wheelWidth: 0.205,
    mass: 1180,
  },
  /** Rear-drive grand tourer in the spirit of the nineties: straight six, two turbos. */
  garbi: {
    length: 4.48,
    width: 1.82,
    height: 1.27,
    wheelbase: 2.58,
    track: 1.54,
    wheelRadius: 0.322,
    wheelWidth: 0.245,
    mass: 1510,
  },
};

/** Values for the front and the rear axle. */
export type Axles = readonly [front: number, rear: number];

/** Everything but its size that makes one car drive differently from another. */
export interface CarDynamics {
  engine: {
    /** In a few Spanish words, for the menu. */
    name: string;
    /** Peak power, CV. */
    power: number;
    idle: number;
    redline: number;
    /** Crank torque with the throttle wide open and no boost, friction already taken off: [rpm, N m]. */
    torque: readonly (readonly [number, number])[];
    /** Extra torque for every bar of boost, as a share. */
    boostGain: number;
    /** Gauge pressure of all turbos together, bar. */
    maxBoost: number;
    /** Each adds its pressure, bar, between two engine speeds, and takes `lag` seconds to spool up at 3,000 rpm. */
    turbos: readonly { pressure: number; from: number; to: number; lag: number }[];
    /** Between these revs the second turbo takes its share of the exhaust before it gives anything back, bar. */
    handOver?: { from: number; to: number; loss: number };
    /** Friction and pumping on a closed throttle, N m: a constant and a part per rpm. */
    friction: readonly [number, number];
    /** Crankshaft, flywheel and clutch, kg m². */
    inertia: number;
    /** Unburnt fuel that goes off in the exhaust. */
    backfire: {
      /** Revs from which lifting off or changing up can set it off. */
      from: number;
      /** How often lifting off does, 0-1, how many pops that gives, and how strong they are. */
      chance: number;
      pops: readonly [least: number, most: number];
      strength: readonly [least: number, most: number];
      /** The bang of a full-throttle upshift and the pops at the limiter. 0 for none. */
      upshift: number;
      limiter: number;
      /** Whether it can be seen. */
      flames: boolean;
    };
  };
  gearbox: {
    gears: readonly number[];
    reverse: number;
    finalDrive: number;
    /** Share of the torque that reaches the wheels. */
    efficiency: number;
    /** Input shaft and gears at the input, propeller shaft and differential at the shaft, kg m². */
    inertia: readonly [input: number, shaft: number];
    /** Torque the clutch can pass, N m, and how long a change keeps it open, seconds. */
    clutch: number;
    shiftTime: number;
    /** Revs of the engine while the clutch slips to pull away flat out. */
    launchRevs: number;
    /** The automatic takes the next gear here with the throttle wide open, rpm. */
    upshift: number;
    /** After lifting off from hard driving the automatic keeps the gear this long, seconds. */
    liftHold: number;
    /** Flooring it below the first of these looks for the lowest gear that stays under the second, rpm. */
    kickdown: readonly [number, number];
    /** The same in a slide, where the wheels turn faster than the road goes by. */
    slideKickdown: readonly [number, number];
  };
  /** Share of the torque that goes to the front axle. */
  frontDrive: number;
  /** A differential sends the slower wheel up to this many times the torque of the faster one. 1 is an open one. */
  torqueBias: number;
  /** Share of the weight on the front axle. */
  frontShare: number;
  comHeight: number;
  /** About the car's own axes: pitch, yaw and roll, kg m². */
  inertia: { x: number; y: number; z: number };
  tyres: {
    /** Tread width and rolling radius, metres. */
    width: Axles;
    radius: Axles;
    /** Peak friction sideways on asphalt under the load the tyre is made for, and how much more it has lengthways. */
    grip: Axles;
    along: number;
    /** Share of the friction lost when that load doubles. */
    loadSensitivity: number;
    /** Slip that grips best: angle in degrees, and ratio. */
    peakAngle: Axles;
    peakSlip: number;
    /** Distance rolled until a force builds up, metres, lengthways and sideways. */
    relaxation: readonly [along: number, across: number];
  };
  suspension: {
    /** Natural frequency of the body on its springs, Hz. */
    frequency: Axles;
    /** Shares of the critical damping. */
    bump: number;
    rebound: number;
    /** Of the anti-roll bars, N per metre of difference between the wheels. */
    antiRoll: Axles;
    /** Height of the roll centres, metres. */
    rollCentre: Axles;
    /** Share of the brake or drive force that the links turn into lift: against diving in front, squatting at the back. */
    antiPitch: Axles;
    /** From the place at rest up to the bump stop and down to the end of the damper, metres. */
    travel: readonly [up: number, down: number];
    /** Hub, wheel, tyre and brake of one corner, kg. */
    unsprung: number;
  };
  brakes: {
    /** Force of all four at full pedal, and of the handbrake, N. */
    pedal: number;
    handbrake: number;
    /** Share of the pedal force that goes to the front. */
    frontShare: number;
  };
  /** Between kerbs, metres. */
  turningCircle: number;
  /** Drag coefficient times frontal area, and the same for the lift on each axle, m². */
  dragArea: number;
  liftArea: Axles;
  /** Electronic limit, or what the engine can do, m/s. */
  topSpeed: number;
}

/**
 * /mods/cars.json: cars the player added on their own machine, served from the mods folder. A published build has none,
 * so a missing file is normal.
 */
export interface CarMod {
  id: string;
  name: string;
  /** One line in Spanish for the menu. */
  description: string;
  /** Under /mods/. */
  model: string;
  /** Side view for the menu under /mods/, nose to the left on a transparent background. Its colour does not follow the paint. */
  picture?: string;
  size: CarSize;
  /** Built-in car whose voice it takes, and its dynamics as far as it does not bring its own. */
  base: CarId;
  dynamics?: Partial<CarDynamics>;
  /** Shown in the credits, as the licence of the model asks. */
  credit: { author: string; license: string; url: string; changes: string };
}

/** Size of parked cars and traffic. The player's own car is CARS[useGame.carId]. */
export const CAR = CARS.vallesa;

/** Model origin: ground level between the feet. */
export const PERSON = { height: 1.76, radius: 0.3 } as const;

// ---------- per-frame state: mutated in place by Gameplay, read in useFrame / rAF ----------
export interface CarState {
  position: [number, number, number];
  quaternion: [number, number, number, number];
  /** FL, FR, RL, RR. drop: suspension travel below the rest position in metres; spin and steer in radians. */
  wheels: { drop: number; spin: number; steer: number }[];
  /** Signed forward speed, m/s. */
  speed: number;
  throttle: number;
  brake: number;
  /** Pulled by the driver. */
  handbrake: boolean;
  rpm: number;
  /** Turbo gauge pressure, bar. 0 without turbos. */
  boost: number;
  /** -1 reverse, 0 neutral. */
  gear: number;
  /**
   * A gear change as the driver does it. hand: 0 on the wheel, 1 on the lever. clutch: 0 pedal up, 1 on the floor.
   * across and along: lever position, -1 to 1, right and forward positive; along 0 is neutral.
   */
  shift: { hand: number; clutch: number; across: number; along: number };
  headlights: boolean;
  paint: string;
}

export type Gait = "idle" | "walk" | "run" | "air";

export interface PersonState {
  position: [number, number, number];
  heading: number;
  /** Horizontal m/s. */
  speed: number;
  gait: Gait;
  visible: boolean;
}

/** One pooled traffic car. Slots are reused; skip the ones that are not active. */
export interface TrafficCar extends Placed {
  active: boolean;
  y: number;
  pitch: number;
  speed: number;
  spin: number;
  steer: number;
  braking: boolean;
  /** 1 left, -1 right, 0 off. */
  indicator: -1 | 0 | 1;
  /** All four indicators blink: it has stopped after a crash. */
  hazards: boolean;
  /** Damaged beyond driving; it stays where it stands. */
  broken: boolean;
  /** One higher for every new car in this slot. */
  serial: number;
  paint: string;
}

export interface EventRun {
  /** Seconds left before the start; 0 once running. */
  countdown: number;
  time: number;
  /** 1-based. */
  lap: number;
  /** Index of the checkpoint to cross next. */
  next: number;
  /** Straight-line metres to that checkpoint. */
  distance: number;
  /** Seconds against the best run at the last checkpoint, negative when ahead; null without a reference. */
  delta: number | null;
  collisions: number;
}

/** The camera drone. Only up to date while it flies. */
export interface DroneState {
  position: [number, number, number];
  /** m/s. */
  velocity: [number, number, number];
  heading: number;
  /** Of the lens, positive upwards. */
  pitch: number;
  /** Over the ground below, metres. */
  height: number;
}

export interface Runtime {
  /** What the player moves. While the drone flies, `person.visible` tells whether she waits on foot or in the car. */
  mode: "foot" | "car" | "fly";
  car: CarState;
  person: PersonState;
  drone: DroneState;
  traffic: TrafficCar[];
  /** Parked cars that have been knocked out of their bays, wherever they are now. */
  displaced: readonly Placed[];
  run: EventRun;
  /** Camera yaw, for the minimap. */
  viewHeading: number;
}
