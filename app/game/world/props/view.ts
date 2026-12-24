import {
  BufferGeometry,
  Float32BufferAttribute,
  type Camera,
  type Group,
  MathUtils,
  Matrix4,
  Mesh,
  Quaternion,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { CellId, PropType } from "../../contracts";
import { createBits, disposeBits } from "../../destruction/particles";
import { hideCell, setStreetView, showCell } from "../../destruction/stage";
import { PIECES, type StreetView } from "../../destruction/street";
import { plateSheet } from "../../signs/plateArt";
import { type Quality, runtime } from "../../state";
import { worldClock } from "../../multiplayer/world";
import { trafficSignals } from "../../traffic/traffic";
import { updateLamps } from "./signals";
import { groundHeight } from "../cells";
import { PropField, type Level } from "./field";
import { LooseCopies } from "./loose";
import {
  createBillboardMaterials,
  createFurnitureMaterials,
  createGlassMaterial,
  createTreeMaterials,
  type PropUniforms,
} from "./materials";
import { describeModels, FURNITURE_URL, PIECES_URL, TREES_URL, type PropModels } from "./models";
import type { CellProps, Instances } from "./placement";
import { createPlateMaterials, plateGeometry } from "./plates";
import { FURNITURE_LAYERS, TREE_LAYERS, loadSurfaces } from "./textures";

/** Metres at which each tree level has given way to the next: 12 k, 3 k and 300 triangles, then crossed cards. */
const TREE_REACH = [32, 78, 165] as const;
const HORIZON = 1600;
/** Each time the drone climbs this much, metres, trees keep their detail for as much again. */
const FULL_LIFT = 130;
const SHADOW_REACH = [42, 165, 420] as const;
const DISTANCE_SCALE: Record<Quality, number> = { low: 0.6, medium: 0.8, high: 1, ultra: 1.25 };

/** near: metres with full detail; far: metres until it dissolves; shadow: metres with a shadow. */
const FURNITURE: Record<Exclude<PropType, "manhole" | "sign_wall">, { near: number; far: number; shadow: number }> = {
  lamp_wall: { near: 20, far: 240, shadow: 45 },
  lamp_post: { near: 24, far: 320, shadow: 90 },
  bench: { near: 18, far: 130, shadow: 55 },
  bin: { near: 16, far: 100, shadow: 40 },
  bollard: { near: 14, far: 100, shadow: 40 },
  container: { near: 22, far: 220, shadow: 90 },
  signal: { near: 24, far: 260, shadow: 70 },
  sign: { near: 22, far: 220, shadow: 60 },
  bus_shelter: { near: 28, far: 300, shadow: 110 },
  bus_pole: { near: 24, far: 190, shadow: 65 },
  planter: { near: 18, far: 150, shadow: 60 },
  fountain: { near: 18, far: 110, shadow: 40 },
  hydrant: { near: 16, far: 90, shadow: 30 },
  terrace_set: { near: 22, far: 240, shadow: 100 },
};

/** The panes of the bus shelters, drawn apart because light goes through them. */
const GLASS = "bus_shelter_glass";
/** Metres to which the pieces of broken things are seen. */
const PIECE_REACH = { near: 14, far: 150, shadow: 45 } as const;
/** Something hidden is this many times as tall, which puts its middle out of everybody's reach. The factor is exact. */
const HIDDEN = 2 ** 20;
const HIDDEN_HEIGHT = 1e4;
const WHITE = [1, 1, 1] as const;

function collect(root: Group): Map<string, Mesh<BufferGeometry>> {
  const meshes = new Map<string, Mesh<BufferGeometry>>();
  root.traverse((node) => {
    if (node instanceof Mesh) meshes.set(node.name, node as Mesh<BufferGeometry>);
  });
  return meshes;
}

/** Two unit cards at right angles, base at the origin, and a level one in the crown. uv.x is 2 to 3 on the second and 4 to 5 on the third. */
function crossedCards(): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute(
    "position",
    new Float32BufferAttribute(
      [
        -0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0, 0, 0, 0.5, 0, 0, -0.5, 0, 1, -0.5, 0, 1, 0.5, -0.5, 0.62, 0.5,
        0.5, 0.62, 0.5, 0.5, 0.62, -0.5, -0.5, 0.62, -0.5,
      ],
      3,
    ),
  );
  geometry.setAttribute(
    "normal",
    new Float32BufferAttribute(
      [0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      3,
    ),
  );
  geometry.setAttribute(
    "uv",
    new Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1, 2, 0, 3, 0, 3, 1, 2, 1, 4, 0, 5, 0, 5, 1, 4, 1], 2),
  );
  geometry.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7, 8, 9, 10, 8, 10, 11]);
  return geometry;
}

const UP = new Vector3(0, 1, 0);
const matrix = new Matrix4();
const spin = new Matrix4();
const axis = new Vector3();
const quaternion = new Quaternion();

/** The matrix of a copy that stands upright again, without its place. */
function upright(matrices: Float32Array, i: number): Matrix4 {
  matrix.fromArray(matrices, i * 16).setPosition(0, 0, 0);
  axis.setFromMatrixColumn(matrix, 1).normalize();
  // It leant over a level axis, so the shortest way back undoes just that.
  return matrix.premultiply(spin.makeRotationFromQuaternion(quaternion.setFromUnitVectors(axis, UP)));
}

/** Retain the lamp's paint and emissive lens, extending the arm but not the luminaire. */
function twinLamp(source: BufferGeometry) {
  const post = source.clone();
  const p = post.getAttribute("position");
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    const reach = -p.getZ(i);
    p.setY(i, y * 1.45 + Math.min(1, Math.max(0, (y - 5.35) / 0.31)) * 1.2);
    p.setZ(i, -reach - Math.min(1, Math.max(0, (reach - 0.04) / 0.74)) * 2.1);
  }
  post.computeVertexNormals();
  const arm = post.clone().rotateY(Math.PI);
  const index = post.index!;
  const upper: number[] = [];
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2);
    if (Math.min(p.getY(a), p.getY(b), p.getY(c)) > 7.6) upper.push(a, b, c);
  }
  arm.setIndex(upper);
  return mergeGeometries([post, arm]);
}

/** Every tree and piece of street furniture of the loaded cells. */
export class PropsView implements StreetView {
  private readonly signals = new Map<CellId, Instances>();
  private readonly cells = new Map<CellId, CellProps>();
  /** The panes of the shelters of each cell, which break by themselves. */
  private readonly panes = new Map<CellId, Instances>();

  private constructor(
    private readonly field: PropField,
    private readonly loose: LooseCopies,
    private readonly uniforms: PropUniforms,
    readonly models: PropModels,
    readonly dispose: () => void,
  ) {}

  static async load(parent: Group): Promise<PropsView> {
    const loader = new GLTFLoader();
    const [trees, furniture, broken, treeSurfaces, cardSurfaces, itemSurfaces, sheet] = await Promise.all([
      loader.loadAsync(TREES_URL),
      loader.loadAsync(FURNITURE_URL),
      loader.loadAsync(PIECES_URL),
      loadSurfaces("trees", TREE_LAYERS),
      loadSurfaces("billboards", 1),
      loadSurfaces("furniture", FURNITURE_LAYERS),
      plateSheet(),
    ]);
    const uniforms: PropUniforms = { uTime: { value: 0 }, uNight: { value: 0 } };
    const field = new PropField(parent);
    const treeMaterials = createTreeMaterials(treeSurfaces, uniforms);
    const cardMaterials = createBillboardMaterials(cardSurfaces, uniforms);
    const itemMaterials = createFurnitureMaterials(itemSurfaces, uniforms);
    const plateMaterials = createPlateMaterials(sheet, uniforms);
    const glass = createGlassMaterial();
    const cards = crossedCards();
    const pieces = collect(broken.scene);
    const meshes = new Map([...collect(trees.scene), ...collect(furniture.scene), ...pieces]);
    /** What can lie about. */
    const movable = ["cards"];
    const level = (name: string, from: number, until: number): Level => ({
      geometry: meshes.get(name)!.geometry,
      from,
      until,
    });

    for (const name of meshes.keys()) {
      if (!name.endsWith("_lod2")) continue;
      const model = name.slice(0, -5);
      field.define(
        `tree:${model}`,
        TREE_REACH.map((until, lod) => level(`${model}_lod${lod}`, TREE_REACH[lod - 1] ?? 0, until)),
        treeMaterials,
        [level(`${model}_lod1`, 0, SHADOW_REACH[0]), level(`${model}_lod2`, SHADOW_REACH[0], SHADOW_REACH[1])],
        true,
      );
      movable.push(`tree:${model}`);
    }
    field.define(
      "cards",
      [{ geometry: cards, from: TREE_REACH[2], until: HORIZON }],
      cardMaterials,
      [{ geometry: cards, from: SHADOW_REACH[1], until: SHADOW_REACH[2] }],
      true,
    );
    for (const [type, { near, far, shadow }] of Object.entries(FURNITURE)) {
      field.define(type, [level(`${type}_lod0`, 0, near), level(`${type}_lod1`, near, far)], itemMaterials, [
        level(`${type}_lod1`, 0, shadow),
      ]);
      movable.push(type);
    }
    field.define("lamp_eix", [level("lamp_eix_lod0", 0, 40), level("lamp_eix_lod1", 40, 420)], itemMaterials, [
      level("lamp_eix_lod1", 0, 110),
    ]);
    movable.push("lamp_eix");
    const twin = twinLamp(meshes.get("lamp_post_lod1")!.geometry);
    field.define(
      "paraires",
      [
        { geometry: twinLamp(meshes.get("lamp_post_lod0")!.geometry), from: 0, until: 32 },
        { geometry: twin, from: 32, until: FURNITURE.lamp_post.far },
      ],
      itemMaterials,
      [{ geometry: twin, from: 0, until: FURNITURE.lamp_post.shadow }],
    );
    movable.push("paraires");
    for (const name of pieces.keys()) {
      if (!name.endsWith("_lod0")) continue;
      const model = name.slice(0, -5);
      const { near, far, shadow } = PIECE_REACH;
      field.define(`piece:${model}`, [level(name, 0, near), level(`${model}_lod1`, near, far)], itemMaterials, [
        level(`${model}_lod1`, 0, shadow),
      ]);
      movable.push(`piece:${model}`);
    }
    field.define(
      GLASS,
      [level("bus_shelter_glass_lod0", 0, FURNITURE.bus_shelter.far)],
      { lit: glass, depth: null },
      [],
    );
    const plates = plateGeometry();
    field.define("plates", [{ geometry: plates, from: 0, until: FURNITURE.sign.far }], plateMaterials, [
      { geometry: plates, from: 0, until: FURNITURE.sign.shadow },
    ]);
    movable.push("plates");
    field.define("pit", [level("tree_pit_lod0", 0, 90)], { lit: itemMaterials.lit, depth: null }, []);

    const bits = createBits(groundHeight);
    parent.add(bits.mesh);
    const models = describeModels(trees.parser.json, furniture.parser.json);
    const view = new PropsView(field, new LooseCopies(field, movable, PIECES), uniforms, models, () => {
      setStreetView(null);
      parent.remove(bits.mesh);
      disposeBits(bits);
      field.dispose();
      sheet.texture.dispose();
      for (const { lit, depth } of [treeMaterials, cardMaterials, itemMaterials, plateMaterials]) {
        lit.dispose();
        depth.dispose();
      }
      glass.dispose();
      for (const set of [treeSurfaces, cardSurfaces, itemSurfaces]) {
        set.color.dispose();
        set.normal.dispose();
      }
    });
    setStreetView(view);
    return view;
  }

  add(id: CellId, props: CellProps) {
    for (const [name, instances] of props) this.field.add(name, instances);
    const shelters = props.get("bus_shelter");
    if (shelters) {
      const panes = { ...shelters, height: shelters.height.slice() };
      this.panes.set(id, panes);
      this.field.add(GLASS, panes);
    }
    const signals = props.get("signal");
    if (signals) this.signals.set(id, signals);
    this.cells.set(id, props);
    showCell(id);
  }

  remove(id: CellId, props: CellProps) {
    for (const [name, instances] of props) this.field.remove(name, instances);
    const panes = this.panes.get(id);
    if (panes) this.field.remove(GLASS, panes);
    this.panes.delete(id);
    this.signals.delete(id);
    this.cells.delete(id);
    hideCell(id);
  }

  hide(cell: CellId, prop: number, hidden: boolean) {
    const props = this.cells.get(cell);
    if (!props) return;
    for (const [name, instances] of props) this.conceal(name, instances, prop, hidden);
  }

  hidePanes(cell: CellId, prop: number, hidden: boolean) {
    const panes = this.panes.get(cell);
    if (panes) this.conceal(GLASS, panes, prop, hidden);
  }

  private conceal(name: string, { props, height }: Instances, prop: number, hidden: boolean) {
    const i = props.indexOf(prop);
    if (i < 0 || height[i]! > HIDDEN_HEIGHT === hidden) return;
    height[i] = hidden ? height[i]! * HIDDEN : height[i]! / HIDDEN;
    this.field.invalidate(name, "visibility");
  }

  setDark(cell: CellId, prop: number, dark: boolean) {
    const props = this.cells.get(cell);
    if (!props) return;
    for (const [name, instances] of props) {
      const i = instances.props.indexOf(prop);
      // On trees it is the phase of their swaying.
      if (i < 0 || name === "cards" || name.startsWith("tree:")) continue;
      instances.state[i * 2] = dark ? -1 : 0;
      this.field.invalidate(name, "visibility");
      if (name === "bus_shelter") this.field.invalidate(GLASS, "visibility");
    }
  }

  lean(cell: CellId, prop: number, dx: number, dz: number, angle: number) {
    const props = this.cells.get(cell);
    if (!props) return;
    for (const [name, { matrices, props: own }] of props) {
      const i = own.indexOf(prop);
      if (i < 0) continue;
      const at = i * 16;
      const x = matrices[at + 12]!;
      const y = matrices[at + 13]!;
      const z = matrices[at + 14]!;
      upright(matrices, i);
      matrix
        .premultiply(spin.makeRotationAxis(axis.set(dz, 0, -dx), angle))
        .setPosition(x, y, z)
        .toArray(matrices, at);
      this.field.invalidate(name, "instances");
      if (name === "bus_shelter") this.field.invalidate(GLASS, "instances");
    }
  }

  showWhole(slot: number, cell: CellId, prop: number, heading: number) {
    this.loose.clear(slot);
    const props = this.cells.get(cell);
    if (!props) return;
    let layer = 0;
    for (const [name, instances] of props) {
      const i = instances.props.indexOf(prop);
      if (i < 0) continue;
      const height = instances.height[i]!;
      const radius = instances.radius[i]! + (height > HIDDEN_HEIGHT ? height / HIDDEN : height) / 2;
      upright(instances.matrices, i);
      matrix.premultiply(spin.makeRotationY(-heading));
      this.loose.show(slot, layer++, name, matrix, instances.state[i * 2 + 1]!, instances.tints, i * 3, radius);
    }
  }

  showPiece(slot: number, model: string, cell: CellId, prop: number, size: number) {
    this.loose.clear(slot);
    matrix.makeScale(size, size === 1 ? 1 : Math.min(1.5, size * 5), size);
    let variant = 0;
    let tints: ArrayLike<number> = WHITE;
    let at = 0;
    for (const { props, state, tints: own } of this.cells.get(cell)?.values() ?? []) {
      const i = props.indexOf(prop);
      if (i < 0) continue;
      variant = state[i * 2 + 1]!;
      tints = own;
      at = i * 3;
      break;
    }
    this.loose.show(slot, 0, `piece:${model}`, matrix, variant, tints, at, 3);
  }

  move(slot: number, x: number, y: number, z: number, qx: number, qy: number, qz: number, qw: number) {
    this.loose.move(slot, x, y, z, qx, qy, qz, qw);
  }

  clear(slot: number) {
    this.loose.clear(slot);
  }

  /** Trees of a cell that is not loaded, as cards at any distance that matters. */
  addCards(trees: Instances) {
    this.field.add("cards", trees);
  }

  removeCards(trees: Instances) {
    this.field.remove("cards", trees);
  }

  /** Sorts the copies in view by level of detail. Call it once the camera has moved for good. */
  update(camera: Camera, time: number, timeOfDay: number, quality: Quality) {
    this.uniforms.uTime.value = time;
    this.uniforms.uNight.value =
      1 - MathUtils.smoothstep(timeOfDay, 6.75, 7.25) * (1 - MathUtils.smoothstep(timeOfDay, 19.75, 20.25));
    if (this.signals.size && updateLamps(this.signals, trafficSignals(), worldClock())) {
      this.field.invalidate("signal", "visibility");
    }
    camera.updateMatrixWorld();
    // From the air every tree is far away and shows its top, which cards are poor at.
    const lift = runtime.mode === "fly" ? 1 + Math.max(0, runtime.drone.height) / FULL_LIFT : 1;
    this.field.update(camera, DISTANCE_SCALE[quality], lift);
  }
}
